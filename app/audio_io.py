"""Reading the isolated vocal track.

⚠️ BOUNDARY (voiceparts): the separated vocal is an INPUT. This module only
reads and resamples it; nothing here produces it. It was lifted out of the
GPU stage that stayed in the private application, where it was the one helper
that needed no model.
"""
import librosa
import numpy as np
import soundfile as sf


def load_voice(path) -> np.ndarray:
    """a voz isolada, em 16 kHz mono"""
    w, sr = sf.read(str(path), dtype="float32")
    return librosa.resample(w.mean(axis=1) if w.ndim > 1 else w, orig_sr=sr, target_sr=16000)
