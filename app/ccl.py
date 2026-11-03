"""colorcodedlyrics: confirma o texto da letra (0.25) e traz a romanização dos fãs (1.7)."""
import html
import re
from html.parser import HTMLParser

from rapidfuzz import fuzz
from rapidfuzz.distance import Levenshtein

from . import net
from .net import Unavailable  # o mesmo "indisponível" de todos os serviços (1.32)
from .identity import HANGUL, key, nfc

API = "https://colorcodedlyrics.com/wp-json/wp/v2"


def _bare(s: str) -> str:
    return key(re.sub(r"\([^)]*\)|\[[^\]]*\]", "", nfc(s)))


def _names(artist: str, aliases=()) -> set[str]:
    """o artista, a sigla ("TOMORROW X TOGETHER" → "TXT") e os outros nomes dele no MusicBrainz
    ("BOL4" → "Bolbbalgan4", como o site o chama, 1.38); só nomes em letras latinas ou Hangul"""
    words = re.findall(r"[A-Za-z0-9]+", nfc(artist))
    out = {_bare(artist)} | {_bare(a) for a in aliases if re.fullmatch(r"[0-9a-z가-힣]+", _bare(a))}
    if len(words) >= 2:
        out.add("".join(w[0] for w in words).lower())
    return out


def _same_post(title: str, artist: str, song: str, names: set[str] | None = None) -> bool:
    t = nfc(title)
    if " – " not in t or re.search(r"japanese|english|chinese|ver\.|version|remix|inst", t, re.I):
        return False
    a, b = t.split(" – ", 1)
    return _bare(a) in (names or _names(artist)) and _bare(b) == _bare(song)


def _get(path: str, **params):
    """pedido ao site com novas tentativas; falha vira Unavailable, nunca "não existe" (1.25)"""
    return net.get_json("colorcodedlyrics", f"{API}/{path}", params)


def find_post(artist: str, title: str, aliases=()) -> int | None:
    """o post da música: busca do site e, se não achar, a lista de títulos da categoria do artista
    (por qualquer um dos nomes dele). None = o site respondeu e não tem o post; Unavailable = não deu para saber."""
    names = _names(artist, aliases)
    for q in (f"{artist} {title}", title):
        hits, _ = _get("search", search=q, per_page=50)
        for h in hits if isinstance(hits, list) else []:
            if _same_post(h["title"], artist, title, names):
                return h["id"]
    # a busca do site é fraca (TWICE "FANCY" não aparece): listar os títulos do artista e comparar aqui
    cats = [c for q in sorted(names) for c in _get("categories", search=q, per_page=20)[0]]
    for cat in {c["id"]: c for c in cats if _bare(c["name"]) in names}.values():
        page = 1
        while True:
            posts, headers = _get("posts", categories=cat["id"], per_page=100, page=page, _fields="id,title")
            for p in posts:
                if _same_post(p["title"]["rendered"], artist, title, names):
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


def _lines(fragment: str) -> list[str]:
    """as linhas de um pedaço de HTML, sem a marca de quem canta no começo ("[V/JM] So I'mma…")"""
    p = _Text(); p.feed(fragment)
    lines = (re.sub(r"^(\s*\[[^\]]*\])+", "", nfc(x)).strip() for x in "".join(p.parts).split("\n"))
    return [x for x in lines if x]


# o mesmo bloco com outro nome no formato antigo
SAME_BLOCK = {"Korean": "Hangul"}


def parse_blocks(content: str) -> dict[str, list[str]]:
    """linhas de cada bloco do post (Romanization, Hangul, Translation…), nos dois formatos do site"""
    out = {}
    # formato novo: o título do bloco ("Romanization") e o texto até o próximo título
    heads = [html.unescape(h).strip() for h in re.findall(r'has-very-light-gray-color">([^<]+)<', content)]
    parts = re.split(r'has-very-light-gray-color">[^<]+</\w+>', content)[1:]
    for name, part in zip(heads, parts):
        out[name] = _lines(part)
    if out:
        return out
    # formato antigo (até ~2020, 1.38): tabela com <th>Romanization</th><th>Korean</th>… e uma coluna por bloco
    for table in re.findall(r"<table[^>]*>(.*?)</table>", content, flags=re.S):
        names = [html.unescape(re.sub(r"<[^>]+>", "", h)).strip() for h in re.findall(r"<th[^>]*>(.*?)</th>", table, flags=re.S)]
        if not names:
            continue
        for row in re.findall(r"<tr[^>]*>(.*?)</tr>", table, flags=re.S):
            cells = re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)
            if len(cells) == len(names):
                for name, cell in zip(names, cells):
                    out.setdefault(SAME_BLOCK.get(name, name), []).extend(_lines(cell))
    return out


def blocks(post_id: int) -> dict[str, list[str]]:
    return parse_blocks(_get(f"posts/{post_id}")[0]["content"]["rendered"])


# blocos que não são a letra cantada
NOT_LYRICS = ("translation", "credits", "tradução")
# com quantos outros posts o da música compete: em 1º por acaso, 1 vez em 20 (número estatístico, 1.41)
RIVALS = 19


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


def rivals(post_id: int, song: str, n: int = RIVALS) -> list[dict]:
    """os blocos de n outros posts: primeiro os do artista (a categoria com categoria-pai), completando
    com os da categoria geral; nunca outra versão da mesma música, que teria a mesma letra de propósito"""
    me = _get(f"posts/{post_id}", _fields="title,categories")[0]
    cats = _get("categories", include=",".join(map(str, me["categories"])), _fields="id,parent", per_page=100)[0]
    own = {_bare(song)} | {_bare(nfc(me["title"]["rendered"]).split(" – ", 1)[-1])}
    out, seen = [], {post_id}
    for cat in sorted(cats, key=lambda c: c["parent"] == 0):
        for p in _get("posts", categories=cat["id"], per_page=n + 10, _fields="id,title,content")[0]:
            name = _bare(nfc(p["title"]["rendered"]).split(" – ", 1)[-1])
            if p["id"] in seen or any(o and (o in name or name in o) for o in own):
                continue
            seen.add(p["id"])
            b = parse_blocks(p["content"]["rendered"])
            if b and len(out) < n:
                out.append(b)
        if len(out) >= n:
            break
    return out


def compare(lrc_lines: list[str], mine: dict, others: list[dict]) -> dict | None:
    """posição do post da música entre os outros, pela semelhança com a letra (1.41): em 1º confirma;
    outro post mais parecido contradiz. None = sem com o que comparar: sem dados, não contradição"""
    sim = confirm(lrc_lines, mine)
    theirs = [x for x in (confirm(lrc_lines, o) for o in others) if x is not None]
    if sim is None or not theirs:
        return None
    return {"posicao": 1 + sum(x > sim for x in theirs), "de": len(theirs) + 1, "semelhanca": round(sim, 3), "melhor_outro": round(max(theirs), 3)}


def contest(lrc_lines: list[str], post_id: int, mine: dict, song: str) -> dict | None:
    return compare(lrc_lines, mine, rivals(post_id, song))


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
