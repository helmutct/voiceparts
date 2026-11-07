"""2.2: o PC prepara o pedido e envia só o que dá para cantar."""
import json

import pytest

from app import config, preparador


@pytest.fixture(autouse=True)
def sem_espera():
    """a espera da fila é do módulo: cada teste começa sem ela"""
    preparador.WAIT["ate"] = 0.0


def _folder(situacao="pronta", big=False):
    f = config.SONGS / "grupo-musica"
    f.mkdir(parents=True)
    (f / "relatorio.json").write_text(json.dumps({"situacao": situacao, "musica": {"title": "Música", "artist": "Grupo", "itunes_id": 7}}), encoding="utf-8")
    for name in preparador.FILES:
        (f / name).write_bytes(b"x" * 10)
    # um song.json de verdade: o preparador confere o formato antes de enviar (1.1)
    (f / "song.json").write_text(json.dumps({"artist": "Grupo", "title": "Música", "duration": 9.0, "lines": [
        {"start": 1.0, "end": 2.0, "text": "oi", "rom": "oi", "hasHangul": False, "words": [None]}]}), encoding="utf-8")
    if big:
        with open(f / "video-comvoz.mp4", "wb") as fh:
            fh.truncate(preparador.MAX_BYTES + 1)
    return f


def test_envia_os_arquivos_e_poe_na_biblioteca(monkeypatch):
    sent, posted = [], []
    monkeypatch.setattr(preparador, "_put", lambda path, fh: sent.append(path))
    monkeypatch.setattr(preparador, "_size_online", lambda path: (config.SONGS / "grupo-musica" / path.split("/")[-1]).stat().st_size)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    preparador.send(_folder())
    assert sent == [f"musicas/grupo-musica/{n}" for n in preparador.FILES]
    assert posted == [("/api/pc/musica", {"slug": "grupo-musica", "titulo": "Música", "artista": "Grupo", "itunes_id": 7, "situacao": "pronta"})]


def test_tamanho_diferente_no_ar_nao_entra_na_biblioteca(monkeypatch):
    posted = []
    monkeypatch.setattr(preparador, "_put", lambda path, fh: None)
    monkeypatch.setattr(preparador, "_size_online", lambda path: 3)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append(path) or {})
    with pytest.raises(IOError):
        preparador.send(_folder())
    assert posted == []


def test_musica_que_nao_da_nao_e_enviada(monkeypatch):
    monkeypatch.setattr(preparador, "_put", lambda path, fh: pytest.fail("enviou"))
    with pytest.raises(ValueError):
        preparador.send(_folder("não dá"))


def test_arquivo_grande_demais_para_um_envio_avisa_antes(monkeypatch):
    monkeypatch.setattr(preparador, "_put", lambda path, fh: pytest.fail("enviou"))
    with pytest.raises(ValueError, match="limite"):
        preparador.send(_folder(big=True))


def test_estado_e_motivo_do_pedido():
    assert preparador.outcome({"situacao": "quase pronta"}) == ("quase pronta", None)
    assert preparador.outcome({"situacao": "não dá", "parou_em": "Letra (existe)"}) == ("não dá", "Letra (existe)")
    assert preparador.outcome({"situacao": "tentar depois", "indisponivel": "YouTube"}) == ("tentar depois", "YouTube")
    assert preparador.outcome({}) == ("erro", None)


def test_pedido_que_falha_no_envio_vira_erro_com_motivo(monkeypatch):
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {"situacao": "pronta", "slug": "grupo-musica"})
    monkeypatch.setattr(preparador, "send", lambda folder: (_ for _ in ()).throw(IOError("caiu")))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    assert preparador.prepare({"id": 3, "artista": "Grupo", "titulo": "Música", "itunes_id": 7}) == ("erro", "envio: caiu")
    assert posted[-1] == ("/api/pc/pedido/3", {"estado": "erro", "slug": "grupo-musica", "motivo": "envio: caiu"})


PEDIDO = {"id": 3, "artista": "Grupo", "titulo": "Música", "itunes_id": 7}


def test_cada_etapa_aparece_no_app_enquanto_prepara(monkeypatch):
    # 2.4: o pipeline avisa a etapa que acabou; o app mostra a próxima, em linguagem dela, e quanto já foi
    posted = []
    def run(q, i, video, on_line=None):
        for step in ("áudio", "separação"):
            on_line(f"ETAPA {step}\n")
        return {"situacao": "não dá", "parou_em": "Letra (existe)"}
    monkeypatch.setattr(preparador, "run_isolated", run)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    preparador.prepare(PEDIDO)
    steps = [b for path, b in posted if b and b.get("estado") == "preparando"]
    assert [b["etapa"] for b in steps] == ["Baixando a música…", "Procurando a letra…", "Acertando o tempo da letra…"]
    assert steps[1]["progresso"] < steps[2]["progresso"]


def test_bloqueio_do_youtube_devolve_o_pedido_e_a_fila_espera(monkeypatch):
    # 1.54: o bloqueio nunca decide; o pedido volta para a fila e a fila inteira espera, sem gastar tentativas
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {
        "situacao": "tentar depois", "indisponivel": "YouTube pediu para confirmar que não é um robô", "pedidos": {"YouTube": 3}})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    monkeypatch.setattr(preparador.time, "time", lambda: 1000.0)
    assert preparador.prepare(PEDIDO)[0] == "esperando"
    assert posted[-1][1]["estado"] == "esperando"
    assert preparador.WAIT["ate"] == 1000.0 + preparador.BLOCK_WAIT_S


def test_musica_nova_espaca_a_proxima_e_a_fila_nao_pega_antes(monkeypatch):
    # 1.54: ~13 músicas novas por hora bloquearam; com 5 min entre as que pedem ao YouTube, são 12 por hora
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {"situacao": "não dá", "parou_em": "Áudio", "pedidos": {"YouTube": 6}})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {"pedido": None})
    now = [1000.0]
    monkeypatch.setattr(preparador.time, "time", lambda: now[0])
    preparador.prepare(PEDIDO)
    assert preparador.WAIT["ate"] == 1000.0 + preparador.YOUTUBE_GAP_S
    posted.clear(); now[0] = 1100.0
    preparador.once()
    assert [path for path, _ in posted] == ["/api/pc/sinal"]      # esperando: só dá sinal, não pega pedido
    posted.clear(); now[0] = 1000.0 + preparador.YOUTUBE_GAP_S + 1
    preparador.once()
    assert [path for path, _ in posted] == ["/api/pc/proximo"]


def test_musica_ja_preparada_nao_espera(monkeypatch):
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {"situacao": "não dá", "parou_em": "Letra", "pedidos": {}})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    monkeypatch.setattr(preparador.time, "time", lambda: 5000.0)
    preparador.WAIT["ate"] = 0.0
    preparador.prepare(PEDIDO)
    assert preparador.WAIT["ate"] == 0.0



def test_lrclib_fora_do_ar_nao_segura_a_fila_e_tenta_de_novo_depois(monkeypatch):
    # 2.13: a atualização do dia falha; a fila segue, e só uma hora depois ela tenta de novo
    calls = []
    preparador.DAILY["proxima"] = 0.0
    monkeypatch.setattr(preparador.lrclib_diario, "due", lambda: True)
    monkeypatch.setattr(preparador, "songs_that_matter", lambda: [("Grupo", "Música")])
    monkeypatch.setattr(preparador.lrclib_diario, "run", lambda songs: calls.append(songs) or (_ for _ in ()).throw(preparador.requests.ConnectionError("fora")))
    monkeypatch.setattr(preparador.time, "time", lambda: 1000.0)
    preparador.daily()
    preparador.daily()
    assert calls == [[("Grupo", "Música")]] and preparador.DAILY["proxima"] == 1000.0 + preparador.LRCLIB_RETRY_S


def test_o_laco_retoma_atualiza_e_pega_pedidos_ate_parar(monkeypatch):
    posted, stop = [], preparador.threading.Event()
    monkeypatch.setattr(preparador, "daily", lambda: posted.append("dia"))
    monkeypatch.setattr(preparador.ytdlp, "daily", lambda force=False: posted.append(f"yt-dlp{' (início)' if force else ''}") and None)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append(path) or {"retomados": 1})
    monkeypatch.setattr(preparador, "once", lambda: stop.set())
    preparador.loop(stop)
    assert posted == ["/api/pc/retomar", "yt-dlp (início)", "yt-dlp", "dia"]


def test_falha_no_preparo_deixa_o_erro_inteiro_no_registro_do_pc(monkeypatch, tmp_path):
    # 2.12: o pedido leva só a última linha (nunca aparece na tela); o erro inteiro fica em data/logs/pipeline
    from app import holdout

    class Crash:
        def __init__(self, args, stderr, **kw):
            stderr.write(b"Traceback (most recent call last):\n  File \"x.py\"\nRuntimeError: CUDA out of memory\n")
            self.stdout, self.returncode = iter(["ETAPA \xe1udio\n"]), 1
        def wait(self):
            return 1
    monkeypatch.setattr(config, "DATA", tmp_path)
    monkeypatch.setattr(holdout.subprocess, "Popen", Crash)
    rep = holdout.run_isolated("Grupo Música", 7, video=True)
    assert rep["situacao"] == "erro" and rep["parou_em"] == "RuntimeError: CUDA out of memory"
    log = (tmp_path / "logs" / "pipeline").glob("*Grupo-Música.log")
    text = next(log).read_text(encoding="utf-8")
    assert "Traceback" in text and "ETAPA" in text and "--itunes-id 7" in text
