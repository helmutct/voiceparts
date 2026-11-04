"""1.47: toda rodada fica no histórico, inclusive erro inesperado e música não encontrada."""
import json

from app import config, history, official, pipeline


def rows():
    with history.connect() as db:
        return db.execute("select * from execucoes order by id").fetchall()


def test_erro_inesperado_nao_derruba_e_fica_registrado(monkeypatch):
    def boom(q):
        raise ValueError("defeito de teste")
    monkeypatch.setattr(official, "itunes", boom)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["situacao"] == "erro" and rep["erro"]["tipo"] == "ValueError" and "defeito de teste" in rep["erro"]["detalhe"]
    r = rows()[0]
    assert r["situacao"] == "erro" and r["erro"] == "ValueError" and "defeito de teste" in json.loads(r["relatorio"])["erro"]["detalhe"]


def test_musica_nao_encontrada_deixa_relatorio_e_historico(monkeypatch):
    monkeypatch.setattr(official, "itunes", lambda q: None)
    rep = pipeline.run("música que não existe", video=False)
    assert rep["situacao"] == "não dá" and rows()[0]["pedido"] == "música que não existe"
    assert list(config.SONGS.glob("_sem_musica/*/relatorio.json"))


def test_repetir_gera_outra_linha(monkeypatch):
    monkeypatch.setattr(official, "itunes", lambda q: None)
    pipeline.run("x y", video=False); pipeline.run("x y", video=False)
    assert len(rows()) == 2


def test_importar_relatorios_nao_duplica():
    folder = config.SONGS / "aespa-supernova"; folder.mkdir(parents=True)
    (folder / "relatorio.json").write_text(json.dumps({"pedido": "a", "slug": "aespa-supernova", "situacao": "pronta"}), encoding="utf-8")
    assert history.import_reports() == 1 and history.import_reports() == 0
    assert rows()[0]["situacao"] == "pronta"


def test_historico_quebrado_nao_derruba_a_musica(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "HISTORY", tmp_path)  # uma pasta no lugar do banco
    monkeypatch.setattr(official, "itunes", lambda q: None)
    assert pipeline.run("x y", video=False)["situacao"] == "não dá"
