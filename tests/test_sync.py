import numpy as np
import pytest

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


def _l(start, end, text, words, **k):
    return {"start": start, "end": end, "sungEnd": end, "text": text, "rom": text, "hasHangul": False, "words": words, **k}


def test_frase_curta_aparece_junto_com_a_seguinte():
    from app import sync
    lines = [_l(10.0, 14.0, "frase longa", [[10.0, 12.0], [12.0, 14.0]]), _l(14.0, 14.1, "maniac", [[14.0, 14.1]]), _l(14.1, 18.0, "depois vem", [[14.1, 16.0], [16.0, 18.0]])]
    out = sync.join_short(lines)
    assert [l["text"] for l in out] == ["frase longa", "maniac depois vem"]
    j = out[1]
    assert j["start"] == 14.0 and j["sungEnd"] == 18.0 and j["words"] == [[14.0, 14.1], [14.1, 16.0], [16.0, 18.0]]


def test_frase_com_tempo_para_ler_fica_como_esta():
    from app import sync
    lines = [_l(10.0, 12.0, "uma frase", [None, None]), _l(13.0, 15.0, "outra frase", [None, None])]
    assert sync.join_short(lines) == lines


def test_juntar_com_duvidosa_deixa_a_frase_inteira_no_plano_seguro():
    from app import sync
    lines = [_l(14.0, 14.1, "maniac", [[14.0, 14.1]]), _l(14.1, 18.0, "depois", [[14.1, 18.0]], duvidosa=True)]
    j = sync.join_short(lines)[0]
    assert j["duvidosa"] and j["words"] == [None, None] and "sungEnd" not in j


def test_frase_que_nao_cabe_vira_duas_no_tempo_medido():
    from app import sync
    l = _l(10.0, 18.0, "uma duas tres quatro", [[10.0, 12.0], [12.0, 14.0], [14.0, 16.0], [16.0, 18.0]])
    a, b = sync.split_line([l], 0)
    assert (a["text"], b["text"]) == ("uma duas", "tres quatro") and (a["rom"], b["rom"]) == ("uma duas", "tres quatro")
    assert a["sungEnd"] == 14.0 and a["end"] == 14.0 and b["start"] == 14.0 and b["sungEnd"] == 18.0
    assert a["words"] == [[10.0, 12.0], [12.0, 14.0]] and b["words"] == [[14.0, 16.0], [16.0, 18.0]]


def test_frase_duvidosa_dividida_continua_duvidosa_e_uma_palavra_nao_divide():
    from app import sync
    l = {"start": 10.0, "end": 16.0, "text": "uma duas", "rom": "uma duas", "hasHangul": False, "words": [None, None], "duvidosa": True}
    a, b = sync.split_line([l], 0)
    assert a["duvidosa"] and b["duvidosa"] and 10.0 < b["start"] < 16.0
    only = _l(10.0, 12.0, "ringdingdong", [[10.0, 12.0]])
    assert sync.split_line([only], 0) == [only]


def test_ultima_frase_duvidosa_nao_passa_do_fim_da_musica():
    from app import sync
    lines = [{"start": 170.0, "end": 174.0, "words": []}, {"start": 174.58, "end": 178.0, "words": []}]
    sync.simplify(lines, [1], [170.0, 174.58], 176.0)
    assert lines[1]["end"] == 176.0 and sync.time_problems(lines, 176.0) == []


def test_tempo_escrito_na_letra_e_pego():
    from app import sync
    lines = [{"start": 5.0, "end": 8.0, "text": "[00:13.84] jeo meolri", "words": []}]
    assert any("tempo escrito" in p for p in sync.time_problems(lines, 179))



def test_tempo_escrito_na_romanizacao_tambem_e_pego():
    # a romanização é o texto em destaque na tela
    from app import sync
    lines = [{"start": 5.0, "end": 8.0, "text": "저 멀리", "rom": "[00:13.84] jeo meolri", "words": []}]
    assert any("tempo escrito" in p for p in sync.time_problems(lines, 179))


def test_romanizacao_por_palavra_acompanha_juntar_e_dividir():
    # 1.7: uma romanização por palavra, que continua uma para uma quando as frases se juntam ou se dividem
    from app import sync
    a = _l(14.0, 14.1, "마니악", [[14.0, 14.1]], rom="maniak", romWords=["maniak"])
    b = _l(14.1, 18.0, "정상인 척", [[14.1, 16.0], [16.0, 18.0]], rom="jeongsangin cheok", romWords=["jeongsangin", "cheok"])
    j = sync.join_short([a, b])[0]
    assert j["romWords"] == ["maniak", "jeongsangin", "cheok"] and j["rom"] == "maniak jeongsangin cheok"
    l = _l(10.0, 18.0, "하나 둘 셋 넷", [[10.0, 12.0], [12.0, 14.0], [14.0, 16.0], [16.0, 18.0]], rom="hana dul set net", romWords=["hana", "dul", "set", "net"])
    x, y = sync.split_line([l], 0)
    assert x["romWords"] + y["romWords"] == ["hana", "dul", "set", "net"]
    for part in (x, y):
        assert len(part["romWords"]) == len(part["text"].split()) and part["rom"] == " ".join(part["romWords"])


def test_build_guarda_a_romanizacao_de_cada_palavra():
    from app import sync
    assert sync.rom_list("감히 건드리지 Supernova", ["gamhi", "geondeuriji", "Supernova"]) == ["gamhi", "geondeuriji", "Supernova"]
    # romanização com espaço vira uma palavra só, e uma vazia fica com a palavra original
    assert sync.rom_list("오 예", ["o h", ""]) == ["oh", "예"]


def test_frase_duvidosa_guarda_o_tempo_do_alinhamento_como_o_b():
    # 2.17: o "A" é o tempo das pessoas (o plano seguro); o "B", o do alinhamento, se for outro e couber
    lines = [{"start": 10.0, "end": 14.0, "words": [None]}, {"start": 18.0, "end": 22.0, "words": [None]}, {"start": 30.0, "end": 34.0, "words": [None]}]
    sync.simplify(lines, [1], [10.0, 18.5, 30.0], machine=[10.0, 20.1, 30.0])
    assert lines[1]["start"] == 18.5 and lines[1]["alternativas"] == [20.1]
    perto = [dict(l) for l in lines]; perto[1].pop("alternativas")
    sync.simplify(perto, [1], [10.0, 18.5, 30.0], machine=[10.0, 18.6, 30.0])
    assert "alternativas" not in perto[1]   # 0,1 s não se ouve: não vira pergunta
    fora = [dict(l) for l in lines]; fora[1].pop("alternativas")
    sync.simplify(fora, [1], [10.0, 18.5, 30.0], machine=[10.0, 31.0, 30.0])
    assert "alternativas" not in fora[1]    # depois da frase seguinte: não cabe


def _voz(*trechos, total=10.0, fundo=-60.0):
    """volume em dB por quadro de 10 ms: (de, ate, dB) por trecho"""
    db = np.full(int(total * 100), fundo)
    for a, b, v in trechos:
        db[int(a * 100):int(b * 100)] = v
    return db > -40, db


def test_vogal_esticada_estende_o_fim_do_canto():
    # a palavra acaba (marcada) em 2,0 s, a vogal continua até 4,5 s, e a próxima frase começa em 6 s
    on, db = _voz((1.0, 4.5, -10))
    assert sync.sustained_end(on, db, 2.0, 6.0) == pytest.approx(4.49, abs=0.02)


def test_canto_emendado_na_proxima_frase_nao_e_sustentacao():
    on, db = _voz((1.0, 6.0, -10))
    assert sync.sustained_end(on, db, 2.0, 6.0) == 2.0


def test_voz_nova_depois_do_fim_nao_e_sustentacao():
    # para o ad-lib ou o vocal de fundo que entra com força logo depois
    on, db = _voz((1.0, 2.5, -20), (2.5, 4.0, -5))
    assert sync.sustained_end(on, db, 2.0, 6.0) == 2.0


def test_sobra_curta_nao_muda_o_fim():
    on, db = _voz((1.0, 2.2, -10))
    assert sync.sustained_end(on, db, 2.0, 6.0) == 2.0
