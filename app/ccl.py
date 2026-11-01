"""colorcodedlyrics: confirma o texto da letra (0.25) e traz a romanização dos fãs (1.7)."""
import html
import re
from html.parser import HTMLParser

import requests
from rapidfuzz import fuzz
from rapidfuzz.distance import Levenshtein

from . import config
from .identity import HANGUL, key, nfc

API = "https://colorcodedlyrics.com/wp-json/wp/v2"


def _bare(s: str) -> str:
    return key(re.sub(r"\([^)]*\)|\[[^\]]*\]", "", nfc(s)))


def _names(artist: str) -> set[str]:
    """o artista e, se tiver várias palavras, a sigla ("TOMORROW X TOGETHER" → "TXT")"""
    words = re.findall(r"[A-Za-z0-9]+", nfc(artist))
    out = {_bare(artist)}
    if len(words) >= 2:
        out.add("".join(w[0] for w in words).lower())
    return out


def _same_post(title: str, artist: str, song: str) -> bool:
    t = nfc(title)
    if " – " not in t or re.search(r"japanese|english|chinese|ver\.|version|remix|inst", t, re.I):
        return False
    a, b = t.split(" – ", 1)
    return _bare(a) in _names(artist) and _bare(b) == _bare(song)


class Unavailable(Exception):
    """o site não respondeu direito: não sabemos se o post existe (1.25)"""


def _get(path: str, **params):
    """pedido ao site com novas tentativas; falha vira Unavailable, nunca "não existe" """
    import time
    last = None
    for attempt in range(4):
        try:
            r = requests.get(f"{API}/{path}", params=params, headers={"User-Agent": config.USER_AGENT}, timeout=60)
            if r.status_code == 200:
                data = r.json()
                if isinstance(data, (list, dict)):
                    return data, r.headers
            last = f"HTTP {r.status_code}"
        except (requests.RequestException, ValueError) as e:
            last = type(e).__name__
        time.sleep(3 * (attempt + 1))
    raise Unavailable(f"colorcodedlyrics indisponível ({last})")


def find_post(artist: str, title: str) -> int | None:
    """o post da música: busca do site e, se não achar, a lista de títulos da categoria do artista.
    None = o site respondeu e não tem o post; Unavailable = não deu para saber."""
    for q in (f"{artist} {title}", title):
        hits, _ = _get("search", search=q, per_page=50)
        for h in hits if isinstance(hits, list) else []:
            if _same_post(h["title"], artist, title):
                return h["id"]
    # a busca do site é fraca (TWICE "FANCY" não aparece): listar os títulos do artista e comparar aqui
    names = _names(artist)
    cats = [c for q in sorted(names) for c in _get("categories", search=q, per_page=20)[0]]
    for cat in {c["id"]: c for c in cats if _bare(c["name"]) in names}.values():
        page = 1
        while True:
            posts, headers = _get("posts", categories=cat["id"], per_page=100, page=page, _fields="id,title")
            for p in posts:
                if _same_post(p["title"]["rendered"], artist, title):
                    return p["id"]
            if page >= int(headers.get("X-WP-TotalPages", 1)):
                break
            page += 1
    return None


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(); self.parts = []
    def handle_starttag(self, tag, attrs):
        if tag in ("br", "p"): self.parts.append("\n")
    def handle_data(self, d):
        self.parts.append(d)


def blocks(post_id: int) -> dict[str, list[str]]:
    """linhas de cada bloco do post (Romanization, Hangul, Translation)"""
    content = _get(f"posts/{post_id}")[0]["content"]["rendered"]
    heads = [html.unescape(h) for h in re.findall(r'has-very-light-gray-color">([^<]+)<', content)]
    parts = re.split(r'has-very-light-gray-color">[^<]+<', content)[1:]
    out = {}
    for name, part in zip(heads, parts):
        p = _Text(); p.feed(part)
        out[name] = [nfc(x).strip() for x in "".join(p.parts).split("\n") if nfc(x).strip()]
    return out


# blocos que não são a letra cantada
NOT_LYRICS = ("translation", "credits", "tradução")


def confirm(lrc_lines: list[str], b: dict) -> float | None:
    """semelhança entre a letra da LRCLIB e a do colorcodedlyrics: pelo Hangul, ou pelo texto
    latino se a música não tem Hangul (o bloco pode se chamar Romanization, English…).
    None = o post não tem um bloco com que comparar: sem dados, não contradição (1.30)."""
    lrc = " ".join(lrc_lines)
    if HANGUL.search(lrc) and b.get("Hangul"):
        h = lambda s: "".join(HANGUL.findall(nfc(s)))
        return Levenshtein.normalized_similarity(h(" ".join(b["Hangul"])), h(lrc))
    blocks = [v for k, v in b.items() if v and not any(n in k.lower() for n in NOT_LYRICS)]
    if not blocks:
        return None
    return max(Levenshtein.normalized_similarity(key(" ".join(v)), key(lrc)) for v in blocks)


def fan_romanization(lrc_lines: list[str], b: dict) -> tuple[list[list[str]], float]:
    """romanização de cada palavra das frases da LRCLIB: a dos fãs, casando palavra com palavra
    (as duas fontes quebram as linhas e pontuam diferente), e a automática onde não casar.
    Devolve as palavras romanizadas de cada frase e a fração de palavras em Hangul com a dos fãs."""
    from difflib import SequenceMatcher

    from korean_romanizer.romanizer import Romanizer

    han, rom = b.get("Hangul") or [], b.get("Romanization") or []
    fan = []  # (palavra Hangul, romanização dos fãs), só de linhas com o mesmo nº de palavras
    if len(han) == len(rom):
        for h, r in zip(han, rom):
            hw, rw = h.split(), r.split()
            if len(hw) == len(rw):
                fan += [(key(x), y) for x, y in zip(hw, rw) if HANGUL.search(x)]
    words = [w for line in lrc_lines for w in line.split()]
    keys = [key(w) if HANGUL.search(w) else None for w in words]
    pos = [i for i, k in enumerate(keys) if k]
    got = {}
    sm = SequenceMatcher(None, [keys[i] for i in pos], [k for k, _ in fan], autojunk=False)
    for blk in sm.get_matching_blocks():
        for d in range(blk.size):
            got[pos[blk.a + d]] = fan[blk.b + d][1]
    out, i = [], 0
    for line in lrc_lines:
        r = []
        for w in line.split():
            if HANGUL.search(w):
                r.append(got.get(i) or Romanizer(nfc(w)).romanize())
            else:
                r.append(w)
            i += 1
        out.append(r)
    return out, (len(got) / len(pos) if pos else 1.0)
