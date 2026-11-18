"""O áudio que vai no vídeo é mesmo o que foi medido (1.34)? Os tempos da letra valem para um
áudio; se o arquivo do vídeo for outro (envio diferente, versão trocada, instrumental no lugar
do original), a letra fica fora de tempo sem nenhuma outra verificação perceber.

Compara a variação do volume dos dois arquivos, 100 vezes por segundo (a forma geral engana: toda
música começa e termina em silêncio). Sem limite tirado de amostra (1.42): o arquivo tem que bater
com o áudio certo melhor do que com ele mesmo deslocado 99 vezes (1 chance em 100 de ser acaso) e
melhor do que com a outra faixa da mesma música. Medido: mesmo áudio 0,998–1,000; outra música, ~0.
"""
import json
import re
import subprocess

import numpy as np

HOP_S = 0.01
SHIFTS = 99
MAX_LAG_S = 0.02
# volume do áudio do vídeo (1.8): o nível das plataformas; o pico verdadeiro até −1 dB para não estourar
LOUDNESS_LUFS = -14.0
LOUDNESS_TOL = 1.0
PEAK_MAX_DBTP = -1.0
# a meta do pico tem folga: a compressão AAC sobe o pico (medido: até +2 dB numa passada só)
PEAK_TARGET_DBTP = -2.0
# 256 kbps: a 192, a compressão subia mais o pico, e o limitador baixava o volume de mixagens densas até −15,8 LUFS
# (EASY, EXO); a 256, as 10 versões difíceis medidas ficaram entre −14,9 e −13,8 (07/11/2026)
AUDIO_ARGS = ("-ar", "48000", "-c:a", "aac", "-b:a", "256k")
# muda sempre que a normalização mudar: os áudios já feitos com a receita antiga são refeitos
NORMALIZE_VERSION = "loudnorm 2 passadas + limitador sem atraso, o teto mais alto entre os que seguram o pico, AAC 256k"
# os tetos do limitador: o pico depois do AAC não cai sempre junto com o teto (às vezes sobe), então nada de "descer
# o que passou" nem bisseção. O primeiro teto resolve a maioria; se não segurar, todos os outros são testados, e fica a
# versão mais alta entre as que seguram o pico (degraus de 0,5 dB pulavam o ponto bom: EASY −15,2 em vez de −14,2)
CEILINGS_DB = (-2.0, *[-2.0 - 0.25 * k for k in range(1, 17)], -7.0, -8.0)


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


def loudness(path) -> tuple[float, float]:
    """volume integrado (LUFS) e pico verdadeiro (dBTP), pelo filtro ebur128 do ffmpeg"""
    err = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"],
                         capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
    summary = err[err.rfind("Summary:"):]
    i, peak = re.search(r"I:\s*(-?[\d.]+|-inf) LUFS", summary), re.search(r"Peak:\s*(-?[\d.]+|-inf) dBFS", summary)
    if not i or not peak:
        raise ValueError(f"sem medida de volume: {path}")
    return float(i.group(1)), float(peak.group(1))


def loudness_ok(i: float, peak: float) -> bool:
    return abs(i - LOUDNESS_LUFS) <= LOUDNESS_TOL and peak <= PEAK_MAX_DBTP


def _encode(src, dst, chain: str) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-af", chain, *AUDIO_ARGS, str(dst)], check=True)


def normalize(src, dst) -> None:
    """o loudnorm em duas passadas (a primeira mede, a segunda aplica o ganho medido) e um limitador no fim. Numa
    passada só, o pico passava do limite (AKMU: +1,1 dB); em duas, a compressão AAC ainda subia o pico de uma
    mixagem muito comprimida (AKMU: +0,7 dB). O pico é medido depois da compressão, teto a teto (`CEILINGS_DB`), e
    fica o primeiro que deixa meio dB de folga para o render do vídeo, que recodifica o som. O limitador compensa o próprio atraso: sem isso, o som andava 5 ms e a conferência de que o
    áudio do vídeo é o mesmo (`same_audio`) caía de 1,00 para 0,65."""
    target = f"loudnorm=I={LOUDNESS_LUFS}:TP={PEAK_TARGET_DBTP}:LRA=11"
    err = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(src), "-af", f"{target}:print_format=json", "-f", "null", "-"],
                         capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
    m = json.loads(err[err.rfind("{"):err.rfind("}") + 1])
    clamp = lambda v, lo, hi: min(hi, max(lo, float(v)))   # a faixa que o loudnorm aceita
    measured = (f"measured_I={clamp(m['input_i'], -99, 0)}:measured_TP={clamp(m['input_tp'], -99, 99)}:measured_LRA={clamp(m['input_lra'], 0, 99)}:"
                f"measured_thresh={clamp(m['input_thresh'], -99, 0)}:offset={clamp(m['target_offset'], -99, 99)}:linear=true")
    aim = PEAK_MAX_DBTP - 0.5
    chain = lambda c: f"{target}:{measured},aresample=48000,alimiter=limit={10 ** (c / 20):.4f}:level=false:latency=1"
    _encode(src, dst, chain(CEILINGS_DB[0]))
    if loudness(dst)[1] <= aim:
        return
    tried = []
    for c in CEILINGS_DB[1:]:
        _encode(src, dst, chain(c))
        i, peak = loudness(dst)
        tried.append((peak <= aim, i, c))
    ok = [t for t in tried if t[0]]
    # a mais alta entre as que seguram o pico; nenhuma segurou: a de pico mais baixo, e "Volume e formato" registra
    best = max(ok, key=lambda t: t[1])[2] if ok else CEILINGS_DB[-1]
    if best != CEILINGS_DB[-1]:
        _encode(src, dst, chain(best))


# 2.9: a voz guia é o instrumental com ~20% da voz original (−14 dB): dá para seguir a melodia, e ela continua
# cantando por cima. Medida, não ouvida: no som pronto, quanto da voz separada há para cada parte de instrumental
GUIDE_VOICE = 0.2
GUIDE_RANGE = (0.12, 0.3)
NO_VOICE_MAX = 0.05


def guide_mix(inst, vocals, dst) -> None:
    """o instrumental com `GUIDE_VOICE` da voz separada, normalizado como os outros áudios (1.8)"""
    tmp = dst.with_name(dst.stem + ".mistura.wav")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(inst), "-i", str(vocals), "-filter_complex",
                    f"[1:a]volume={GUIDE_VOICE}[v];[0:a][v]amix=inputs=2:normalize=0:duration=first", "-c:a", "pcm_f32le", str(tmp)], check=True)
    try:
        normalize(tmp, dst)
    finally:
        tmp.unlink(missing_ok=True)


def pcm(path, sr: int = 16000) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


# 5.5: o dance break: uma pausa de 8 s ou mais entre duas frases em que ninguém canta. A voz separada na pausa, em
# relação à da frase anterior, mede isso: nas pausas de verdade fica entre 0 e ~0,3; onde a letra está faltando (alguém
# canta e a letra não tem), de 0,8 a 2,5 (medido nas 100 músicas da biblioteca e do teste). Abaixo de 0,5, é dance break
DANCE_BREAK_S = 8.0
DANCE_VOICE_MAX = 0.5


def dance_breaks(lines: list[dict], vocals, sr: int = 8000) -> list[int]:
    """as frases depois das quais vem um dance break (o índice da frase anterior à pausa)"""
    gaps = [i for i in range(len(lines) - 1) if lines[i + 1]["start"] - lines[i].get("sungEnd", lines[i]["end"]) >= DANCE_BREAK_S]
    if not gaps:
        return []
    v = pcm(vocals, sr)
    rms = lambda a, b: float(np.sqrt(np.mean(np.square(v[int(a * sr): int(b * sr)])))) if b > a and int(a * sr) < len(v) else 0.0
    out = []
    for i in gaps:
        end = lines[i].get("sungEnd", lines[i]["end"])
        sung, pause = rms(lines[i]["start"], end), rms(end + 1, lines[i + 1]["start"] - 1)
        if sung > 0 and pause / sung < DANCE_VOICE_MAX:
            out.append(i)
    return out


def voice_ratio(got, inst, vocals, sr: int = 16000, seconds: float = 60.0, max_lag_s: float = 0.1) -> float:
    """quanto de voz o som `got` tem para cada parte de instrumental: o melhor ajuste got ≈ a·inst + b·voz, num
    trecho do meio, depois de alinhar (a compressão e o render atrasam alguns ms). Devolve b/a: 0 sem voz,
    1 na música original, ~0,2 na voz guia"""
    g, i, v = pcm(got, sr), pcm(inst, sr), pcm(vocals, sr)
    n = min(len(g), len(i), len(v))
    a0 = max(0, n // 3); a1 = min(n, a0 + int(seconds * sr))
    seg_i = i[a0:a1]
    k = int(max_lag_s * sr)
    # o atraso pela correlação cruzada (FFT) entre o som e o instrumental
    size = 1 << int(np.ceil(np.log2(2 * (a1 - a0))))
    xc = np.fft.irfft(np.fft.rfft(g[a0:a1], size) * np.conj(np.fft.rfft(seg_i, size)), size)
    lags = np.concatenate([xc[: k + 1], xc[-k:]]); lag = int(np.argmax(lags)); lag = lag if lag <= k else lag - len(lags)
    lo, hi = max(a0, a0 + lag, 0), min(a1, a1 + lag, n)
    y = g[lo:hi]; X = np.stack([i[lo - lag:hi - lag], v[lo - lag:hi - lag]], 1)
    (a, b), *_ = np.linalg.lstsq(X, y, rcond=None)
    return float(b / a) if a > 1e-6 else float("inf")


def _top_atoms(path) -> list[str]:
    out = []
    with open(path, "rb") as f:
        while (h := f.read(8)) and len(h) == 8:
            size, kind = int.from_bytes(h[:4], "big"), h[4:].decode("latin1")
            if size == 1:
                size = int.from_bytes(f.read(8), "big"); f.seek(size - 16, 1)
            elif size == 0:
                out.append(kind); break
            else:
                f.seek(size - 8, 1)
            out.append(kind)
    return out


def mp4_ok(path) -> tuple[bool, str]:
    """o MP4 do celular (1.11): o índice (moov) antes dos dados, para começar a tocar sem baixar tudo, e a cor
    marcada como BT.709 em faixa de vídeo; sem a marca, cada celular pode interpretar as cores de um jeito"""
    atoms = _top_atoms(path)
    fast = "moov" in atoms and "mdat" in atoms and atoms.index("moov") < atoms.index("mdat")
    s = json.loads(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                   "stream=color_space,color_transfer,color_primaries,color_range", "-of", "json", str(path)],
                                  capture_output=True, text=True).stdout)["streams"][0]
    color = s.get("color_space") == "bt709" and s.get("color_range") == "tv"
    return fast and color, f"índice {'no começo' if fast else 'no fim'}; cor {s.get('color_space')}/{s.get('color_range')}"


def same_audio(got, right, wrong) -> tuple[bool, str]:
    """`got` é o áudio `right` (e não o `wrong`), no mesmo tempo e com a mesma duração?"""
    g, r, w = envelope(got), envelope(right), envelope(wrong)
    c, lag = match(r, g)
    cw, _ = match(w, g)
    dur = abs(len(g) - len(r)) * HOP_S
    first = beats_shifted(g, r)
    ok = first and c > cw and abs(lag) <= MAX_LAG_S and dur <= 0.2
    return ok, f"correlação {c:.2f} (com a outra faixa {cw:.2f}; {'vence' if first else 'não vence'} o áudio deslocado), atraso {lag * 1000:+.0f} ms, duração ±{dur:.2f}s"


# 3.8: a área atrás da letra no vídeo (18/11/2026, o palco: a frase de antes em ~700, a atual em 880 com até duas linhas,
# o Hangul e o ad-lib; x 70–910, y 680–1300 de 1080×1920)
LETRA_BOX = (70, 680, 910, 1300)
# 3.9: o retrato grande atrás da letra (RETRATO_ALFA e RETRATO_BRILHO do Karaoke.tsx; tests/test_media_check.py confere)
RETRATO_ALFA, RETRATO_BRILHO = 0.18, 0.45


def _lyric_lum(img, veil_rgb, alpha: float, retrato: bool) -> float:
    """a luminância do ponto 95% mais claro atrás da letra, numa imagem de 1080×1920 (ou proporcional)"""
    import numpy as np

    k = img.width / 1080
    px = np.asarray(img.convert("RGB").crop(tuple(round(v * k) for v in LETRA_BOX)), dtype=float) / 255
    px = alpha * np.array(veil_rgb) / 255 + (1 - alpha) * px
    if retrato:
        px = (1 - RETRATO_ALFA) * px + RETRATO_ALFA * RETRATO_BRILHO
    lin = np.where(px <= 0.03928, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
    return float(np.percentile(lin @ np.array([0.2126, 0.7152, 0.0722]), 95))


def _hex_gray(y: float) -> str:
    v = 12.92 * y if y <= 0.0031308 else 1.055 * y ** (1 / 2.4) - 0.055
    return "#" + f"{round(v * 255):02x}" * 3


def lyric_background_mv(fundo_mp4, veil_rgb, alpha: float, retrato: bool = False) -> str:
    """o mesmo, com o MV de fundo: um quadro a cada 3 s, e o quadro 95% mais claro (um clarão de um quadro não decide)"""
    import tempfile
    from pathlib import Path

    import numpy as np
    from PIL import Image

    from . import config
    with tempfile.TemporaryDirectory(dir=config.TMP) as d:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(fundo_mp4), "-vf", "fps=1/3,scale=540:960", f"{d}/q%04d.png"], check=True)
        lums = [_lyric_lum(Image.open(f), veil_rgb, alpha, retrato) for f in sorted(Path(d).glob("*.png"))]
    return _hex_gray(float(np.percentile(lums, 95)))


def lyric_background(fundo_jpg, veil_rgb, alpha: float, retrato: bool = False) -> str:
    """o fundo atrás da letra, como fica no vídeo (a capa desfocada com o véu do tema por cima): o ponto 95% mais claro,
    em #rrggbb, para as cores dos membros serem clareadas contra ele (3.5, 3.8). Com o retrato grande (3.9), o pior
    caso: um retrato branco por cima, com a opacidade e o brilho dele"""
    from PIL import Image

    return _hex_gray(_lyric_lum(Image.open(fundo_jpg), veil_rgb, alpha, retrato))
