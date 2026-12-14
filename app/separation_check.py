"""⚠️ BOUNDARY (voiceparts): measures the QUALITY of a separation it did not
perform. `vazamento_no_trecho`, which called the separator, stayed behind.

Contrato da separação de voz (1.19): ela é a entrada de todos os juízes de áudio
(alinhamento, Whisper, sustentação); se falhar, todos pioram juntos.

- vazamento: o próprio instrumental passa de novo pelo separador; a voz que sair dali vazou.
- presença: nos trechos com letra, a faixa de voz tem que ter voz soando.
"""
import gc
import shutil
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from . import config


def _rms(path) -> float:
    w, _ = sf.read(str(path), dtype="float32")
    w = w.mean(axis=1) if w.ndim > 1 else w
    return float(np.sqrt(np.mean(w ** 2)) + 1e-12)


# 20/11/2026: o vazamento é medido nos JANELA_S segundos em que a voz separada está mais forte: passar a música inteira
# de novo pelo separador custava uma segunda separação inteira (37 s numa T4) para um número que não decide nada
JANELA_S = 45


def janela_da_voz(vocals: Path, segundos: int = JANELA_S) -> tuple[float, float]:
    """(início, duração) do trecho em que a voz separada tem mais energia"""
    w, sr = sf.read(str(vocals), dtype="float32")
    w = w.mean(axis=1) if w.ndim > 1 else w
    por_s = np.array([float(np.mean(w[k:k + sr] ** 2)) for k in range(0, len(w), sr)])
    if len(por_s) <= segundos:
        return 0.0, float(len(w) / sr)
    soma = np.convolve(por_s, np.ones(segundos), "valid")
    return float(int(np.argmax(soma))), float(segundos)


def recortar(src: Path, dst: Path, ini: float, dur: float) -> Path:
    import subprocess
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{ini:.3f}", "-t", f"{dur:.3f}", "-i", str(src),
                    "-c:a", "flac", str(dst)], check=True)
    return dst



def leakage_db(instrumental: Path, vocals: Path) -> float:
    """quanta voz o separador deixou no instrumental, em dB (negativo é melhor)

    ⚠️ BOUNDARY: compares the two tracks it is given. The original re-ran the
    separator on a slice to cross-check; that path left with the models.
    """
    ini, dur = janela_da_voz(vocals)
    with tempfile.TemporaryDirectory() as d:
        inst_cut = recortar(instrumental, Path(d) / "inst.flac", ini, dur)
        voc_cut = recortar(vocals, Path(d) / "voc.flac", ini, dur)
        return round(_rms(inst_cut) - _rms(voc_cut), 1)


def presence(voice16k: np.ndarray, lines: list[dict]) -> float:
    """fração do tempo das frases em que a faixa de voz tem voz soando"""
    hop = 160
    db = 20 * np.log10(np.sqrt(np.convolve(voice16k ** 2, np.ones(hop) / hop, "same")[::hop]) + 1e-9)
    on = db > np.percentile(db, 95) - 25
    tot = hit = 0
    for l in lines:
        a, b = int(l["start"] * 100), int(l.get("sungEnd", l["end"]) * 100)
        tot += max(0, b - a); hit += int(on[a:b].sum())
    return hit / tot if tot else 0.0
