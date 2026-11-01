from app import sync


def line(words, sung=True):
    l = {"start": 0.0, "end": 2.0, "text": " ".join("w" for _ in words), "words": words}
    if sung:
        l["sungEnd"] = 1.8
    return l


def test_musica_medida_passa():
    lines = [line([[0.0, 0.5], [0.5, 1.0]]) for _ in range(10)]
    d = sync.degradations(lines, [5] * 10)
    assert d["palavras_sem_medida_pct"] == 0 and not sync.degraded(d)


def test_musica_quase_toda_no_plano_b_reprova():
    lines = [line([None, None], sung=False) for _ in range(8)] + [line([[0.0, 0.5], [0.5, 1.0]]) for _ in range(2)]
    d = sync.degradations(lines, [5] * 10)
    assert d["palavras_sem_medida_pct"] == 80 and d["frases_sem_fim_medido_pct"] == 80
    assert sync.degraded(d)
