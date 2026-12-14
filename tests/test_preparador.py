"""2.2: o PC prepara o pedido e envia só o que dá para cantar."""
import json

import pytest

from app import config, preparador


@pytest.fixture(autouse=True)
def sem_espera():
    """a espera da fila é do módulo: cada teste começa sem ela"""
    preparador.WAIT["ate"] = 0.0


ESCOLHAS_DO_DUETO, PRE_ANALISES = preparador.escolhas_do_dueto, preparador.pre_analises


@pytest.fixture(autouse=True)
def sem_nuvem_das_fotos(monkeypatch):
    """as escolhas das fotos e a pré-análise falam com a nuvem: nos testes, só quando o teste pede"""
    monkeypatch.setattr(preparador, "escolhas_do_dueto", lambda p: {})
    monkeypatch.setattr(preparador, "pre_analises", lambda stop: None)
    monkeypatch.setenv("VP_ESCOLHAS", "0")   # (prepare liga; volta ao fim do teste)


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


@pytest.fixture(autouse=True)
def nuvem_sem_a_musica(monkeypatch):
    # a nuvem ainda não tem a música, a não ser que o teste diga outra coisa
    monkeypatch.setattr(preparador, "_cloud_adjusted", lambda slug: False)


def test_envia_os_arquivos_e_poe_na_biblioteca(monkeypatch):
    sent, posted = [], []
    monkeypatch.setattr(preparador, "_put", lambda path, fh: sent.append(path))
    monkeypatch.setattr(preparador, "_size_online", lambda path: (config.SONGS / "grupo-musica" / path.split("/")[-1]).stat().st_size)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    preparador.send(_folder())
    # (20/11/2026: os envios vão ao mesmo tempo; a ordem não importa, o conjunto sim)
    assert sorted(sent) == sorted(f"musicas/grupo-musica/{n}" for n in preparador.FILES)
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
    # ⚠️ limpar_descartados() does a real GET with a 60 s timeout. Unmocked it
    # hangs the suite — and the RCS workspace has no network at all.
    monkeypatch.setattr(preparador, "limpar_descartados", lambda: posted.append("descartados"))
    monkeypatch.setattr(preparador, "daily", lambda: posted.append("dia"))
    monkeypatch.setattr(preparador, "bring_marks", lambda: posted.append("marcas"))
    monkeypatch.setattr(preparador, "bring_events", lambda: posted.append("eventos"))
    monkeypatch.setattr(preparador, "bring_theme", lambda: posted.append("tema"))
    monkeypatch.setattr(preparador, "bring_groups", lambda: posted.append("grupos"))
    monkeypatch.setattr(preparador, "make_covers", lambda: posted.append("covers"))
    monkeypatch.setattr(preparador.limpeza, "run", lambda base, post: posted.append("limpeza"))
    monkeypatch.setattr(preparador.ytdlp, "daily", lambda force=False: posted.append(f"yt-dlp{' (início)' if force else ''}") and None)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append(path) or {"retomados": 1})
    monkeypatch.setattr(preparador, "once", lambda: stop.set())
    preparador.loop(stop)
    assert posted == ["/api/pc/retomar", "yt-dlp (início)", "yt-dlp", "dia", "descartados", "marcas", "eventos", "tema", "grupos", "covers", "limpeza"]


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


def _fora_do_ar(monkeypatch, posted):
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {
        "situacao": "tentar depois", "indisponivel": "YouTube indisponível (HTTP 503)", "slug": "grupo-musica", "pedidos": {}})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})


def test_servico_fora_do_ar_volta_para_a_fila_com_espera_crescente(monkeypatch):
    # 2.21: a fila age sozinha; a espera cresce a cada tentativa
    posted = []
    _fora_do_ar(monkeypatch, posted)
    waits = []
    for n in range(3):
        assert preparador.prepare({**PEDIDO, "tentativas": n})[0] == "esperando"
        waits.append(posted[-1][1]["tentar_em_s"])
    assert waits == [120, 300, 900] and posted[-1][1]["estado"] == "esperando"


def test_depois_de_muito_tempo_vira_erro_e_aparece_no_ama_erro(monkeypatch):
    from app import ama_erro
    posted = []
    _fora_do_ar(monkeypatch, posted)
    estado, motivo = preparador.prepare({**PEDIDO, "tentativas": len(preparador.RETRY_MIN)})
    assert estado == "erro" and posted[-1][1]["estado"] == "erro" and "tentar_em_s" not in posted[-1][1]
    last = ama_erro.last_error()
    assert last["situacao"] == "erro" and last["pedido"] == "Grupo Música" and "desisti" in last["relatorio"]


def test_pipeline_que_caiu_aparece_no_ama_erro(monkeypatch):
    from app import ama_erro
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {
        "situacao": "erro", "parou_em": "RuntimeError: x", "registro": "data/logs/pipeline/x.log", "verificacoes": {}})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    preparador.prepare(PEDIDO)
    assert "data/logs/pipeline/x.log" in ama_erro.last_error()["relatorio"]


def test_sem_rede_o_resultado_espera_a_rede_voltar(monkeypatch):
    tries, slept = [], []
    def post(path, body=None):
        tries.append(path)
        if len(tries) < 3:
            raise preparador.requests.ConnectionError("sem rede")
        return {"ok": True}
    monkeypatch.setattr(preparador, "_post", post)
    monkeypatch.setattr(preparador.time, "sleep", slept.append)
    assert preparador._post_until_sent("/api/pc/pedido/3", {"estado": "pronta"}) == {"ok": True}
    assert len(tries) == 3 and slept == [preparador.IDLE_S] * 2


def test_pedido_de_ajuste_guarda_a_versao_da_nuvem_antes_de_refazer(monkeypatch):
    # 2.20: a nuvem é a dona do song.json; a versão dela vai para ajustes.json, e o pipeline a põe por cima
    folder = _folder()
    nuvem = {"artist": "Grupo", "title": "Música", "duration": 9.0, "ajustada_em": "2026-11-08T13:00:00Z", "lines": []}
    seen = []
    monkeypatch.setattr(preparador, "_get_song", lambda slug: nuvem)
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: seen.append((folder / "ajustes.json").exists()) or {"situacao": "não dá", "parou_em": "x"})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    preparador.prepare({**PEDIDO, "tipo": "ajuste", "slug": "grupo-musica"})
    assert seen == [True] and json.loads((folder / "ajustes.json").read_text(encoding="utf-8"))["ajustada_em"] == nuvem["ajustada_em"]


def test_song_json_sem_ajuste_nao_vira_ajustes_e_apaga_os_antigos(monkeypatch):
    # 2.8: um "Desfazer" até o começo deixa a nuvem sem ajuste; os ajustes guardados no PC saem também
    folder = _folder()
    (folder / "ajustes.json").write_text("{}", encoding="utf-8")
    monkeypatch.setattr(preparador, "_get_song", lambda slug: {"lines": []})
    assert preparador.fetch_adjustments("grupo-musica") is False and not (folder / "ajustes.json").exists()


def test_marcas_do_ta_estranho_entram_no_historico_e_a_nuvem_fica_sabendo(monkeypatch):
    # 2.19: o PC traz as marcas; repetir não duplica
    from app import history
    marca = {"id": 4, "slug": "grupo-musica", "instante": 61.2, "frase": 12, "texto": "oi", "versao": "abc", "criada": "2026-11-08T14:00:00Z", "trazida": 0}
    class R:
        def raise_for_status(self): pass
        def json(self): return {"marcas": [marca]}
    posted = []
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: R())
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    assert preparador.bring_marks() == 1 and preparador.bring_marks() == 1
    assert posted[-1] == ("/api/pc/marcas/trazidas", {"ids": [4]})
    with history.connect() as db:
        rows = db.execute("select slug, instante, frase, texto from marcas").fetchall()
    assert [tuple(r) for r in rows] == [("grupo-musica", 61.2, 12, "oi")]


def test_resultado_velho_nao_sobrescreve_a_nuvem(monkeypatch):
    # 2.20: a nuvem mudou (um ajuste novo, ou um "Desfazer") enquanto o PC refazia: nada é enviado
    monkeypatch.setattr(preparador, "_put", lambda path, fh: pytest.fail("enviou"))
    monkeypatch.setattr(preparador, "_cloud_adjusted", lambda slug: "2026-11-08T14:00:00Z")
    with pytest.raises(preparador.Superseded):
        preparador.send(_folder())


def test_mesma_versao_da_nuvem_envia(monkeypatch):
    folder = _folder()
    song = json.loads((folder / "song.json").read_text(encoding="utf-8")); song["ajustada_em"] = "2026-11-08T14:00:00Z"
    (folder / "song.json").write_text(json.dumps(song), encoding="utf-8")
    sent = []
    monkeypatch.setattr(preparador, "_cloud_adjusted", lambda slug: "2026-11-08T14:00:00Z")
    monkeypatch.setattr(preparador, "_put", lambda path, fh: sent.append(path))
    monkeypatch.setattr(preparador, "_size_online", lambda path: (folder / path.split("/")[-1]).stat().st_size)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    preparador.send(folder)
    assert "musicas/grupo-musica/song.json" in sent


def test_pedido_superado_termina_sem_enviar(monkeypatch):
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {"situacao": "pronta", "slug": "grupo-musica"})
    monkeypatch.setattr(preparador, "send", lambda folder: (_ for _ in ()).throw(preparador.Superseded("outra versão")))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    assert preparador.prepare(PEDIDO)[0] == "pronta" and posted[-1][1]["motivo"].startswith("superado")


def test_nao_da_leva_o_motivo_em_codigo(monkeypatch):
    # 2.23: o app mostra a frase dela; o PC manda só o código
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None: {"situacao": "não dá", "parou_em": "Áudio", "slug": "x"})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    preparador.prepare(PEDIDO)
    assert posted[-1][1]["estado"] == "não dá" and posted[-1][1]["codigo"] == "sem_oficial"


def test_eventos_do_celular_entram_no_historico(monkeypatch):
    # 2.24: cada ação dela, ligada à música e à versão; trazer de novo não duplica
    from app import history
    ev = {"id": 7, "tipo": "ab", "slug": "grupo-musica", "frase": 3, "dado": '{"resposta": "B"}', "versao": "abc; ajustada x", "criado": "2026-11-08T15:00:00Z", "trazido": 0}
    class R:
        def raise_for_status(self): pass
        def json(self): return {"eventos": [ev]}
    posted = []
    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: R())
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    assert preparador.bring_events() == 1 and preparador.bring_events() == 1
    assert posted[-1] == ("/api/pc/eventos/trazidos", {"ids": [7]})
    with history.connect() as db:
        assert [tuple(r) for r in db.execute("select tipo, slug, frase, versao from eventos")] == [("ab", "grupo-musica", 3, "abc; ajustada x")]


def test_letra_colada_vai_para_o_pipeline(monkeypatch):
    # 4.6: o pedido "colar" baixa a letra colada e passa ao pipeline
    seen = []
    monkeypatch.setattr(preparador, "fetch_pasted", lambda p: config.DATA / "tmp" / "x.txt")
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video, on_line=None, extra=None: seen.append(extra) or {"situacao": "não dá", "parou_em": "x"})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    preparador.prepare({**PEDIDO, "tipo": "colar"})
    assert seen == [["--letra-colada", str(config.DATA / "tmp" / "x.txt")]]


def test_gravacao_vira_cover_na_nuvem_ou_volta_com_o_motivo(monkeypatch, tmp_path):
    # 7.2: a gravação que chegou é baixada, montada num processo à parte e o cover sobe; sem a música no PC, o motivo
    monkeypatch.setattr(preparador.config, "SONGS", tmp_path)
    (tmp_path / "grupo-musica").mkdir(); (tmp_path / "grupo-musica" / "video-karaoke.mp4").write_bytes(b"v")
    lista = [{"id": 7, "slug": "grupo-musica", "chave": "gravacoes/grupo-musica/1-video.mp4", "tipo": "video", "inicio_s": None},
             {"id": 8, "slug": "outra", "chave": "gravacoes/outra/2-microfone.webm", "tipo": "microfone", "inicio_s": 3.5}]

    class R:
        def __init__(self, url): self.url, self.content = url, b"gravado"
        def raise_for_status(self): pass
        def json(self): return {"gravacoes": lista}

    posted, put, ran = [], [], []
    monkeypatch.setattr(preparador.requests, "get", lambda url, **k: R(url))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    monkeypatch.setattr(preparador, "_put", lambda key, f: put.append((key, f.read())))

    def run(args, **k):
        ran.append(args[3:])
        (tmp_path / "grupo-musica" / "covers" / "1-video-cover.mp4").write_bytes(b"cover")
        return preparador.subprocess.CompletedProcess(args, 0, '{"inicio_na_musica_s": 54.77}', "")
    monkeypatch.setattr(preparador.subprocess, "run", run)
    assert preparador.make_covers() == 1
    assert (tmp_path / "grupo-musica" / "covers" / "1-video.mp4").read_bytes() == b"gravado"
    assert ran == [[str(tmp_path / "grupo-musica"), str(tmp_path / "grupo-musica" / "covers" / "1-video.mp4"), "video"]]
    assert put == [("gravacoes/grupo-musica/1-video-cover.mp4", b"cover")]
    assert posted == [("/api/pc/gravacoes/7/montada", {"cover": "gravacoes/grupo-musica/1-video-cover.mp4"}),
                      ("/api/pc/gravacoes/8/montada", {"erro": "a música não está pronta neste computador"})]


def test_erro_de_verdade_avisa_o_papai(monkeypatch):
    """o app diz "já avisei o papai": uma música que dá erro chama o aviso da bandeja"""
    avisos, posts = [], []
    monkeypatch.setattr(preparador, "AVISO_PAPAI", avisos.append)
    monkeypatch.setattr(preparador, "_post_until_sent", lambda path, body: posts.append(body))
    monkeypatch.setattr(preparador, "_stage", lambda *a: None)
    monkeypatch.setattr(preparador, "_awake", lambda on: None)
    monkeypatch.setattr(preparador, "_keep_signaling", lambda stop: None)
    monkeypatch.setattr(preparador, "run_isolated", lambda *a, **k: {"situacao": "erro", "erro": {"tipo": "TypeError", "detalhe": "x"}, "slug": "a-b"})
    monkeypatch.setattr(preparador, "_remember", lambda *a: None)
    estado, _ = preparador.prepare({"id": 9, "artista": "Grupo", "titulo": "Música", "itunes_id": 1, "tipo": "musica"})
    assert estado == "erro" and posts[-1]["estado"] == "erro"
    assert len(avisos) == 1 and avisos[0].startswith("Grupo — Música: não deu")


def test_letra_colada_num_pedido_que_nao_deu_vem_do_pedido(monkeypatch, tmp_path):
    # 12/11/2026: o pedido que não deu certo já tem o nome da música (slug); a letra que ela colou nele fica guardada no
    # pedido (pedidos/<id>/), e não na música. O PC procurava na música, não achava, e o pedido voltava para a fila para
    # sempre. Agora procura primeiro no pedido; a letra colada nos Ajustes (na música) continua valendo
    pedidos = {"pedidos/41/letra_colada.txt": "frase um\nfrase dois"}
    musicas = {"musicas/grupo-musica/letra_colada.txt": "da música\noutra"}

    class R:
        def __init__(self, texto): self.texto = texto
        @property
        def text(self): return self.texto
        def raise_for_status(self):
            if self.texto is None: raise preparador.requests.HTTPError("404")

    def get(url, **k):
        chave = url.split("/files/", 1)[1]
        return R({**pedidos, **musicas}.get(chave))
    monkeypatch.setattr(preparador.requests, "get", get)
    monkeypatch.setattr(preparador.config, "DATA", tmp_path)
    monkeypatch.setenv("APP_ACCESS_KEY", "x")
    assert preparador.fetch_pasted({"id": 41, "slug": "grupo-musica", "tipo": "colar"}).read_text(encoding="utf-8") == "frase um\nfrase dois"
    # colada nos Ajustes (o pedido de refazer não tem arquivo próprio): vem da música
    assert preparador.fetch_pasted({"id": 42, "slug": "grupo-musica", "tipo": "colar"}).read_text(encoding="utf-8") == "da música\noutra"


def test_dueto_faz_o_video_envia_e_continua_dando_sinal(monkeypatch, tmp_path):
    """You & Me: o pedido dueto:<voiceparts>:<you> vira o vídeo do dueto na nuvem, e o PC não aparece desligado no render"""
    f = _folder()
    monkeypatch.setattr(config, "VIDEO", tmp_path / "video")
    pub = config.VIDEO / "public" / "musicas" / "grupo-musica"; pub.mkdir(parents=True)
    (pub / "instrumental.m4a").write_bytes(b"x")
    rodou, sinal, sent, posted = [], [], [], []

    def run(cmd, **kw):
        rodou.append(cmd)
        (f / "video-dueto-wonyoung_yujin.mp4").write_bytes(b"v" * 20)
        (f / "video-dueto-wonyoung_yujin.json").write_text('{"lados": {}}', encoding="utf-8")
        return type("R", (), {"returncode": 0, "stdout": "", "stderr": ""})()
    monkeypatch.setattr(preparador.subprocess, "run", run)
    monkeypatch.setattr(preparador, "_keep_signaling", lambda stop: sinal.append(stop))
    monkeypatch.setattr(preparador, "_awake", lambda on: None)
    monkeypatch.setattr(preparador, "_put", lambda path, fh: sent.append(path))
    monkeypatch.setattr(preparador, "_size_online", lambda path: 20)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    estado, motivo = preparador.prepare({"id": 9, "slug": "grupo-musica", "tipo": "dueto:wonyoung:yujin", "titulo": "Música"})
    assert (estado, motivo) == ("pronta", None)
    assert rodou[0][1:] == ["-m", "app.dueto", str(f), "wonyoung", "yujin", "--video"]
    # a divisão vai junto, antes do vídeo
    assert sent == ["musicas/grupo-musica/video-dueto-wonyoung_yujin.json", "musicas/grupo-musica/video-dueto-wonyoung_yujin.mp4"]
    assert sinal and sinal[0].is_set()     # o sinal rodou durante o render, e parou no fim
    assert ("/api/pc/pedido/9", {"estado": "pronta", "slug": "grupo-musica", "motivo": None}) in posted
    # cada aviso de etapa leva a música: a tela do You & Me acha o pedido por ela
    etapas = [b for path, b in posted if path == "/api/pc/pedido/9" and b.get("estado") == "preparando"]
    assert etapas and all(b.get("slug") == "grupo-musica" for b in etapas)


def test_dueto_com_a_divisao_que_ela_escolheu(monkeypatch, tmp_path):
    """dueto:<voiceparts>:<you>:<os do lado dela>: o PC faz o vídeo com essa divisão (e com nenhum outro do lado dela)"""
    f = _folder()
    monkeypatch.setattr(config, "VIDEO", tmp_path / "video")
    pub = config.VIDEO / "public" / "musicas" / "grupo-musica"; pub.mkdir(parents=True)
    (pub / "instrumental.m4a").write_bytes(b"x")
    rodou = []

    def run(cmd, **kw):
        rodou.append(cmd)
        (f / "video-dueto-wonyoung_yujin.mp4").write_bytes(b"v" * 20)
        return type("R", (), {"returncode": 0, "stdout": "", "stderr": ""})()
    monkeypatch.setattr(preparador.subprocess, "run", run)
    monkeypatch.setattr(preparador, "_keep_signaling", lambda stop: None)
    monkeypatch.setattr(preparador, "_awake", lambda on: None)
    monkeypatch.setattr(preparador, "_put", lambda path, fh: None)
    monkeypatch.setattr(preparador, "_size_online", lambda path: 20)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: {})
    preparador.prepare({"id": 9, "slug": "grupo-musica", "tipo": "dueto:wonyoung:yujin:liz,rei", "titulo": "Música"})
    preparador.prepare({"id": 10, "slug": "grupo-musica", "tipo": "dueto:wonyoung:yujin:", "titulo": "Música"})
    assert rodou[0][1:] == ["-m", "app.dueto", str(f), "wonyoung", "yujin", "--com-voiceparts", "liz,rei", "--video"]
    assert rodou[1][1:] == ["-m", "app.dueto", str(f), "wonyoung", "yujin", "--com-voiceparts", "", "--video"]
