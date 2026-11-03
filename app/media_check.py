"""O áudio que vai no vídeo é mesmo o que foi medido (1.34)? Os tempos da letra valem para um
áudio; se o arquivo do vídeo for outro (envio diferente, versão trocada, instrumental no lugar
do original), a letra fica fora de tempo sem nenhuma outra verificação perceber.

Compara a variação do volume dos dois arquivos, 100 vezes por segundo (a forma geral engana: toda
música começa e termina em silêncio). Sem limite tirado de amostra (1.42): o arquivo tem que bater
com o áudio certo melhor do que com ele mesmo deslocado 99 vezes (1 chance em 100 de ser acaso) e
melhor do que com a outra faixa da mesma música. Medido: mesmo áudio 0,998–1,000; outra música, ~0.
"""
import subprocess

import numpy as np

HOP_S = 0.01
SHIFTS = 99
MAX_LAG_S = 0.02


def envelope(path, sr: int = 8000) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.int16).astype(np.float32)
    hop = int(sr * HOP_S); n = len(x) // hop
    return np.diff(np.log1p(np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(1))))


def match(a: np.ndarray, b: np.ndarray, max_lag_s: float = 2.0) -> tuple[float, float]:
    """(melhor correlação, atraso de b em relação a a, em segundos)"""
    best = (-1.0, 0)
    for lag in range(-int(max_lag_s / HOP_S), int(max_lag_s / HOP_S) + 1):
        x, y = (a[lag:], b) if lag >= 0 else (a, b[-lag:])
        n = min(len(x), len(y))
        if n < 100:
            continue
        c = float(np.corrcoef(x[:n], y[:n])[0, 1])
        if c > best[0]:
            best = (c, lag)
    # lag > 0 alinha a[lag] com b[0]: b começa adiantado
    return best[0], -best[1] * HOP_S


def beats_shifted(a: np.ndarray, b: np.ndarray) -> bool:
    """a correlação no mesmo instante vence a de `b` deslocado para pontos sorteados (sempre os mesmos)"""
    n = min(len(a), len(b))
    if n <= 400:
        return False
    a, b = a[:n], b[:n]
    c = np.corrcoef(a, b)[0, 1]
    return all(np.corrcoef(a, np.roll(b, int(s)))[0, 1] < c for s in np.random.default_rng(1).integers(200, n - 200, SHIFTS))


def same_audio(got, right, wrong) -> tuple[bool, str]:
    """`got` é o áudio `right` (e não o `wrong`), no mesmo tempo e com a mesma duração?"""
    g, r, w = envelope(got), envelope(right), envelope(wrong)
    c, lag = match(r, g)
    cw, _ = match(w, g)
    dur = abs(len(g) - len(r)) * HOP_S
    first = beats_shifted(g, r)
    ok = first and c > cw and abs(lag) <= MAX_LAG_S and dur <= 0.2
    return ok, f"correlação {c:.2f} (com a outra faixa {cw:.2f}; {'vence' if first else 'não vence'} o áudio deslocado), atraso {lag * 1000:+.0f} ms, duração ±{dur:.2f}s"
