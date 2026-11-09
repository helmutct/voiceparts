"""O plano também tem testes: um plano errado reprova como código errado (revisão de 07/11/2026).

Regras (topo do PLANO.md, "Como trabalhamos"): nenhuma task depende de uma que vem depois; toda task aberta
diz quando está pronta; nenhuma depende de a Voiceparts ver, usar ou aprovar algo; nada pede reiniciar o PC."""
import re

from app import config

TASK = re.compile(r"^- \[(.)\] \*\*(\d+\.\d+[a-z]?) ")
ID = r"\d+\.\d+[a-z]?"
# ela fazendo algo como condição de pronto (os recursos do app para ela continuam no texto)
HER = re.compile(r"\bela (usa|canta|consegue|conserta|corrige|acha|leva|treina|monta|sabe|aprova|grava|toca|ajusta|pede|escolhe|"
                 r"cantou|aprovou|achou|mostra|tira|acerta|marca|responde)\b|\bcom ela\b|\bpor ela\b", re.I)


def tasks(text: str) -> list[dict]:
    """cada task: estado, id, posição e o bloco de texto até a próxima task ou seção"""
    out, cur = [], None
    for n, line in enumerate(text.splitlines()):
        m = TASK.match(line)
        if m or line.startswith("#"):
            cur = None
        if m:
            cur = {"state": m.group(1), "id": m.group(2), "line": n + 1, "title": line, "body": [line]}
            out.append(cur)
        elif cur is not None:
            cur["body"].append(line)
    return out


def field(t: dict, name: str) -> str | None:
    hit = next((x for x in t["body"] if f"**{name}:**" in x), None)
    return hit.split(f"**{name}:**", 1)[1].strip() if hit else None


def deps(t: dict, known: dict) -> list[str]:
    """os ids do "Depende de", com intervalos ("2.5 a 2.14") abertos nas tasks que existem"""
    text = field(t, "Depende de") or ""
    out = []
    for a, b in re.findall(rf"({ID}) a ({ID})", text):
        major, lo, hi = a.split(".")[0], float(a.split(".")[1].rstrip("abc")), float(b.split(".")[1].rstrip("abc"))
        out += [k for k in known if k.split(".")[0] == major and lo <= float(k.split(".")[1].rstrip("abc")) <= hi]
        text = text.replace(f"{a} a {b}", "")
    return out + re.findall(ID, text)


def problems(text: str) -> list[str]:
    ts = tasks(text)
    known = {t["id"]: t for t in ts}
    out = []
    if "## Agora" not in text:
        out.append('falta a seção "## Agora" no topo')
    seen = set()
    for t in ts:
        if t["id"] in seen:
            out.append(f"{t['id']}: id repetido")
        seen.add(t["id"])
        if t["state"] not in " x~":
            out.append(f"{t['id']}: estado [{t['state']}] (só [ ], [x] ou [~])")
        for d in deps(t, known):
            if d not in known:
                out.append(f"{t['id']}: depende de {d}, que não existe")
            elif known[d]["line"] > t["line"]:
                out.append(f"{t['id']}: depende de {d}, que vem depois no plano")
        if t["state"] != " ":
            continue
        pq = field(t, "Pronto quando")
        if not pq:
            out.append(f"{t['id']}: aberta sem \"Pronto quando\"")
        elif HER.search(pq):
            out.append(f"{t['id']}: \"Pronto quando\" depende dela: {HER.search(pq).group(0)!r}")
        if HER.search(t["title"]):
            out.append(f"{t['id']}: o título agenda algo com ela")
        if any(re.search(r"reinici\w* (o |a )?(pc|computador|windows|máquina)", x, re.I) for x in t["body"]):
            out.append(f"{t['id']}: pede reiniciar o PC")
    return out


def test_o_plano_segue_as_regras():
    text = (config.ROOT / "PLANO.md").read_text(encoding="utf-8")
    assert problems(text) == []


def test_as_regras_pegam_um_plano_errado():
    bad = """## Fase 1
- [ ] **1.1 Uma coisa**
  - **Pronto quando:** ela canta junto.
  - **Depende de:** 1.2
- [ ] **1.2 Outra**
  - **Depende de:** 1.1
- [ ] **1.3 Memória**
  - **Pronto quando:** o papai reinicia o PC e mede.
- [?] **1.4 Estado estranho**
- [x] **1.5 Feita**
  - **Depende de:** 1.6 a 1.8
- [ ] **1.6 Validar a fase com ela**
  - **Pronto quando:** isso aconteceu.
"""
    p = problems(bad)
    assert 'falta a seção "## Agora" no topo' in p
    assert any("1.1: depende de 1.2, que vem depois" in x for x in p)
    assert any("1.1: \"Pronto quando\" depende dela" in x for x in p)
    assert "1.2: aberta sem \"Pronto quando\"" in p
    assert "1.3: pede reiniciar o PC" in p
    assert any(x.startswith("1.4: estado") for x in p)
    assert "1.5: depende de 1.6, que vem depois no plano" in p
    assert "1.6: o título agenda algo com ela" in p


def test_codigo_sem_bytes_de_controle():
    """um \x00 escrito por engano como o byte de verdade (09/11/2026) quebra o arquivo sem aviso"""
    import pathlib
    raiz = pathlib.Path(__file__).parent.parent
    ruins = [str(f.relative_to(raiz)) for pasta in ("app", "cloud/src", "cloud/public", "video/src", "video/player", "video/check")
             for f in (raiz / pasta).rglob("*") if f.suffix in (".py", ".ts", ".tsx", ".js", ".mjs", ".html", ".css")
             and any(ord(c) < 9 or ord(c) == 127 for c in f.read_text(encoding="utf-8", errors="replace"))]
    assert not ruins, ruins
