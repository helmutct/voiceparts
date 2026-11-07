import pytest
import requests

from app import ccl, net


def _patch(monkeypatch, get):
    """todo pedido passa pelo net (1.32): é lá que a rede é trocada pelo teste"""
    monkeypatch.setattr(net.requests, "request", lambda method, url, **k: get(url, **k))
    monkeypatch.setattr(net.time, "sleep", lambda s: None)


class Resp:
    def __init__(self, status, data, headers=None):
        self.status_code, self._data, self.headers = status, data, headers or {}
    def json(self):
        if isinstance(self._data, Exception): raise self._data
        return self._data


def test_rede_caida_e_indisponivel_e_nao_sem_post(monkeypatch):
    _patch(monkeypatch, lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError()))
    with pytest.raises(ccl.Unavailable):
        ccl.find_post("TWICE", "FANCY")


def test_resposta_lixo_e_indisponivel(monkeypatch):
    _patch(monkeypatch, lambda *a, **k: Resp(503, ValueError("html")))
    with pytest.raises(ccl.Unavailable):
        ccl.find_post("TWICE", "FANCY")


def test_acha_pela_categoria_quando_a_busca_falha(monkeypatch):
    def get(url, params=None, **k):
        if url.endswith("/search"):
            return Resp(200, [{"id": 1, "title": "KATSEYE &#8211; PINKY UP"}])
        if url.endswith("/categories"):
            return Resp(200, [{"id": 40214, "name": "TWICE (트와이스/トゥワイス)"}])
        if url.endswith("/posts"):
            return Resp(200, [{"id": 130951, "title": {"rendered": "TWICE &#8211; FANCY"}}], {"X-WP-TotalPages": "1"})
        raise AssertionError(url)
    _patch(monkeypatch, get)
    assert ccl.find_post("TWICE", "FANCY") == 130951


def test_site_respondeu_e_nao_tem_o_post(monkeypatch):
    def get(url, params=None, **k):
        if url.endswith("/posts"):
            return Resp(200, [], {"X-WP-TotalPages": "1"})
        return Resp(200, [])
    _patch(monkeypatch, get)
    assert ccl.find_post("TWICE", "FANCY") is None


def test_sigla_do_grupo():
    assert ccl._same_post("TXT (투모로우바이투게더) &#8211; Sugar Rush Ride", "TOMORROW X TOGETHER", "Sugar Rush Ride")
    assert not ccl._same_post("TWS (투어스) &#8211; Sugar Rush Ride", "TOMORROW X TOGETHER", "Sugar Rush Ride")


def test_musica_em_ingles_compara_com_o_bloco_english():
    lines = ["Me and my girlies, we gon' party 'til it's early", "Got me feeling otherworldly tonight"]
    b = {"English": ["Me and my girlies, we gon' party 'til it's early", "Got me feeling otherworldly tonight"], "Credits": ["x"]}
    assert ccl.confirm(lines, b) > 0.95


def test_sem_bloco_comparavel_e_sem_dados_nao_contradicao():
    assert ccl.confirm(["Got me feeling otherworldly tonight"], {"Credits": ["Lyrics: x"], "Translation": ["y"]}) is None


def test_letra_de_outra_musica_contradiz():
    assert ccl.confirm(["Got me feeling otherworldly tonight"], {"English": ["Shake it off, shake it off"]}) < 0.5


OLD = """<table><tbody><tr><td><h2>봄날</h2></td></tr></tbody></table>
<table border="0"><tbody><tr><th>Romanization</th><th>Korean</th><th>Translation</th></tr>
<tr><td><span>bogo shipda</span><br />[RM/JK] ireoke malhanikka</td><td>보고 싶다<br />[RM/JK] 이렇게 말하니까</td><td>I miss you<br />When I say that</td></tr>
</tbody></table>"""
NEW = """<p><span class="has-inline-color has-very-light-gray-color">Romanization</span></p><p>[V/JM] So I'mma light it up<br />Dynnnnnanana</p>
<p><span class="has-inline-color has-very-light-gray-color">Credits</span></p><p>Lyrics: x</p>"""


def test_post_no_formato_antigo_de_tabela():
    # 1.38: o post era achado e a letra vinha vazia (Spring Day, God's Menu, Fantastic Baby, WANNABE)
    b = ccl.parse_blocks(OLD)
    assert b["Hangul"] == ["보고 싶다", "이렇게 말하니까"] and b["Romanization"] == ["bogo shipda", "ireoke malhanikka"]
    assert ccl.confirm(["보고 싶다", "이렇게 말하니까"], b) == 1.0


def test_post_no_formato_novo_sem_lixo_e_sem_marca_de_cantor():
    b = ccl.parse_blocks(NEW)
    assert b["Romanization"] == ["So I'mma light it up", "Dynnnnnanana"] and b["Credits"] == ["Lyrics: x"]


def test_outro_nome_do_artista_acha_o_post():
    # o site chama o BOL4 de "Bolbbalgan4"; o MusicBrainz conhece os dois nomes
    title = "Bolbbalgan4 (볼빨간사춘기) &#8211; Some (썸 탈꺼야)"
    assert not ccl._same_post(title, "BOL4", "Some (썸 탈꺼야)")
    assert ccl._same_post(title, "BOL4", "Some (썸 탈꺼야)", ccl._names("BOL4", ["볼빨간사춘기", "BOL4", "Bolbbalgan4", "赤頬思春期"]))


def _b(*lines):
    return {"Hangul": list(lines)}


def test_post_certo_em_primeiro_confirma_mesmo_com_transcricao_diferente():
    # 1.41: semelhança baixa não contradiz se nenhum outro post é mais parecido (refrão em outra escrita)
    lrc = ["링딩동 링딩동", "눈이 번쩍 머린 stop"]
    r = ccl.compare(lrc, _b("Ring ding dong", "눈이 번쩍 머린"), [_b("전혀 다른 노래"), _b("또 다른 가사 입니다")])
    assert r["posicao"] == 1 and r["de"] == 3


def test_outro_post_mais_parecido_contradiz():
    lrc = ["전혀 다른 노래", "두번째 줄"]
    assert ccl.compare(lrc, _b("링딩동 링딩동"), [_b("전혀 다른 노래", "두번째 줄")])["posicao"] == 2


def test_sem_comparacao_nao_contradiz():
    assert ccl.compare(["가나다"], {"Credits": ["x"]}, [_b("가나다")]) is None
    assert ccl.compare(["가나다"], _b("가나다"), []) is None


def test_outra_versao_da_mesma_musica_nao_compete(monkeypatch):
    def get(url, params=None, **k):
        if url.endswith("/posts/1"):
            return Resp(200, {"title": {"rendered": "BTS &#8211; Spring Day"}, "categories": [10, 5]})
        if url.endswith("/categories"):
            return Resp(200, [{"id": 10, "parent": 5}, {"id": 5, "parent": 0}])
        if params["categories"] == 10:
            return Resp(200, [{"id": 1, "title": {"rendered": "BTS &#8211; Spring Day"}, "content": {"rendered": OLD}},
                              {"id": 2, "title": {"rendered": "BTS &#8211; Spring Day (Japanese ver.)"}, "content": {"rendered": OLD}},
                              {"id": 3, "title": {"rendered": "BTS &#8211; DNA"}, "content": {"rendered": OLD}}])
        return Resp(200, [{"id": 4, "title": {"rendered": "IU &#8211; Palette"}, "content": {"rendered": OLD}}])
    _patch(monkeypatch, get)
    assert len(ccl.rivals(1, "Spring Day", n=5)) == 2  # DNA, do artista, e Palette, da categoria geral


def test_romanizacao_dos_fas_uma_para_uma():
    # 1.13: uma romanização para cada palavra da LRCLIB, na mesma ordem; inglês fica como está, e a palavra
    # em Hangul que os fãs não têm recebe a romanização automática
    from app import ccl
    b = {"Hangul": ["재미 좀 볼"], "Romanization": ["jaemi jom bol"]}
    rom, share = ccl.fan_romanization(["재미 좀 볼 Look", "새로운 노래"], b)
    assert rom[0] == ["jaemi", "jom", "bol", "Look"]
    assert len(rom[1]) == 2 and all(rom[1]) and share == 3 / 5
