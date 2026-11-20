"""20/11/2026: o preparo na nuvem (PREPARO=nuvem). O PC só baixa o áudio das músicas novas e manda para a nuvem; a fila
da nuvem (VP_NUVEM) se identifica, traz esse áudio para a pasta da música, e sem áudio devolve o pedido ao PC."""
import threading

import pytest
import requests

from app import preparador


class Resp:
    def __init__(self, data=None, content=b"", status=200):
        self._d, self.content, self.status_code = data, content, status

    def json(self):
        return self._d

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))


@pytest.fixture
def segredos(monkeypatch):
    monkeypatch.setenv("APP_UPLOAD_SECRET", "s")
    monkeypatch.setenv("APP_ACCESS_KEY", "k")


def test_com_preparo_na_nuvem_o_pc_so_baixa(monkeypatch, segredos):
    monkeypatch.setenv("PREPARO", "nuvem")
    chamou = []
    monkeypatch.setattr(preparador, "loop_so_baixar", lambda stop: chamou.append("baixar"))
    monkeypatch.setattr(preparador, "_post", lambda *a, **k: pytest.fail(f"o PC não pede nada da fila: {a}"))
    preparador.loop(threading.Event())
    assert chamou == ["baixar"]


def test_no_pc_a_fila_e_a_de_sempre(monkeypatch, segredos):
    monkeypatch.setenv("PREPARO", "pc")
    monkeypatch.setattr(preparador, "loop_so_baixar", lambda stop: pytest.fail("no PC, prepara tudo"))
    posts = []
    stop = threading.Event()

    def post(path, body=None):
        posts.append(path)
        stop.set()
        raise requests.ConnectionError("fim do teste")
    monkeypatch.setattr(preparador, "_post", post)
    with pytest.raises(requests.ConnectionError):
        preparador.loop(stop)
    assert posts == ["/api/pc/retomar"]


def test_a_nuvem_se_identifica_e_o_pc_nao(monkeypatch, segredos):
    assert "X-Preparo" not in preparador._headers()
    monkeypatch.setenv("VP_NUVEM", "1")
    assert preparador._headers()["X-Preparo"] == "nuvem"


def test_o_pc_baixa_e_manda_o_audio_para_a_nuvem(monkeypatch, segredos, tmp_path):
    pasta = tmp_path / "grupo-musica"
    pasta.mkdir()
    for nome in ("audio.m4a", "escolha.json", "capa.jpg"):
        (pasta / nome).write_bytes(nome.encode())
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 123, "artista": "G", "titulo": "M"}]}))
    monkeypatch.setattr(preparador.baixar, "audio", lambda itunes_id: ("grupo-musica", pasta))
    enviados, posts = [], []
    monkeypatch.setattr(preparador, "_put", lambda path, f: enviados.append((path, f.read())))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    monkeypatch.setitem(preparador.WAIT, "ate", 0.0)
    assert preparador.baixar_pendentes() == 1
    assert sorted(p for p, _ in enviados) == ["pedidos/9/audio/audio.m4a", "pedidos/9/audio/capa.jpg", "pedidos/9/audio/escolha.json"]
    assert posts[-1] == ("/api/pc/pedido/9/audio", {"slug": "grupo-musica"})


def test_sem_gravacao_oficial_o_pedido_vira_nao_da(monkeypatch, segredos):
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 1, "artista": "G", "titulo": "M"}]}))
    monkeypatch.setattr(preparador.baixar, "audio", lambda itunes_id: (None, "nenhum áudio oficial confirmado"))
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    monkeypatch.setitem(preparador.WAIT, "ate", 0.0)
    assert preparador.baixar_pendentes() == 0
    assert posts[-1][1]["estado"] == "não dá" and posts[-1][1]["codigo"] == "sem_oficial"


def test_na_nuvem_o_audio_do_pc_vai_para_a_pasta(monkeypatch, segredos):
    arquivos = {"pedidos/5/audio/audio.m4a": b"a", "pedidos/5/audio/escolha.json": b"{}"}

    def get_file(path):
        if path in arquivos:
            return Resp(content=arquivos[path])
        raise requests.HTTPError("404")
    monkeypatch.setattr(preparador, "_get_file", get_file)
    assert preparador.trazer_audio({"id": 5, "slug": "g-m"}) is True
    assert (preparador.config.SONGS / "g-m" / "audio.m4a").read_bytes() == b"a"
    assert preparador.trazer_audio({"id": 6, "slug": "outra"}) is False, "sem o áudio, a música espera o PC"
    assert preparador.trazer_audio({"id": 7, "slug": None}) is False


def test_na_nuvem_sem_audio_o_pedido_volta_para_o_pc(monkeypatch, segredos):
    monkeypatch.setenv("VP_NUVEM", "1")
    monkeypatch.setattr(preparador, "trazer_audio", lambda p: False)
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    monkeypatch.setattr(preparador, "run_isolated", lambda *a, **k: pytest.fail("não prepara sem o áudio"))
    assert preparador.prepare({"id": 3, "tipo": "musica", "slug": None, "artista": "G", "titulo": "M", "itunes_id": 1})[0] == "baixar no pc"
    assert posts[-1] == ("/api/pc/pedido/3", {"estado": "baixar no pc", "slug": None})
