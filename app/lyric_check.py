"""A letra é desta gravação? (1.40) A letra candidata é alinhada no áudio junto com letras de
outras músicas nos mesmos tempos; ela só vale se vencer todas.

Não há limite tirado de amostra: com 99 alternativas, uma letra errada fica em 1º por acaso 1 vez
em 100 (número estatístico, escolhido pelo risco aceito). Medido no protótipo: letra certa em 1º
com folga (Supernova 0,19 × no máximo 0,03; drivers license 0,48 × 0,09); letra de outra música
do mesmo artista em 3º a 17º.
"""
import hashlib
import random
import re
import sqlite3
import unicodedata
from collections import Counter

import numpy as np

from . import config
from .identity import nfc

ALTERNATIVES = 99


def _plain(s: str) -> str:
    return re.sub(r"\W", "", s.lower())


def script(lines: list[str]) -> str:
    """a escrita dominante ("LATIN", "HANGUL", "CYRILLIC", "CJK"…): o alinhador só lê letras latinas
    (e Hangul romanizado); uma alternativa em outra escrita vira quase nada e ganharia de graça"""
    c = Counter(unicodedata.name(ch, "?").split()[0] for t in lines for ch in t if ch.isalpha())
    return c.most_common(1)[0][0] if c else ""


def alternatives(texts: list[str], n: int = ALTERNATIVES, db_path=None) -> list[list[str]]:
    """letras de n outras músicas da LRCLIB, na mesma escrita dominante, sorteadas de forma
    repetível a partir da própria letra; nenhuma frase igual a uma da candidata"""
    db = sqlite3.connect(f"file:{db_path or config.LRCLIB_DB}?mode=ro", uri=True)
    top = db.execute("select max(id) from lyrics").fetchone()[0]
    rng = random.Random(int(hashlib.sha1(" ".join(texts).encode("utf-8")).hexdigest()[:8], 16))
    mine = script(texts)
    own, out = {_plain(t) for t in texts}, []
    for _ in range(n * 200):
        if len(out) == n:
            break
        row = db.execute("select synced_lyrics from lyrics where id >= ? and has_synced_lyrics limit 1", (rng.randrange(top + 1),)).fetchone()
        if not row or not row[0]:
            continue
        lines = [nfc(re.sub(r"^(\[[^\]]*\])+", "", x)).strip() for x in row[0].splitlines()]
        lines = [x for x in lines if x and _plain(x) and _plain(x) not in own]
        if len(lines) >= 15 and script(lines) == mine:
            out.append(lines)
    return out


def fit(texts: list[str], other: list[str]) -> list[str]:
    """a letra de outra música encaixada na candidata: para cada frase, a de tamanho mais parecido
    (frases longas demais não cabem na janela e ficariam sem nota, o que favoreceria a candidata)"""
    return [min(other, key=lambda x: abs(len(x) - len(t))) for t in texts]


def rank(score, texts: list[str], others: list[list[str]]) -> dict:
    """posição da candidata entre as alternativas (empate conta contra ela)"""
    mine = score(texts)
    theirs = [score(fit(texts, o)) for o in others]
    pos = 1 + sum(t >= mine for t in theirs)
    return {"posicao": pos, "de": len(others) + 1, "nota": round(mine, 3),
            "alternativa_max": round(max(theirs), 3) if theirs else None,
            "alternativa_mediana": round(float(np.median(theirs)), 3) if theirs else None}


def aligner_score(al, lines: list[dict]):
    """a nota do alinhador de uma letra nos tempos de `lines`: mediana, por frase, da concordância das letras"""
    def score(texts: list[str]) -> float:
        confs = []
        for l, txt in zip(lines, texts):
            al.words(txt, l["start"], l.get("sungEnd", l["end"]))
            c = [x for x in al.last_conf if x is not None]
            if c:
                confs.append(float(np.mean(c)))
        return float(np.median(confs)) if confs else 0.0
    return score


def check(al, lines: list[dict]) -> dict:
    texts = [l["text"] for l in lines]
    return rank(aligner_score(al, lines), texts, alternatives(texts))
