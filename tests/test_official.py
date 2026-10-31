from app import official

META = {"title": "Supernova", "artist": "aespa", "duration": 178.9}


def cand(vid, channel, duration=179, artists=None, title="Supernova"):
    return {"id": vid, "title": title, "track": title, "name": title, "channel": channel, "artists": artists or [channel], "duration": duration}


def setup(monkeypatch, tmp_path, cands, sound):
    """cands: candidatos na ordem da busca; sound: id -> resposta do AcoustID"""
    monkeypatch.setattr(official, "candidates", lambda meta: cands)
    monkeypatch.setattr(official, "_ytdlp", lambda *a: [])

    def download(vid, path):
        path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(b"x"); return path

    check = lambda path, title, artist, duration: (sound[path.stem], "")
    return lambda: official.choose(META, tmp_path, check=check, download=download)


def test_o_som_aceita_artista_com_outro_nome(monkeypatch, tmp_path):
    # o canal tem outro nome (ex.: nome em coreano), mas o som confirma
    run = setup(monkeypatch, tmp_path, [cand("a1", "에스파")], {"a1": "confirmada"})
    assert run()[0]["id"] == "a1"


def test_o_som_aceita_duracao_4s_diferente(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("a1", "aespa", duration=183)], {"a1": "confirmada"})
    chosen, _ = run()
    assert chosen["id"] == "a1" and chosen["identidade"] == "som"


def test_cover_que_vem_primeiro_e_recusado(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("c1", "aespa"), cand("a1", "aespa")], {"c1": "outra gravação", "a1": "confirmada"})
    assert run()[0]["id"] == "a1"


def test_sem_dados_usa_a_regra_dos_nomes(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("c1", "Kpop Cover Band"), cand("a1", "aespa")], {"c1": "sem dados", "a1": "sem dados"})
    chosen, _ = run()
    assert chosen["id"] == "a1" and chosen["identidade"] == "nomes"


def test_sem_dados_e_nomes_errados_recusa(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("c1", "Kpop Cover Band"), cand("a1", "aespa", duration=184)], {"c1": "sem dados", "a1": "sem dados"})
    assert run()[0] is None


def test_regra_dos_nomes_recusa_cover_com_mesmo_nome_e_duracao():
    assert not official.name_rule(META, cand("c1", "Kpop Cover Band"))
    assert official.name_rule(META, cand("a1", "aespa"))
