"""1.50: a explicação em linguagem de gente, e qual é o último erro."""
import json
import pathlib
import re

from app import ama_erro, config, history


def run(when, situacao, slug=None, pedido="p", titulo=None, artista=None, **rep):
    history.record({"pedido": pedido, "slug": slug, "situacao": situacao, "verificacoes": {}, "musica": {"title": titulo, "artist": artista}, **rep}, when)


def test_toda_verificacao_do_pipeline_tem_explicacao():
    # verificação nova sem texto reprova aqui
    src = pathlib.Path("app/pipeline.py").read_text(encoding="utf-8")
    names = set(re.findall(r'gate\("([^"]+)"', src))
    assert names and names <= set(ama_erro.CHECKS)


def test_toda_regra_de_caso_tem_explicacao():
    from app import pipeline
    assert set(pipeline.CASE_RULES) <= set(ama_erro.RULES)


def test_ultimo_erro_e_o_mais_recente_e_musica_corrigida_nao_conta():
    run("2026-11-01T10:00:00", "não dá", slug="a", pedido="A")
    run("2026-11-02T10:00:00", "não dá", slug="b", pedido="B")
    run("2026-11-03T10:00:00", "pronta", slug="b", pedido="B")
    run("2026-11-03T11:00:00", "pronta", slug="c", pedido="C")
    assert ama_erro.last_error()["slug"] == "a"


def test_erro_vem_antes_de_quase_pronta_mais_recente():
    run("2026-11-01T10:00:00", "erro", pedido="quebrou", erro={"tipo": "ValueError", "detalhe": "x"})
    run("2026-11-02T10:00:00", "quase pronta", slug="q", pedido="Q")
    assert ama_erro.last_error()["pedido"] == "quebrou"


def test_sem_erro_pega_quase_pronta_e_sem_nada_devolve_nada():
    assert ama_erro.last_error() is None
    run("2026-11-01T10:00:00", "pronta", slug="p")
    assert ama_erro.last_error() is None
    run("2026-11-02T10:00:00", "quase pronta", slug="q")
    assert ama_erro.last_error()["slug"] == "q"


def test_acha_pelo_nome_de_varios_jeitos():
    run("2026-11-01T10:00:00", "não dá", slug="beck-missing", pedido="Beck Missing", titulo="Missing", artista="Beck")
    run("2026-11-01T11:00:00", "pronta", slug="aespa-drama", pedido="aespa Drama", titulo="Drama", artista="aespa")
    for name in ("beck missing", "Missing", "beck-missing"):
        assert [r["slug"] for r in ama_erro.find(name)] == ["beck-missing"]
    assert ama_erro.find("zzz") == [] and ama_erro.find("!!") == []


def test_explica_erro_inesperado_em_linguagem_de_gente():
    run("2026-11-01T10:00:00", "erro", pedido="X y", erro={"tipo": "ValueError", "detalhe": "Traceback\nValueError: quebrou"})
    text = ama_erro.explain(ama_erro.last_error())
    assert "defeito nosso" in text and "O que ela pode fazer" in text and "O que você pode fazer" in text and "Traceback" in text


def test_explica_regra_de_caso_sem_nome_interno_no_texto_principal():
    v = {"Prova forte": {"passou": False, "detalhe": "x", "bloqueante": False}}
    run("2026-11-01T10:00:00", "quase pronta", slug="w", verificacoes=v, regras_usadas=["so_o_whisper_provou_a_letra"])
    text = ama_erro.explain(ama_erro.last_error())
    assert "o Whisper reconheceu a letra" in text.split("Detalhes técnicos")[0]
    assert "so_o_whisper" not in text.split("Detalhes técnicos")[0]


def test_relatorio_antigo_sem_campos_novos_nao_quebra():
    history.record({"pedido": "velho", "slug": "v", "situacao": "não dá", "verificacoes": {"Inexistente": {"passou": False, "detalhe": "d"}}}, "2026-01-01T00:00:00")
    assert "Inexistente" in ama_erro.explain(ama_erro.last_error())
    assert json.loads(ama_erro.last_error()["relatorio"])["pedido"] == "velho"


def _heard(slug, words):
    folder = config.SONGS / slug; folder.mkdir(parents=True)
    (folder / "whisper.json").write_text(json.dumps([[float(i), w] for i, w in enumerate(words)]), encoding="utf-8")


def test_japones_e_pelo_que_o_whisper_ouviu():
    v = {"Tempos": {"passou": False, "detalhe": "frase 0 fora do áudio", "bloqueante": True}}
    _heard("y", ["アイドル", "ですか", "무엇"])
    run("2026-11-01T10:00:00", "não dá", slug="y", verificacoes=v)
    text = ama_erro.explain(ama_erro.last_error())
    assert "japonês" in text and "outra versão" not in text.split("Detalhes técnicos")[0]


def test_musica_coreana_com_copias_em_japones_nao_vira_japones():
    # "Gee": 13 letras da versão japonesa descartadas, e a gravação é em coreano
    v = {"Sincronia": {"passou": False, "detalhe": "4/74 frases duvidosas (5.4%), x", "bloqueante": False}}
    _heard("g", ["소녀", "시대", "ジー"])
    run("2026-11-01T10:00:00", "quase pronta", slug="g", verificacoes=v, lrclib={"descartadas": {"kana": 13}})
    assert "japonês" not in ama_erro.explain(ama_erro.last_error())


def test_mostra_o_que_foi_pedido_quando_a_musica_e_outra():
    run("2026-11-01T10:00:00", "não dá", slug="bad", pedido="Bad Bunny Tití", titulo="BAD!", artista="X")
    assert "Pedido: Bad Bunny Tití" in ama_erro.explain(ama_erro.last_error())
    run("2026-11-02T10:00:00", "não dá", slug="s", pedido="aespa Spicy", titulo="Spicy", artista="aespa")
    assert "Pedido" not in ama_erro.explain(ama_erro.last_error())


def test_musica_que_parou_explica_so_o_motivo_da_parada():
    v = {"Sincronia": {"passou": False, "detalhe": "46/46 frases duvidosas (100.0%), x", "bloqueante": False},
         "Letra (provada)": {"passou": False, "detalhe": "alinhador 53º", "bloqueante": True}}
    run("2026-11-01T10:00:00", "não dá", slug="h", parou_em="Letra (provada)", verificacoes=v)
    text = ama_erro.explain(ama_erro.last_error())
    main, tech = text.split("Detalhes técnicos")
    assert "provar que esta letra" in main and "podem estar certas" not in main.lower() and "46/46" in tech
    assert "É essa a letra" not in main  # a música não saiu: não há o que confirmar


def test_quase_pronta_explica_todas_as_falhas():
    v = {"Sincronia": {"passou": False, "detalhe": "3/53 frases duvidosas (5.7%), x", "bloqueante": False},
         "Palavras": {"passou": False, "detalhe": "x", "bloqueante": False}}
    run("2026-11-01T10:00:00", "quase pronta", slug="q", verificacoes=v)
    main = ama_erro.explain(ama_erro.last_error()).split("Detalhes técnicos")[0]
    assert "3/53" in main and "palavra por palavra não ficou melhor" in main

