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
