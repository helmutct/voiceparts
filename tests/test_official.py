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


def test_nome_de_clipe_ou_versao_so_vai_para_o_fim_da_fila(monkeypatch):
    # 1.42: a lista de palavras não cobre toda língua; ela ordena os candidatos, e quem decide é o som
    import json
    infos = {"a": "Supernova (Official MV)", "b": "Supernova"}
    def ytdlp(*args):
        if "--flat-playlist" in args:
            return ["a", "b"]
        vid = args[-1][-1]
        return [json.dumps({"id": vid, "title": infos[vid], "channel": "aespa", "duration": 179})]
    monkeypatch.setattr(official, "_ytdlp", ytdlp)
    assert [c["id"] for c in official.candidates({"title": "Supernova", "artist": "aespa", "duration": 179})] == ["b", "a"]


def test_regra_dos_nomes_nao_aceita_nome_de_versao():
    meta = {"title": "Supernova", "artist": "aespa", "duration": 179}
    assert official.name_rule(meta, {"name": "Supernova", "channel": "aespa", "duration": 179})
    assert not official.name_rule(meta, {"name": "Supernova (Live)", "channel": "aespa", "duration": 179})


def test_ultima_chance_para_o_candidato_de_nome_certo_que_o_som_recusou(monkeypatch, tmp_path):
    # 1.55: RAIN: um rótulo errado, com 2 envios, recusava até o canal oficial
    run = setup(monkeypatch, tmp_path, [cand("x", "Kpop Covers"), cand("y", "aespa")], {"x": "outra gravação", "y": "outra gravação"})
    chosen, _ = run()
    assert chosen["id"] == "y" and chosen["identidade"] == "nomes_contra_som"


def test_som_confirmado_vem_antes_da_ultima_chance(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("y", "aespa"), cand("z", "aespa")], {"y": "outra gravação", "z": "confirmada"})
    assert run()[0]["id"] == "z"


def test_sem_nome_certo_nao_ha_ultima_chance(monkeypatch, tmp_path):
    run = setup(monkeypatch, tmp_path, [cand("x", "Kpop Covers")], {"x": "outra gravação"})
    assert run()[0] is None
