"""1.34: o áudio do vídeo é o mesmo que foi medido — mesmo som, sem atraso, não trocado pelo outro."""
import wave

import numpy as np

from app import media_check

SR = 8000


def _wav(path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 20000).astype(np.int16).tobytes())
    return path


def _song(seed, n=20):
    """rajadas de ruído com volumes e durações sorteados: um "envelope" próprio de cada música"""
    rng = np.random.default_rng(seed)
    parts = [rng.normal(0, rng.uniform(0.02, 0.5), int(SR * rng.uniform(0.1, 0.6))) for _ in range(n)]
    return np.concatenate(parts)


def test_mesmo_audio_passa(tmp_path):
    a = _song(1)
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", a * 0.7), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", _song(2)))
    assert ok, d


def test_audio_atrasado_reprova(tmp_path):
    a = _song(1)
    late = np.concatenate([np.zeros(int(SR * 0.3)), a])[: len(a)]
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", late), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", _song(2)))
    assert not ok and "+300 ms" in d


def test_audio_trocado_reprova(tmp_path):
    a, b = _song(1), _song(2)
    ok, _ = media_check.same_audio(_wav(tmp_path / "g.wav", b), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", b))
    assert not ok


def test_outra_musica_que_nao_e_nenhuma_das_duas_reprova(tmp_path):
    # 1.42: no arquivo trocado do ASAP, 0,07 × 0,04 "ganhava" da outra faixa; o deslocado reprova
    a, b, c = _song(1), _song(2), _song(3)
    n = min(len(a), len(b), len(c))
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", c[:n]), _wav(tmp_path / "r.wav", a[:n]), _wav(tmp_path / "w.wav", b[:n]))
    assert not ok and "não vence" in d
