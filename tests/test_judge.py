"""The model-free judge, and the crash it exists to prevent.

`sync.build()` used to call `al.lines()` with no guard, so every song died with
AttributeError once the forced aligner left with the GPU stage. These tests pin
both the fix and the honesty of it: the judge must abstain when it cannot tell,
and must not claim confidence it does not have.
"""
import numpy as np
import pytest

from app import judge, sync

SR = 16000


def voz(trechos: list[tuple[float, float]], total: float = 12.0) -> np.ndarray:
    """uma voz sintética que canta nos trechos dados e cala no resto"""
    v = np.zeros(int(SR * total), dtype="float32")
    for a, b in trechos:
        n = int((b - a) * SR)
        tom = 0.3 * np.sin(2 * np.pi * 220 * np.arange(n) / SR)
        v[int(a * SR):int(a * SR) + n] = tom.astype("float32")
    return v


def test_acha_os_trechos_cantados():
    j = judge.EnergyJudge(voz([(1.0, 3.0), (4.0, 6.0)]))
    assert len(j.runs) == 2
    (a1, b1), (a2, b2) = j.runs
    assert a1 == pytest.approx(1.0, abs=0.05) and b1 == pytest.approx(3.0, abs=0.05)
    assert a2 == pytest.approx(4.0, abs=0.05) and b2 == pytest.approx(6.0, abs=0.05)


def test_uma_pausa_curta_nao_parte_a_frase():
    # 0,2 s de silêncio é uma consoante, não o fim de uma frase (GAP_S = 0,45)
    j = judge.EnergyJudge(voz([(1.0, 2.0), (2.2, 3.2)]))
    assert len(j.runs) == 1


def test_um_estalo_nao_e_frase():
    # abaixo de MIN_RUN_S: respiração ou clique
    j = judge.EnergyJudge(voz([(1.0, 1.1), (3.0, 5.0)]))
    assert len(j.runs) == 1


def test_abstem_se_os_trechos_nao_batem_com_as_frases():
    """⚠️ o ponto do juiz: dizer "não sei" em vez de chutar

    Dois trechos cantados e três frases significam que a segmentação discorda da
    letra. (None, None) é lido como "sem prova" por `sync.build`, que é a
    verdade; um palpite aqui seria pior que a abstenção.
    """
    j = judge.EnergyJudge(voz([(1.0, 3.0), (4.0, 6.0)]))
    assert j.lines(["uma", "duas", "tres"]) == [(None, None)] * 3


def test_responde_quando_bate_um_para_um():
    j = judge.EnergyJudge(voz([(1.0, 3.0), (4.0, 6.0)]))
    got = j.lines(["uma", "duas"])
    assert all(a is not None for a, _ in got)
    assert got[0][0] == pytest.approx(1.0, abs=0.05)


def test_as_palavras_nao_se_dizem_confiantes():
    """o alinhador tinha posteriores de verdade; este interpola, e admite isso"""
    j = judge.EnergyJudge(voz([(1.0, 3.0)]))
    got = j.words("uma frase de teste", 1.0, 3.0)
    assert len(got) == 4
    assert all(c == judge.WORD_CONFIDENCE for c in j.last_conf)
    assert judge.WORD_CONFIDENCE < 0.5, "tem de ser baixa o bastante para ser descontada"


def test_as_palavras_avancam_e_cabem_na_janela():
    j = judge.EnergyJudge(voz([(1.0, 3.0)]))
    got = j.words("uma frase de teste", 1.0, 3.0)
    for (t0, t1) in got:
        assert 1.0 <= t0 <= 3.0 and 1.0 <= t1 <= 3.0
    assert [t0 for t0, _ in got] == sorted(t0 for t0, _ in got)


def test_frase_vazia_nao_quebra():
    j = judge.EnergyJudge(voz([(1.0, 3.0)]))
    assert j.words("", 1.0, 3.0) == []
    assert j.words("x", 3.0, 1.0) == [None]


def test_silencio_nao_inventa_trecho():
    j = judge.EnergyJudge(np.zeros(SR * 5, dtype="float32"))
    assert j.runs == []
    assert j.lines(["uma"]) == [(None, None)]


def test_build_roda_de_ponta_a_ponta_sem_modelo():
    """⚠️ a regressão que motivou este arquivo

    Antes do EnergyJudge isto levantava
    AttributeError: 'NoneType' object has no attribute 'lines'
    e nenhuma música passava da etapa de sincronia.
    """
    v = voz([(1.0, 3.0), (4.0, 6.0), (7.5, 9.5)])
    cons = {"ref": [(1.0, "hello world"), (4.0, "second line here"), (7.5, "third one now")],
            "cons": [1.0, 4.0, 7.5], "count": [2, 2, 2], "spread": [0.0, 0.0, 0.0]}
    rom = [["hello", "world"], ["second", "line", "here"], ["third", "one", "now"]]
    lines, metrics = sync.build(cons, v, 12.0, rom, [], judge.EnergyJudge(v))
    assert len(lines) == 3
    assert all("start" in l for l in lines)
    assert "juiz_le_025s" in metrics
