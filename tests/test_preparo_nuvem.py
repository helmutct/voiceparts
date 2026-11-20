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


def _baixar_falso(slug, motivo=None):
    """o baixador sem YouTube: escreve os três arquivos na pasta temporária que ele recebe"""
    def baixar(itunes_id, pasta, capa=None):
        if not slug:
            return None, motivo
        for nome in ("audio.m4a", "escolha.json", "capa.jpg"):
            (pasta / nome).write_bytes(nome.encode())
        return slug, None
    return baixar


def test_o_pc_baixa_e_manda_o_audio_para_a_nuvem_sem_guardar_nada(monkeypatch, segredos, tmp_path):
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 123, "artista": "G", "titulo": "M"}]}))
    monkeypatch.setattr(preparador.baixador, "baixar", _baixar_falso("grupo-musica"))
    monkeypatch.setattr(preparador.config, "TMP", tmp_path)
    enviados, posts = [], []
    monkeypatch.setattr(preparador, "_put", lambda path, f: enviados.append((path, f.read())))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {"ok": True})
    monkeypatch.setitem(preparador.baixador.ESPERA, "ate", 0.0)
    assert preparador.baixar_pendentes() == 1
    assert sorted(p for p, _ in enviados) == ["pedidos/9/audio/audio.m4a", "pedidos/9/audio/capa.jpg", "pedidos/9/audio/escolha.json"]
    assert posts[-1] == ("/api/pc/pedido/9/audio", {"slug": "grupo-musica"})
    assert list(tmp_path.iterdir()) == [], "o áudio não fica no computador"


def test_sem_gravacao_oficial_o_pedido_vira_nao_da(monkeypatch, segredos, tmp_path):
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 1, "artista": "G", "titulo": "M"}]}))
    monkeypatch.setattr(preparador.baixador, "baixar", _baixar_falso(None, "nenhum áudio oficial confirmado"))
    monkeypatch.setattr(preparador.config, "TMP", tmp_path)
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {"ok": True})
    monkeypatch.setitem(preparador.baixador.ESPERA, "ate", 0.0)
    assert preparador.baixar_pendentes() == 0
    assert posts[-1][1]["estado"] == "não dá" and posts[-1][1]["codigo"] == "sem_oficial"


def test_o_youtube_pedindo_robo_faz_o_baixador_esperar(monkeypatch, segredos, tmp_path):
    from app import net
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 1, "artista": "G", "titulo": "M"},
                                                                                    {"id": 10, "itunes_id": 2, "artista": "G", "titulo": "N"}]}))

    def bloqueado(*a, **k):
        raise net.Blocked("YouTube pediu para confirmar que não é um robô")
    monkeypatch.setattr(preparador.baixador, "baixar", bloqueado)
    monkeypatch.setattr(preparador.config, "TMP", tmp_path)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {"ok": True})
    monkeypatch.setitem(preparador.baixador.ESPERA, "ate", 0.0)
    assert preparador.baixar_pendentes() == 0
    assert preparador.baixador.ESPERA["ate"] > preparador.time.time() + 25 * 60, "a fila espera 30 min, sem tentar a próxima"
    assert list(tmp_path.iterdir()) == []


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


def test_na_nuvem_o_audio_de_outra_musica_de_mesmo_nome_vai_para_a_pasta_dela(monkeypatch, segredos):
    """20/11/2026: uma "Intro" nova não põe o áudio na pasta da "Intro" de outro álbum (o pipeline usa <slug>-<id>)"""
    import json
    from app import official
    velha = preparador.config.SONGS / "grupo-intro"
    velha.mkdir(parents=True)
    (velha / "relatorio.json").write_text(json.dumps({"musica": {"itunes_id": 1, "duration": 100.0}}), encoding="utf-8")
    (velha / "audio.m4a").write_bytes(b"a velha")
    monkeypatch.setattr(official, "itunes_track", lambda i: {"itunes_id": i, "artist": "Grupo", "title": "Intro", "duration": 200.0})
    monkeypatch.setattr(preparador, "_get_file", lambda path: Resp(content=b"a nova"))
    assert preparador.trazer_audio({"id": 9, "slug": "grupo-intro", "itunes_id": 2}) is True
    assert (velha / "audio.m4a").read_bytes() == b"a velha"
    assert (preparador.config.SONGS / "grupo-intro-2" / "audio.m4a").read_bytes() == b"a nova"


def test_na_nuvem_sem_audio_o_pedido_volta_para_o_pc(monkeypatch, segredos):
    monkeypatch.setenv("VP_NUVEM", "1")
    monkeypatch.setattr(preparador, "trazer_audio", lambda p: False)
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    monkeypatch.setattr(preparador, "run_isolated", lambda *a, **k: pytest.fail("não prepara sem o áudio"))
    assert preparador.prepare({"id": 3, "tipo": "musica", "slug": None, "artista": "G", "titulo": "M", "itunes_id": 1})[0] == "baixar no pc"
    assert posts[-1] == ("/api/pc/pedido/3", {"estado": "baixar no pc", "slug": None})


def test_musica_que_outro_computador_pegou_nao_e_baixada_de_novo(monkeypatch, segredos, tmp_path):
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: Resp({"pedidos": [{"id": 9, "itunes_id": 1, "artista": "G", "titulo": "M"}]}))
    monkeypatch.setattr(preparador.baixador, "baixar", lambda *a, **k: pytest.fail("baixou a música que outro pegou"))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {"ok": False})
    monkeypatch.setitem(preparador.baixador.ESPERA, "ate", 0.0)
    assert preparador.baixar_pendentes() == 0


def test_a_fila_confere_se_um_acordar_chegou_no_fim(monkeypatch):
    """20/11/2026: o áudio que chegava bem quando a fila saía ("já rodando") esperava o cron; agora a fila roda de novo"""
    estado = {"fila": 1.0}
    rodadas = []

    def ciclo():
        rodadas.append(1)
        if len(rodadas) == 1:
            estado["de_novo"] = 2.0   # um acordar chegou durante a última volta
        return 1
    monkeypatch.setattr(preparador, "ciclo_da_nuvem", ciclo)
    assert preparador.ciclos_ate_acabar(estado) == 2
    assert "fila" not in estado and "de_novo" not in estado


def test_a_musica_descartada_sai_do_volume(monkeypatch, segredos, tmp_path):
    """20/11/2026: o que ela descartou antes do vídeo é apagado (a pasta de trabalho e a do vídeo), e a nuvem fica sabendo"""
    monkeypatch.setattr(preparador.config, "VIDEO", tmp_path / "video")
    for pasta in (preparador.config.SONGS / "grupo-descartada", tmp_path / "video" / "public" / "musicas" / "grupo-descartada"):
        pasta.mkdir(parents=True)
        (pasta / "audio.m4a").write_bytes(b"a")
    fica = preparador.config.SONGS / "grupo-outra"
    fica.mkdir(parents=True)
    monkeypatch.setattr(preparador.requests, "get", lambda url, **kw: Resp({"pedidos": [{"id": 7, "slug": "grupo-descartada"}, {"id": 8, "slug": "../fora"}]}))
    avisos = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: avisos.append(path) or {"ok": True})
    assert preparador.limpar_descartados() == 1
    assert not (preparador.config.SONGS / "grupo-descartada").exists()
    assert not (tmp_path / "video" / "public" / "musicas" / "grupo-descartada").exists()
    assert fica.exists()
    assert avisos == ["/api/pc/descartados/7/limpo"]
