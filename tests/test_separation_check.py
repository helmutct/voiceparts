import numpy as np

from app import separation_check as sc

LINES = [{"start": 1.0, "end": 3.0}, {"start": 5.0, "end": 7.0}]


def voice(on_secs):
    w = np.zeros(16000 * 8, dtype=np.float32)
    for a, b in on_secs:
        w[int(a * 16000):int(b * 16000)] = 0.3 * np.sin(np.arange(int((b - a) * 16000)) / 5)
    return w


def test_voz_presente_nas_frases():
    assert sc.presence(voice([(1, 3), (5, 7)]), LINES) > 0.9


def test_faixa_de_voz_sem_voz_numa_frase_reprova():
    assert sc.presence(voice([(1, 3)]), LINES) < 0.65
