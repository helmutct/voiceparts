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
