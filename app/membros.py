"""Quem canta cada trecho, pelo colorcodedlyrics (3.2), com as regras medidas na 0.18:
- a legenda é um parágrafo centralizado com um trecho colorido por membro (os créditos também usam as cores);
- no bloco em Hangul, cada trecho tem a cor de quem canta; texto sem cor é "todos";
- iniciais coloridas entre colchetes no começo da linha ("[카/닝] Bring the light…") são quem canta junto;
- ad-libs ficam entre parênteses, com a cor de quem faz (ou sem cor: todos); as cores podem vir aninhadas, então a
  leitura usa um parser de HTML de verdade.
A resposta do site fica em cache (data/ccl/<post>.json).

uso: uv run python -m app.membros "<grupo>" "<música>"
"""
import html
import json
import re
import sys
from html.parser import HTMLParser

from . import ccl, config
from .identity import nfc

COR = re.compile(r"color:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\b")


def _cor(style: str | None) -> str | None:
    m = COR.search(style or "")
    if not m:
        return None
    c = m.group(1).lower()
    return "#" + "".join(ch * 2 for ch in c[1:]) if len(c) == 4 else c


def post_content(post_id: int) -> str:
    """o HTML do post, do cache ou do site"""
    f = config.DATA / "ccl" / f"{post_id}.json"
    if f.exists():
        return json.loads(f.read_text(encoding="utf-8"))["content"]
    content = ccl._get(f"posts/{post_id}")[0]["content"]["rendered"]
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({"post": post_id, "content": content}, ensure_ascii=False), encoding="utf-8")
    return content


class _Colors(HTMLParser):
    """as linhas de um pedaço de HTML, cada uma uma lista de trechos (texto, cor de quem canta ou None)"""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.lines, self.cur = [], [], []

    def _flush(self):
        if any(t.strip() for t, _ in self.cur):
            self.lines.append(self.cur)
        self.cur = []

    def handle_starttag(self, tag, attrs):
        if tag in ("br", "p", "tr", "td"):
            self._flush()
        if tag in ("span", "font", "strong", "b"):
            a = dict(attrs)
            c = _cor(a.get("style")) or (a.get("color", "").lower() if tag == "font" else None)
            self.stack.append(c or (self.stack[-1] if self.stack else None))

    def handle_endtag(self, tag):
        if tag in ("span", "font", "strong", "b") and self.stack:
            self.stack.pop()
        if tag in ("p", "tr", "td"):
            self._flush()

    def handle_data(self, d):
        d = nfc(d.replace("\xa0", " "))
        if not d:
            return
        c = self.stack[-1] if self.stack else None
        if self.cur and self.cur[-1][1] == c:
            self.cur[-1] = (self.cur[-1][0] + d, c)
        else:
            self.cur.append((d, c))

    def close(self):
        super().close(); self._flush()


def colored_lines(fragment: str) -> list[list[tuple[str, str | None]]]:
    p = _Colors(); p.feed(fragment); p.close()
    return [[(t, c) for t, c in line if t.strip() or c] for line in p.lines]


def legend(content: str) -> dict[str, str]:
    """nome → cor: o parágrafo centralizado com mais trechos coloridos, antes do primeiro bloco (20/11/2026: nos posts
    antigos do site, a legenda é uma célula centralizada da tabela do alto, e não um parágrafo: ITZY "WANNABE", de 2020,
    ficava sem membros, e a música sem You & Me)"""
    first_block = content.find("has-very-light-gray-color")
    head = content if first_block < 0 else content[:first_block]
    best = {}
    for _, para in re.findall(r'<(p|td)[^>]*(?:text-align:\s*center|has-text-align-center)[^>]*>(.*?)</\1>', head, flags=re.S | re.I):
        names = {}
        for line in colored_lines(para):
            for t, c in line:
                for name in re.split(r"[,/&]|\band\b", t):
                    name = name.strip(" :·-–")
                    if c and name and len(name) <= 30:
                        names[name] = c
        if len(names) > len(best):
            best = names
    return best


def block_html(content: str) -> dict[str, str]:
    """o HTML de cada bloco do post (Romanization, Hangul, Credits…), nos dois formatos do site"""
    heads = [html.unescape(h).strip() for h in re.findall(r'has-very-light-gray-color">([^<]+)<', content)]
    parts = re.split(r'has-very-light-gray-color">[^<]+</\w+>', content)[1:]
    out = dict(zip(heads, parts))
    if out:
        return out
    for table in re.findall(r"<table[^>]*>(.*?)</table>", content, flags=re.S):
        names = [html.unescape(re.sub(r"<[^>]+>", "", h)).strip() for h in re.findall(r"<th[^>]*>(.*?)</th>", table, flags=re.S)]
        for row in re.findall(r"<tr[^>]*>(.*?)</tr>", table, flags=re.S):
            cells = re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)
            if names and len(cells) == len(names):
                for name, cell in zip(names, cells):
                    out[ccl.SAME_BLOCK.get(name, name)] = out.get(ccl.SAME_BLOCK.get(name, name), "") + "<br>" + cell
    return out


INITIALS = re.compile(r"^\s*\[([^\]]+)\]\s*")


def initial_member(ini: str, names) -> str | None:
    """o membro de uma inicial ("카" → Karina, "닝" → Ningning, "JM" → Jimin, "V" → V): o nome igual, ou o que começa
    pela inicial (o Hangul pela romanização) e tem as outras letras dela em ordem; None se nenhum ou mais de um"""
    from korean_romanizer.romanizer import Romanizer

    ini = nfc(ini).strip()
    low = lambda x: re.sub(r"[^0-9a-z]", "", x.lower())
    exact = [n for n in names if low(n) == low(ini) or nfc(n) == ini]
    if exact:
        return exact[0]
    if re.search(r"[가-힣]", ini):
        rom = low(Romanizer(ini).romanize())
        hits = [n for n in names if rom and low(n).startswith(rom)]
    else:
        def fits(n):
            n, i = low(n), low(ini)
            if not i or not n.startswith(i[0]):
                return False
            pos = 1
            for ch in i[1:]:
                pos = n.find(ch, pos) + 1
                if not pos:
                    return False
            return True
        hits = [n for n in names if fits(n)]
    return hits[0] if len(hits) == 1 else None


def line_singers(line: list[tuple[str, str | None]], colors: dict[str, str]) -> dict:
    """uma linha do bloco em Hangul: os trechos com quem canta cada um ("todos" sem cor) e as iniciais de quem canta junto"""
    by_color = {}
    for name, c in colors.items():
        by_color.setdefault(c, []).append(name)
    text = "".join(t for t, _ in line)
    m = INITIALS.match(text)
    iniciais = [x.strip() for x in m.group(1).split("/")] if m else []
    # quem canta junto, pelas iniciais; texto sem cor nessa linha é deles, não de todos
    juntos = [initial_member(x, colors) for x in iniciais]
    juntos = juntos if juntos and all(juntos) else []
    parts, skip = [], len(m.group(0)) if m else 0
    for t, c in line:
        if skip:
            cut = min(skip, len(t)); t, skip = t[cut:], skip - cut
        if not t.strip():
            continue
        quem = by_color.get(c, ["?"]) if c else (juntos or ["todos"])
        parts.append({"texto": t.strip(), "quem": quem, "cor": c, "adlib": bool(re.fullmatch(r"\(.*\)", t.strip()))})
    return {"texto": re.sub(r"\s+", " ", text[len(m.group(0)):] if m else text).strip(), "trechos": parts, "juntos": iniciais, "juntos_membros": juntos}


def import_post(post_id: int) -> dict:
    content = post_content(post_id)
    colors = legend(content)
    blocks = block_html(content)
    # a letra cantada com as cores: o Hangul; música sem Hangul (toda em inglês), o primeiro bloco que não é tradução nem
    # créditos ("English")
    hangul = next((v for k, v in blocks.items() if k.lower() in ("hangul", "korean")), None) or next(
        (v for k, v in blocks.items() if not any(n in k.lower() for n in ccl.NOT_LYRICS) and k.lower() != "romanization"), "")
    credits = next((v for k, v in blocks.items() if k.lower() == "credits"), "")
    lines = [line_singers(l, colors) for l in colored_lines(hangul)]
    return {"post": post_id, "legenda": colors, "linhas": lines,
            "creditos": ["".join(t for t, _ in l).strip() for l in colored_lines(credits) if "".join(t for t, _ in l).strip()]}


def importar(artist: str, title: str, aliases=()) -> dict | None:
    """o post da música no colorcodedlyrics, com quem canta cada trecho; None se o site não tem a música"""
    post = ccl.find_post(artist, title, aliases)
    return import_post(post) if post else None


ALL = "all"


def _ids(quem: list[str], profile: dict | None) -> list[str]:
    """os ids do perfil de quem canta um trecho ("todos" → all); nome fora do perfil fica como veio, minúsculo"""
    if quem == ["todos"]:
        return [ALL]
    from . import grupo
    out = []
    for q in quem:
        m = grupo.member(profile, q) if profile and q != "?" else None
        out.append(m["id"] if m else grupo.slug(q) if q != "?" else "?")
    return out


def attach(lines: list[dict], imp: dict, profile: dict | None = None) -> dict:
    """3.6: quem canta cada frase e cada palavra, casando as palavras do post com as da letra, em ordem (as duas
    fontes quebram as linhas e pontuam diferente). Grava em cada frase `singers` (os ids do perfil, na ordem em que
    cantam; ["all"] quando é todo mundo) e, quando troca no meio, `wordSingers` (uma lista de ids por palavra). Palavra
    sem par no post fica com o cantor da vizinha da mesma frase. Devolve quanto casou."""
    from difflib import SequenceMatcher

    from .identity import key

    post = []   # (palavra comparável, ids)
    for l in imp["linhas"]:
        for t in l["trechos"]:
            # cor sem nome na legenda ("?"): não sei quem canta; a palavra fica sem cantor (13/11/2026: o post antigo da
            # TWICE, só com cores, punha "?" cantando a música inteira)
            if all(q == "?" for q in t["quem"]):
                continue
            ids = _ids(t["quem"], profile)
            post += [(key(w), ids) for w in re.split(r"[\s\-‐]+", t["texto"]) if key(w)]
    # casar por pedaços: "Ooh-ooh-ooh" é uma palavra na letra e três no post
    nwords = sum(len(l["text"].split()) for l in lines)
    pieces = [(n, key(x)) for n, w in enumerate(w for l in lines for w in l["text"].split()) for x in re.split(r"[\-‐]+", w) if key(x)]
    got, at = {}, {}   # a palavra da letra → quem canta, e onde ela casou no post
    sm = SequenceMatcher(None, [k for _, k in pieces], [k for k, _ in post], autojunk=False)
    for blk in sm.get_matching_blocks():
        for d in range(blk.size):
            got.setdefault(pieces[blk.a + d][0], post[blk.b + d][1])
            at.setdefault(pieces[blk.a + d][0], blk.b + d)
    k = 0
    filled = 0
    for i, l in enumerate(lines):
        n = len(l["text"].split())
        if l.get("quem_por_ela") and l.get("singers"):   # 3.11: escolhido por ela nos Ajustes: fica
            k += n; filled += 1
            continue
        per = [got.get(k + j) for j in range(n)]
        for l_ in ("singers", "wordSingers"):
            l.pop(l_, None)
        if not any(per):
            # frase sem nenhuma palavra casada (o site escreve "whoo woo" e a letra "Ooh-ooh"): o trecho do post entre
            # as frases vizinhas que casaram, se for de um cantor só
            before = max((at[x] for x in at if x < k), default=-1)
            after = min((at[x] for x in at if x >= k + n), default=len(post))
            gap = {tuple(ids) for _, ids in post[before + 1:after]}
            if len(gap) == 1:
                per = [list(next(iter(gap)))] * n
        if any(per):
            # sem par: o cantor da palavra anterior da frase, ou da próxima
            for j in range(n):
                if per[j] is None:
                    per[j] = next((per[x] for x in range(j - 1, -1, -1) if per[x]), None) or next(per[x] for x in range(j + 1, n) if per[x])
            order = []
            for ids in per:
                order += [x for x in ids if x not in order]
            l["singers"] = [ALL] if order == [ALL] else [x for x in order if x != ALL] or [ALL]
            if len({tuple(x) for x in per}) > 1:
                l["wordSingers"] = per
            filled += 1
        k += n
    return {"frases": len(lines), "com_cantor": filled, "palavras_casadas": round(len(got) / max(1, nwords), 3)}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    r = importar(sys.argv[1], sys.argv[2])
    if not r:
        print("o colorcodedlyrics não tem essa música"); return
    print(f"post {r['post']}: {len(r['legenda'])} membros {r['legenda']}")
    for l in r["linhas"][:12]:
        print("  ", " | ".join(f"{'+'.join(p['quem'])}: {p['texto']}" for p in l["trechos"]), f"[juntos: {'/'.join(l['juntos'])}]" if l["juntos"] else "")
    print(f"créditos: {len(r['creditos'])} linhas")


if __name__ == "__main__":
    main()
