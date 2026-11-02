import pytest

from app import ccl, config, fingerprint, lrclib, official, pipeline, separate

META = {"title": "Supernova", "artist": "aespa", "album": "", "duration": 179.0}
CHOSEN = {"id": "LCIs3JXb5Aw", "channel": "aespa", "duration": 179, "identidade": "som"}
LINES = [(float(i * 4 + 2), f"frase {i} 가나다") for i in range(10)]


@pytest.fixture
def base(monkeypatch, tmp_path):
    """um pipeline em que tudo dá certo até a separação, que não pode ser chamada"""
    monkeypatch.setattr(config, "SONGS", tmp_path)
    monkeypatch.setattr(official, "itunes", lambda q: META)
    monkeypatch.setattr(official, "choose", lambda meta, folder: (dict(CHOSEN), ["ok"]))
    monkeypatch.setattr(fingerprint, "artist_aliases", lambda path, artist: [])
    monkeypatch.setattr(pipeline, "audio_seconds", lambda p: 179.0)
    monkeypatch.setattr(lrclib, "entries", lambda a, t, d, only_ids=None: ([(i, LINES) for i in range(5)], {}))
    monkeypatch.setattr(ccl, "find_post", lambda a, t, aliases=(): 1)
    monkeypatch.setattr(ccl, "blocks", lambda pid: {"Hangul": ["가나다"], "Romanization": ["ganada"]})
    monkeypatch.setattr(ccl, "confirm", lambda lines, b: 0.98)
    monkeypatch.setattr(ccl, "fan_romanization", lambda lines, b: ([x.split() for x in lines], 1.0))

    def no_separation(folder):
        raise AssertionError("a separação não deveria rodar depois de uma verificação bloqueante")
    monkeypatch.setattr(separate, "separate", no_separation)
    return monkeypatch


def test_download_incompleto_para_na_hora(base):
    base.setattr(pipeline, "audio_seconds", lambda p: 60.0)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["parou_em"] == "Download" and rep["situacao"] == "não dá"


def test_sem_letra_para_na_hora(base):
    base.setattr(lrclib, "entries", lambda a, t, d, only_ids=None: ([], {}))
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["parou_em"] == "Letra (existe)"


def test_letra_que_contradiz_a_segunda_fonte_para_na_hora(base):
    base.setattr(ccl, "confirm", lambda lines, b: 0.4)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["parou_em"] == "Letra (não contradiz)"


@pytest.mark.parametrize("sim,stops,confirmed", [(0.24, True, False), (0.68, False, False), (0.87, False, True)])
def test_tres_zonas_da_segunda_fonte(base, sim, stops, confirmed):
    # 0,24 = post de outra música; 0,68 = refrão em outra escrita; 0,87 = ad-libs transcritos diferente (1.38)
    base.setattr(ccl, "confirm", lambda lines, b: sim)
    # 3 sincronizações independentes (tempos diferentes), como pede a confirmação
    base.setattr(lrclib, "entries", lambda a, t, d, only_ids=None: ([(i, [(s + 0.1 * i, x) for s, x in LINES]) for i in range(3)], {}))
    base.setattr(separate, "separate", lambda folder: (_ for _ in ()).throw(pipeline.Stop("depois da letra")))
    rep = pipeline.run("aespa Supernova", video=False)
    assert (rep.get("parou_em") == "Letra (não contradiz)") is stops
    if not stops:
        assert rep["verificacoes"]["Letra (confirmada)"]["passou"] is confirmed


def test_tempos_fora_de_ordem_sao_pegos():
    from app import sync
    lines = [{"start": 5.0, "end": 8.0, "words": []}, {"start": 2.0, "end": 4.0, "words": []}]
    assert any("antes da anterior" in p for p in sync.time_problems(lines, 179))
    assert sync.time_problems([{"start": 2.0, "end": 4.0, "words": [[2.1, 3.0]]}], 179) == []
