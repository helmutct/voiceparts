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


def test_quem_canta_cada_frase_e_palavra(monkeypatch):
    """3.6: as frases da letra (quebradas e pontuadas diferente do post) ganham quem canta"""
    from app import song
    monkeypatch.setattr(membros, "post_content", lambda post: POST)
    imp = membros.import_post(1)
    perfil = {"group": "aespa", "members": [{"id": n.lower(), "name": n, "aliases": [], "color": c} for n, c in membros.legend(POST).items()]}
    lines = [{"text": t} for t in ("날 닮은 너 너 누구야? (Drop)", "Nova", "Bring the light of a dying star", "느껴 내 안에선 (ha)", "사건은 다가와 (oh)")]
    r = membros.attach(lines, imp, perfil)
    assert r["com_cantor"] == 5
    assert lines[0]["singers"] == ["karina", "ningning"] and lines[0]["wordSingers"][-1] == ["ningning"]
    assert lines[1]["singers"] == ["all"] and "wordSingers" not in lines[1]
    assert lines[2]["singers"] == ["karina", "ningning"]
    assert lines[4]["singers"] == ["winter"] and lines[4]["wordSingers"][-1] == ["all"]   # ad-lib de todos
    # o contrato do song.json aceita, e recusa uma lista de palavras do tamanho errado
    l = {"start": 1, "end": 2, "text": "a b", "rom": "a b", "hasHangul": False, "words": [None, None], "singers": ["karina"], "wordSingers": [["karina"]]}
    assert any("wordSingers" in x for x in song.problems({"artist": "a", "title": "t", "duration": 10, "lines": [l]}))


def test_frase_sem_palavra_casada_usa_o_trecho_do_mesmo_lugar():
    imp = {"linhas": [{"trechos": [{"texto": "um dois", "quem": ["Isa"]}]}, {"trechos": [{"texto": "whoo woo woo", "quem": ["J"]}]},
                      {"trechos": [{"texto": "tres quatro", "quem": ["Sumin"]}]}]}
    lines = [{"text": "um dois"}, {"text": "Ooh-ooh-ooh"}, {"text": "tres quatro"}]
    membros.attach(lines, imp)
    assert [l["singers"] for l in lines] == [["isa"], ["j"], ["sumin"]]


def test_musica_em_ingles_usa_o_bloco_cantado(monkeypatch):
    """a Perfect Night (LE SSERAFIM) só tem o bloco "English": ele é a letra cantada, com as cores"""
    post = POST.split('<p class="has-very-light-gray-color">Romanization')[0] + """<p class="has-very-light-gray-color">English</p>
<p><span style="color: #0075db">Me and my girlies</span><br>Party</p>
<p class="has-very-light-gray-color">Translation</p><p><span style="color: #f75eb5">Eu e minhas amigas</span></p>"""
    monkeypatch.setattr(membros, "post_content", lambda p: post)
    r = membros.import_post(1)
    assert [_quem(l) for l in r["linhas"]] == [[("Me and my girlies", "Karina", False)], [("Party", "todos", False)]]


def test_cor_sem_legenda_nao_vira_cantor():
    """13/11/2026: o post antigo da TWICE tem as cores mas não a legenda: todo trecho vinha como quem = "?", e a música
    ficava com "?" cantando todas as frases. Cor sem nome é "não sei quem canta": a frase fica sem cantor"""
    imp = {"legenda": {}, "linhas": [{"trechos": [{"texto": "say yeah", "quem": ["?"]}]}, {"trechos": [{"texto": "say yes", "quem": ["?"]}]}]}
    lines = [{"text": "Say yeah"}, {"text": "Say yes"}]
    r = membros.attach(lines, imp)
    assert r["com_cantor"] == 0 and not any("singers" in l for l in lines)
