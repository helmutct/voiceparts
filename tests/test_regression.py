from app.regression import compare


def song(starts, words=None):
    return {"lines": [{"text": f"frase {i}", "start": s, "words": [[s, s + 0.4]] if words is None else words[i]} for i, s in enumerate(starts)]}


def rep(situacao, sinc=True):
    return {"situacao": situacao, "verificacoes": {"Sincronia": {"passou": sinc, "detalhe": "x"}}}


def test_nada_mudou():
    worse, m = compare(song([1, 5, 9]), song([1, 5, 9]), rep("pronta"), rep("pronta"))
    assert worse == [] and m["inicio_max_s"] == 0


def test_verificacao_que_passava_e_agora_falha():
    worse, _ = compare(song([1, 5, 9]), song([1, 5, 9]), rep("pronta"), rep("quase pronta", sinc=False))
    assert any("Sincronia" in w for w in worse) and any("situação" in w for w in worse)


def test_tempos_que_mudaram_demais():
    worse, _ = compare(song([1, 5, 9]), song([1.5, 5.6, 9.4]), rep("pronta"), rep("pronta"))
    assert any("tempos das frases" in w for w in worse)
