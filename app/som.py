"""O espectro que casa o mesmo som com outra mixagem (era o do MV de fundo, 5.1; hoje o do cover, 7.2): onde uma
gravação começa dentro da música."""
import subprocess

import numpy as np

SR, HOP = 11025, 512


def features(path, sr: int = SR) -> np.ndarray:
    """o espectro em 48 faixas (mel, ~46 ms por quadro), sem o volume: casa o mesmo som mesmo com outra mixagem;
    o envelope de volume (o da 1.8) é parecido demais entre um refrão e outro e casava no lugar errado"""
    import librosa
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    y = np.frombuffer(raw, np.float32)
    m = librosa.power_to_db(librosa.feature.melspectrogram(y=y, sr=sr, hop_length=HOP, n_mels=48))
    m = m - m.mean(0, keepdims=True)
    return m / (np.linalg.norm(m, axis=0, keepdims=True) + 1e-9)


def sim(a: np.ndarray, b: np.ndarray) -> float:
    """a semelhança média, quadro a quadro, de dois espectros do mesmo tamanho"""
    return float((a * b).sum(0).mean())
