from app import lrclib


def entry(lid, starts, text="a b c"):
    return (lid, [(t, f"{text} {i}") for i, t in enumerate(starts)])


def test_copias_contam_uma_vez():
    base = [1.0, 5.0, 9.0, 13.0]
    ents = [entry(i, base) for i in range(10)] + [entry(100, [1.3, 5.3, 9.3, 13.3]), entry(101, [1.2, 5.2, 9.2, 13.2])]
    assert len(lrclib.independent(ents)) == 3


def test_consenso_nao_e_dominado_por_copias():
    # 10 cópias de uma sincronização atrasada 0,4 s e 2 versões independentes no tempo certo:
    # contando cópias, a mediana seria a da cópia; contando versões, fica entre as três
    ents = [entry(i, [1.4, 5.4, 9.4, 13.4]) for i in range(10)] + [entry(100, [1.0, 5.0, 9.0, 13.0]), entry(101, [1.05, 5.05, 9.05, 13.05])]
    c = lrclib.consensus(ents)
    assert c["copies"] == 9 and c["count"][0] == 3
    assert abs(c["cons"][0] - 1.05) < 1e-6
