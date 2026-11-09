"""3.2: quem canta cada trecho pelo colorcodedlyrics, com as regras da 0.18 (HTML montado como o do site)."""
from app import membros

POST = """<p style="text-align: center"><span style="color: #0075db">Karina</span>&nbsp;<span style="color: #ffab81">Giselle</span><br>
<span style="color: #f75eb5">Winter</span> <span style="color: #43b809">Ningning</span></p>
<p class="has-very-light-gray-color">Romanization</p><p>x</p>
<p class="has-very-light-gray-color">Hangul</p>
<p><span style="color: #0075db">날 닮은 너 너 누구야</span> <span style="color: #43b809">(Drop)</span><br>
Nova<br>
[카/닝] Bring the light of a dying star<br>
<span style="color: #0075db">느껴 내 안에선 <span style="color: #43b809">(Ha)</span></span><br>
<span style="color: #f75eb5">사건은 다가와</span> (oh)</p>
<p class="has-very-light-gray-color">Credits</p><p>Lyrics: <span style="color: #0075db">Karina</span>, Kenzie<br>Composition: Dem Jointz</p>"""


def _quem(l):
    return [(p["texto"], "+".join(p["quem"]), p["adlib"]) for p in l["trechos"]]


def test_legenda_com_cada_membro_e_a_cor():
    assert membros.legend(POST) == {"Karina": "#0075db", "Giselle": "#ffab81", "Winter": "#f75eb5", "Ningning": "#43b809"}


def test_regras_da_0_18(monkeypatch):
    monkeypatch.setattr(membros, "post_content", lambda post: POST)
    r = membros.import_post(1)
    l = r["linhas"]
    assert _quem(l[0]) == [("날 닮은 너 너 누구야", "Karina", False), ("(Drop)", "Ningning", True)]   # duas pessoas, com ad-lib
    assert _quem(l[1]) == [("Nova", "todos", False)]                                                 # sem cor: todos
    assert l[2]["juntos"] == ["카", "닝"] and l[2]["texto"] == "Bring the light of a dying star"     # cantando juntos
    assert _quem(l[2]) == [("Bring the light of a dying star", "Karina+Ningning", False)]             # as iniciais viram os membros
    assert _quem(l[3]) == [("느껴 내 안에선", "Karina", False), ("(Ha)", "Ningning", True)]          # cores aninhadas
    assert _quem(l[4]) == [("사건은 다가와", "Winter", False), ("(oh)", "todos", True)]               # ad-lib sem cor: todos
    assert r["creditos"] == ["Lyrics: Karina, Kenzie", "Composition: Dem Jointz"]


def test_iniciais_viram_membros():
    bts = ["RM", "Jin", "SUGA", "j-hope", "Jimin", "V", "Jungkook"]
    assert [membros.initial_member(x, bts) for x in ("V", "JM", "JK", "RM", "J")] == ["V", "Jimin", "Jungkook", "RM", None]
    aespa = ["Karina", "Giselle", "Winter", "Ningning"]
    assert [membros.initial_member(x, aespa) for x in ("카", "닝", "윈", "지", "X")] == ["Karina", "Ningning", "Winter", None, None]
