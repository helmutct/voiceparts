"""1.32: falha de rede em qualquer serviço vira "tentar depois", nunca "não existe" nem "não achei"."""
import subprocess

import pytest
import requests

from app import fingerprint, net, official


class Resp:
    def __init__(self, status, data):
        self.status_code, self._data, self.headers = status, data, {}
    def json(self):
        if isinstance(self._data, Exception): raise self._data
        return self._data


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(net.time, "sleep", lambda s: None)


def _offline(monkeypatch):
    monkeypatch.setattr(net.requests, "request", lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError()))


def test_tenta_de_novo_e_depois_responde(monkeypatch):
    calls = []
    def req(method, url, **k):
        calls.append(url)
        return Resp(502, ValueError()) if len(calls) < 3 else Resp(200, {"ok": 1})
    monkeypatch.setattr(net.requests, "request", req)
    assert net.get_json("x", "http://x")[0] == {"ok": 1} and len(calls) == 3


def test_itunes_fora_do_ar_nao_vira_musica_inexistente(monkeypatch):
    _offline(monkeypatch)
    with pytest.raises(net.Unavailable, match="iTunes"):
        official.itunes("aespa Supernova")
    with pytest.raises(net.Unavailable, match="iTunes"):
        official.itunes_track(123)


def test_acoustid_fora_do_ar_nao_vira_sem_dados_escondido(monkeypatch, tmp_path):
    _offline(monkeypatch)
    monkeypatch.setattr(fingerprint, "fingerprint", lambda p: (200, "AQAA"))
    monkeypatch.setenv("ACOUSTID_API_KEY", "teste")
    with pytest.raises(net.Unavailable, match="AcoustID"):
        fingerprint.check(tmp_path / "a.m4a", "Supernova", "aespa", 178)


def test_acoustid_com_erro_na_resposta_e_indisponivel(monkeypatch, tmp_path):
    monkeypatch.setattr(net.requests, "request", lambda *a, **k: Resp(200, {"status": "error", "error": {"message": "rate limit"}}))
    monkeypatch.setattr(fingerprint, "fingerprint", lambda p: (200, "AQAA"))
    monkeypatch.setenv("ACOUSTID_API_KEY", "teste")
    with pytest.raises(net.Unavailable):
        fingerprint.lookup(tmp_path / "a.m4a")


def test_youtube_fora_do_ar_nao_vira_nenhum_candidato(monkeypatch):
    monkeypatch.setattr(net.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 1, "", "ERROR: Unable to download webpage"))
    meta = {"title": "Supernova", "artist": "aespa", "duration": 178}
    with pytest.raises(net.Unavailable, match="YouTube"):
        list(official.candidates(meta))


def test_um_video_indisponivel_so_pula_o_candidato(monkeypatch):
    def run(args, **k):
        if "--flat-playlist" in args:
            return subprocess.CompletedProcess(args, 0, "abc\n", "")
        return subprocess.CompletedProcess(args, 1, "", "ERROR: Video unavailable")
    monkeypatch.setattr(net.subprocess, "run", run)
    assert list(official.candidates({"title": "Supernova", "artist": "aespa", "duration": 178})) == []


def test_pipeline_com_servico_fora_do_ar_e_tentar_depois(monkeypatch):
    from app import pipeline
    _offline(monkeypatch)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["situacao"] == "tentar depois" and "iTunes" in rep["indisponivel"] and not rep.get("parou_em")


@pytest.mark.parametrize("falha", [
    lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError()),  # rede caída
    lambda *a, **k: (_ for _ in ()).throw(requests.Timeout()),  # lenta
    lambda *a, **k: Resp(200, ValueError("vazia")),  # resposta vazia
    lambda *a, **k: Resp(200, "<html>"),  # lixo que é JSON mas não é dado
    lambda *a, **k: Resp(429, {}),  # limite de pedidos
], ids=["caida", "lenta", "vazia", "lixo", "limite"])
def test_toda_falha_vira_indisponivel(monkeypatch, falha):
    monkeypatch.setattr(net.requests, "request", falha)
    with pytest.raises(net.Unavailable):
        net.get_json("x", "http://x")


def test_youtube_lento_e_indisponivel(monkeypatch):
    monkeypatch.setattr(net.subprocess, "run", lambda *a, **k: (_ for _ in ()).throw(subprocess.TimeoutExpired("yt-dlp", 300)))
    with pytest.raises(net.Unavailable, match="demorou"):
        net.run("YouTube", ["yt-dlp"])
