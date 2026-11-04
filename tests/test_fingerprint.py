from app import fingerprint


def fake(recs):
    return lambda path: recs


def test_confirmada(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.99, "title": "Supernova", "artists": ["aespa"], "duration": 179}]))
    assert fingerprint.check("x", "Supernova", "aespa")[0] == "confirmada"


def test_outra_gravacao_reprova(monkeypatch):
    # o som é de outra música: tem que reprovar, mesmo com nome e artista certos no pedido
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.99, "title": "Supernova", "artists": ["aespa"], "duration": 179}]))
    assert fingerprint.check("x", "MANIAC", "Stray Kids")[0] == "outra gravação"


def test_cover_com_mesmo_nome_reprova(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.95, "title": "Supernova", "artists": ["Kpop Cover Band"], "duration": 179}]))
    assert fingerprint.check("x", "Supernova", "aespa")[0] == "outra gravação"


def test_sem_dados_nao_decide(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([]))
    assert fingerprint.check("x", "Supernova", "aespa")[0] == "sem dados"


def test_titulo_em_outra_lingua_com_mesmo_artista_e_duracao(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.97, "title": "아주 NICE", "artists": ["SEVENTEEN"], "duration": 192}]))
    assert fingerprint.check("x", "VERY NICE", "SEVENTEEN", 192.09)[0] == "confirmada"


def test_outra_musica_do_mesmo_artista_com_outra_duracao_reprova(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.97, "title": "울고 싶지 않아", "artists": ["SEVENTEEN"], "duration": 215}]))
    assert fingerprint.check("x", "VERY NICE", "SEVENTEEN", 192.09)[0] == "outra gravação"


def test_titulo_diferente_de_outro_artista_reprova(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([{"score": 0.97, "title": "아주 NICE", "artists": ["Cover Kids"], "duration": 192}]))
    assert fingerprint.check("x", "VERY NICE", "SEVENTEEN", 192.09)[0] == "outra gravação"


def _rec(title, artists, dur, sources):
    return {"score": 0.99, "title": title, "artists": artists, "duration": dur, "sources": sources}


def test_rotulo_errado_com_poucos_envios_nao_decide(monkeypatch):
    # 1.42: o melhor resultado do "Perfect" traz "Penguins" e "Burning Bridges" com poucos envios
    recs = [_rec("Penguins", ["Ed Sheeran"], 248, 1), _rec("Burning Bridges", ["OneRepublic"], 257, 6), _rec("Perfect", ["Ed Sheeran"], 263.4, 5006)]
    monkeypatch.setattr(fingerprint, "lookup", fake(recs))
    assert fingerprint.check("x", "Perfect", "Ed Sheeran", 263)[0] == "confirmada"
    assert fingerprint.check("x", "Penguins", "Ed Sheeran", 263)[0] == "outra gravação"


def test_envios_da_mesma_gravacao_somam(monkeypatch):
    recs = [_rec("Kitsch", ["IVE"], 202, 30), _rec("Kitsch", ["IVE"], 195, 30), _rec("Outra", ["IVE"], 195, 40)]
    monkeypatch.setattr(fingerprint, "lookup", fake(recs))
    assert fingerprint.check("x", "Kitsch", "IVE", 195)[0] == "confirmada"


def test_versao_japonesa_vencedora_nao_confirma_como_titulo_em_outra_lingua(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", fake([_rec("DNA -Japanese ver.-", ["BTS"], 223.5, 50)]))
    assert fingerprint.check("x", "DNA", "BTS", 223)[0] == "outra gravação"


def test_so_o_melhor_resultado_conta(monkeypatch):
    # enviar a versão japonesa: a coreana aparece abaixo, com 0,85, e não pode confirmar
    body = {"status": "ok", "results": [{"score": 1.0, "recordings": [{"title": "DNA -Japanese ver.-", "artists": [{"name": "BTS"}], "duration": 223, "sources": 9}]},
                                        {"score": 0.85, "recordings": [{"title": "DNA", "artists": [{"name": "BTS"}], "duration": 223, "sources": 900}]}]}
    from app import net
    monkeypatch.setattr(fingerprint, "fingerprint", lambda p: (223, "AQAA"))
    monkeypatch.setattr(net, "get_json", lambda *a, **k: (body, {}))
    monkeypatch.setenv("ACOUSTID_API_KEY", "teste")
    assert [r["title"] for r in fingerprint.lookup("x")] == ["DNA -Japanese ver.-"]


def test_mesmo_titulo_e_artista_pelo_som_nao_depende_da_duracao(monkeypatch):
    # 1.45: "야야야" tem 233 s no iTunes e 230 s na gravação
    monkeypatch.setattr(fingerprint, "lookup", fake([_rec("야야야", ["Baby V.O.X"], 230, 3)]))
    assert fingerprint.check("x", "야야야", "Baby V.O.X", 233.1)[0] == "confirmada"
