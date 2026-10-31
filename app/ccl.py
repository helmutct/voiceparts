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


def _same_post(title: str, artist: str, song: str) -> bool:
    t = nfc(title)
    if " – " not in t or re.search(r"japanese|english|chinese|ver\.|version|remix|inst", t, re.I):
        return False
    a, b = t.split(" – ", 1)
    return _bare(a) == _bare(artist) and _bare(b) == _bare(song)


def find_post(artist: str, title: str) -> int | None:
    for q in (f"{artist} {title}", title):
        hits = requests.get(f"{API}/search", params={"search": q, "per_page": 50}, headers={"User-Agent": config.USER_AGENT}, timeout=30).json()
        for h in hits if isinstance(hits, list) else []:
            if _same_post(h["title"], artist, title):
                return h["id"]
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
    content = requests.get(f"{API}/posts/{post_id}", headers={"User-Agent": config.USER_AGENT}, timeout=30).json()["content"]["rendered"]
    heads = [html.unescape(h) for h in re.findall(r'has-very-light-gray-color">([^<]+)<', content)]
    parts = re.split(r'has-very-light-gray-color">[^<]+<', content)[1:]
    out = {}
    for name, part in zip(heads, parts):
        p = _Text(); p.feed(part)
        out[name] = [nfc(x).strip() for x in "".join(p.parts).split("\n") if nfc(x).strip()]
    return out


def confirm(lrc_lines: list[str], b: dict) -> float:
    """semelhança entre a letra da LRCLIB e a do colorcodedlyrics: Hangul, ou inglês se a música não tem Hangul"""
    lrc = " ".join(lrc_lines)
    if HANGUL.search(lrc) and b.get("Hangul"):
        h = lambda s: "".join(HANGUL.findall(nfc(s)))
        return Levenshtein.normalized_similarity(h(" ".join(b["Hangul"])), h(lrc))
    src = b.get("Romanization") or b.get("Hangul") or []
    return Levenshtein.normalized_similarity(key(" ".join(src)), key(lrc))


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
