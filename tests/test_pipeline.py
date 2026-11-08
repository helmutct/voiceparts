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
    monkeypatch.setattr(fingerprint, "recording_names", lambda path, artist: ([], []))
    monkeypatch.setattr(pipeline, "audio_seconds", lambda p: 179.0)
    monkeypatch.setattr(lrclib, "entries", lambda a, t, d, only_ids=None: ([(i, LINES) for i in range(5)], {}))
    monkeypatch.setattr(ccl, "find_post", lambda a, t, aliases=(): 1)
    monkeypatch.setattr(ccl, "blocks", lambda pid: {"Hangul": ["가나다"], "Romanization": ["ganada"]})
    monkeypatch.setattr(ccl, "contest", lambda lines, pid, b, song: {"posicao": 1, "de": 20, "semelhanca": 0.98, "melhor_outro": 0.1})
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
    # sem letra nenhuma: nem sincronizada, nem sem tempo (4.4)
    base.setattr(lrclib, "entries", lambda a, t, d, only_ids=None: ([], {}))
    base.setattr(lrclib, "plain_entries", lambda a, t, d: [])
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["parou_em"] == "Letra (existe)"


def test_letra_que_contradiz_a_segunda_fonte_para_na_hora(base):
    base.setattr(ccl, "contest", lambda lines, pid, b, song: {"posicao": 2, "de": 20, "semelhanca": 0.1, "melhor_outro": 0.9})
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["parou_em"] == "Letra (não contradiz)"


def test_tempos_fora_de_ordem_sao_pegos():
    from app import sync
    lines = [{"start": 5.0, "end": 8.0, "words": []}, {"start": 2.0, "end": 4.0, "words": []}]
    assert any("antes da anterior" in p for p in sync.time_problems(lines, 179))
    assert sync.time_problems([{"start": 2.0, "end": 4.0, "words": [[2.1, 3.0]]}], 179) == []


def test_letra_pelo_nome_que_o_som_revelou(base):
    # 1.45: o iTunes diz "If"; a gravação e as letras dizem "만약에"
    base.setattr(pipeline.official, "choose", lambda meta, folder: ({**CHOSEN, "aliases": ["태연"], "titulos": ["만약에"]}, ["ok"]))
    asked = []

    def entries(a, t, d, only_ids=None):
        asked.append((a, t))
        return ([(i, LINES) for i in range(3)], {}) if t == "만약에" else ([], {})
    base.setattr(lrclib, "entries", entries)
    base.setattr(separate, "separate", lambda folder: (_ for _ in ()).throw(pipeline.Stop("depois da letra")))
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["verificacoes"]["Letra (existe)"]["passou"] and asked[-1][1] == "만약에"


@pytest.mark.parametrize("letter,identity,moved,early,translated,want", [
    ((1, 1), "som", 0.1, False, False, []),
    ((5, 1), "som", 0.1, False, False, ["so_o_whisper_provou_a_letra"]),
    ((1, 3), "som", 0.1, False, False, []),  # o alinhador sozinho é a prova de sempre
    ((1, 1), "nomes", 0.1, False, False, []),  # só pelos nomes, mas com as duas provas no áudio (Janet Suhh)
    ((1, 2), "nomes", 0.1, False, False, ["audio_so_pelos_nomes"]),
    ((1, 1), "som", -6.4, False, False, ["letra_movida_mais_de_1s"]),
    ((1, 1), "som", 0.4, True, False, ["letra_termina_antes_do_fim"]),
    ((1, 1), "som", 0.1, False, True, ["titulo_em_outra_lingua"]),
    ((1, 1), "nomes_contra_som", 0.1, False, False, ["audio_contra_o_som"]),  # mesmo com as duas provas, fica a pergunta
])
def test_regras_de_caso(letter, identity, moved, early, translated, want):
    # 1.48: a regra usada fica anotada
    got = pipeline.case_rules({"posicao": letter[0], "ouvida_posicao": letter[1]}, identity, moved, early, translated)
    assert got == want


def test_toda_regra_de_caso_declara_se_exige_pergunta():
    used = pipeline.case_rules({"posicao": 5, "ouvida_posicao": 1}, "nomes", 9, True, True)
    assert set(used) <= set(pipeline.CASE_RULES) and all(isinstance(v, bool) for v in pipeline.CASE_RULES.values())


def test_titulos_em_hangul_do_mesmo_artista_ficam_em_pastas_diferentes():
    # 1.52: "안녕이라고 말하지마" usou o áudio guardado de "거북이", na mesma pasta `davichi`
    a, b = pipeline.folder_name("DAVICHI", "거북이"), pipeline.folder_name("DAVICHI", "안녕이라고 말하지마")
    assert a != b and a.startswith("davichi-") and a == pipeline.folder_name("DAVICHI", "거북이")
    assert pipeline.folder_name("다비치", "This Love") != pipeline.folder_name("다른가수", "This Love")


def test_nomes_latinos_continuam_com_a_mesma_pasta():
    assert pipeline.folder_name("aespa", "Supernova") == "aespa-supernova"
    assert pipeline.folder_name("Marília Mendonça", "Supera") == "marilia-mendonca-supera"
    assert pipeline.folder_name("LE SSERAFIM", "UNFORGIVEN") == "le-sserafim-unforgiven"


def test_mesmo_nome_com_outra_duracao_e_outra_musica(tmp_path):
    import json
    (tmp_path / "relatorio.json").write_text(json.dumps({"musica": {"itunes_id": 1, "duration": 100.0}}), encoding="utf-8")
    assert not pipeline.same_song_in_folder(tmp_path, {"itunes_id": 2, "duration": 200.0})  # "Intro" de outro álbum
    assert pipeline.same_song_in_folder(tmp_path, {"itunes_id": 2, "duration": 101.0})  # a mesma, em outro álbum
    assert pipeline.same_song_in_folder(tmp_path, {"itunes_id": 1, "duration": 200.0})
    assert pipeline.same_song_in_folder(tmp_path / "nao-existe", {"itunes_id": 2, "duration": 200.0})


def test_musica_diferente_com_mesmo_nome_nao_usa_o_audio_guardado(base, tmp_path):
    import json
    folder = config.SONGS / "aespa-supernova"; folder.mkdir(parents=True)
    (folder / "relatorio.json").write_text(json.dumps({"musica": {"itunes_id": 1, "duration": 100.0}}), encoding="utf-8")
    base.setattr(official, "itunes", lambda q: {**META, "itunes_id": 2})
    base.setattr(separate, "separate", lambda f: (_ for _ in ()).throw(pipeline.Stop("depois da letra")))
    assert pipeline.run("aespa Supernova", video=False)["slug"] == "aespa-supernova-2"
