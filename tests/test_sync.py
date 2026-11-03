from app import sync


def line(words, sung=True):
    l = {"start": 0.0, "end": 2.0, "text": " ".join("w" for _ in words), "words": words}
    if sung:
        l["sungEnd"] = 1.8
    return l


def test_musica_medida_passa():
    lines = [line([[0.0, 0.5], [0.5, 1.0]]) for _ in range(10)]
    d = sync.degradations(lines, [5] * 10)
    assert d["palavras_sem_medida_pct"] == 0


def test_plano_b_e_contado():
    lines = [line([None, None], sung=False) for _ in range(8)] + [line([[0.0, 0.5], [0.5, 1.0]]) for _ in range(2)]
    d = sync.degradations(lines, [5] * 10)
    assert d["palavras_sem_medida_pct"] == 80 and d["frases_sem_fim_medido_pct"] == 80


def test_voto_desconta_o_desvio_geral_da_musica():
    from app import sync
    assert sync.agrees(10.3, 10.0, 0.2)  # a 0,1 s depois de descontar o desvio de 0,2 s
    assert not sync.agrees(11.0, 10.0, 0.2)  # a frase está 0,8 s fora
    assert not sync.agrees(None, 10.0, 0.2)  # o alinhamento não achou a frase
    assert sync.agrees(3.6, 10.0, -6.4)  # as pessoas sincronizaram um envio com 6,4 s de introdução


def test_duas_pessoas_concordando_sao_duas_provas():
    from app import sync
    assert sync.humans_agree(2, 0.1)
    assert not sync.humans_agree(1, 0.0)  # uma pessoa só
    assert not sync.humans_agree(8, 1.2)  # discordam entre si
    assert not sync.humans_agree(2, None)


def test_frase_duvidosa_vai_para_o_plano_seguro():
    from app import sync
    lines = [{"start": 10.0, "end": 14.0, "sungEnd": 13.0, "words": [[10.0, 13.0]]},
             {"start": 20.0, "end": 26.0, "sungEnd": 24.0, "words": [[20.0, 22.0], [22.0, 24.0, 25.0]]},
             {"start": 30.0, "end": 34.0, "words": [[30.0, 33.0]]}]
    sync.simplify(lines, [1], [10.0, 18.5, 30.0])
    l = lines[1]
    assert l["duvidosa"] and l["start"] == 18.5 and l["end"] == 24.5 and "sungEnd" not in l and l["words"] == [None, None]
    assert lines[0]["end"] == 16.0 and "duvidosa" not in lines[0] and lines[2]["words"] == [[30.0, 33.0]]


def test_tempo_das_pessoas_fora_de_ordem_nao_e_usado():
    from app import sync
    lines = [{"start": 10.0, "end": 14.0, "words": []}, {"start": 20.0, "end": 26.0, "words": []}, {"start": 30.0, "end": 34.0, "words": []}]
    sync.simplify(lines, [1], [10.0, 35.0, 30.0])
    assert lines[1]["start"] == 20.0
