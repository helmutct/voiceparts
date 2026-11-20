"""Juiz independente: onde o Whisper ouviu cada palavra (0.20). Nunca escreve a letra."""
import gc
import re

import numpy as np
import torch
from rapidfuzz import fuzz

from . import config
from .identity import HANGUL, key


def heard_words(voice: np.ndarray, language: str = "korean") -> list[tuple[float, str]]:
    from . import placa
    if placa.remoto():   # 20/11/2026, na nuvem: em outra função, com placa (ou sem)
        return [tuple(x) for x in placa.executar("ouvir", voice, language)]
    return ouvir_local(voice, language)


def ouvir_local(voice: np.ndarray, language: str = "korean") -> list[tuple[float, str]]:
    from transformers import pipeline

    from .placa import dispositivo
    dev, dtype = dispositivo()
    asr = pipeline("automatic-speech-recognition", model=config.WHISPER_MODEL, dtype=dtype, device="cuda:0" if dev == "cuda" else "cpu")
    # o tempo por palavra liga as atenções de todas as camadas, inclusive as do codificador
    # (32 × 20 × 1500 × 1500), que ele não usa: a RAM ia a 7 GB e o sistema matava o processo.
    # Sem elas, o resultado é idêntico e o pico cai para ~5 GB.
    enc = asr.model.model.encoder; enc_forward = enc.forward

    def encoder_without_attentions(*args, **kwargs):
        kwargs["output_attentions"] = False
        return enc_forward(*args, **kwargs)
    enc.forward = encoder_without_attentions
    # sem repetição do Whisper: estourava a memória da placa (0.20)
    from .placa import lote
    out = asr({"raw": voice, "sampling_rate": 16000}, chunk_length_s=30, batch_size=lote(), return_timestamps="word",
              generate_kwargs={"language": language, "temperature": 0.0, "num_beams": 1})
    del asr; gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return [(c["timestamp"][0], key(c["text"])) for c in out["chunks"] if c["timestamp"][0] is not None]


def marked(word: str) -> bool:
    """palavra marcante o bastante para o Whisper conferir"""
    k = key(word)
    return bool((HANGUL.search(k) and len(k) >= 2) or len(k) >= 4)


def find(heard, word: str, near: float, lo: float, hi: float, used: set) -> float | None:
    """o tempo em que o Whisper ouviu `word` entre lo e hi, o mais perto de `near`"""
    k = key(word)
    c = [(abs(ts - near), j, ts) for j, (ts, x) in enumerate(heard) if j not in used and lo <= ts <= hi and fuzz.ratio(x, k) >= 75]
    if not c:
        return None
    _, j, ts = min(c); used.add(j)
    return ts
