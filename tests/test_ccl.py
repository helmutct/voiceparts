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
