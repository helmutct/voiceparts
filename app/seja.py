"""O áudio do "Seja um membro" (3.13): o instrumental com a voz original, sem a voz nas partes só daquele membro (frase
ou palavra em que ele canta sozinho; com mais alguém, a voz fica), para ela cantar no lugar dele. O corte usa o fade da
0.23: 20 ms, fora da parte dele (a voz dele some inteira, sem estalo; quem canta logo antes ou depois perde só o fade).
Normalizado como os outros áudios (1.8).

Cada áudio feito é conferido com as três medidas da 0.23:
- estalo: o quanto o pico de agudos (acima de 6 kHz, em quadros de 0,5 ms) no corte sobressai da vizinhança (±20 ms),
  menos de +6 dB acima do mesmo número na original, no mesmo ponto (corte seco ou de 1 ms: +10 a +14 dB; 20 ms: ~+3,5);
- a voz dele some: separando a voz de novo, o que sobra nas partes dele, acima do que o separador "acha" de voz no
  próprio instrumental (o vazamento dele, guardado por música), fica abaixo de −60 dB;
- as outras vozes perdem só o fade: fora das partes dele, o som muda (mais de 3 dB) só por perto dos cortes.

uso: uv run python -m app.seja <pasta da música> <membro> [--fade 0.02] [--video]   (--video: o vídeo do modo, 3.14)
"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np

from . import config, media_check

FADE_S = 0.02
JUNTA_S = 0.3          # palavras dele separadas por menos que isso viram uma parte só
ESTALO_MAX_DB = 6.0
FANTASMA_MAX_DB = -60.0
OUTRAS_DESVIO_DB = 3.0
SR = 44100


def partes(song: dict, membro: str) -> list[tuple[float, float]]:
    """os trechos (no tempo do áudio) em que só esse membro canta: as palavras dele sozinho, juntas quando seguidas"""
    off = song.get("lyrics_offset", 0) or 0
    out = []
    for l in song["lines"]:
        ws = l["text"].split()
        quem = [l.get("wordSingers", [None] * len(ws))[k] or l.get("singers") or [] for k in range(len(ws))]
        so = [q == [membro] for q in quem]
        if not any(so):
            continue
        tempos = l.get("words") or [None] * len(ws)
        if all(so) and not any(tempos):   # a frase inteira dele, sem tempo por palavra: a frase
            out.append((l["start"], l.get("sungEnd") or l["end"]))
            continue
        out += [(w[0], w[-1]) for w, s in zip(tempos, so) if s and w]
    out.sort()
    juntas = []
    for a, b in out:
        if juntas and a - juntas[-1][1] < JUNTA_S:
            juntas[-1] = (juntas[-1][0], max(juntas[-1][1], b))
        else:
            juntas.append((a, b))
    return [(a + off, b + off) for a, b in juntas]


def ganho(n: int, sr: int, parts, fade: float) -> np.ndarray:
    """o volume da voz em cada amostra: 0 nas partes dele, subindo de volta em `fade` por fora delas"""
    t = np.arange(n) / sr
    g = np.ones(n, dtype=np.float32)
    for a, b in parts:
        lo, hi = max(0, int((a - fade) * sr)), min(n, int((b + fade) * sr) + 1)
        seg = t[lo:hi]
        d = np.maximum(a - seg, seg - b) if fade > 0 else np.where((seg >= a) & (seg <= b), -1.0, 1.0)
        g[lo:hi] = np.minimum(g[lo:hi], np.clip(d / fade if fade > 0 else d, 0, 1))
    return g


def make(folder: Path, song: dict, membro: str, out: Path, fade: float = FADE_S) -> list[tuple[float, float]]:
    """o áudio do modo, normalizado (1.8); devolve as partes cortadas"""
    import soundfile as sf

    v, sr = sf.read(folder / "vocals.flac", dtype="float32", always_2d=True)
    i, sr_i = sf.read(folder / "instrumental.flac", dtype="float32", always_2d=True)
    assert sr == sr_i
    n = max(len(v), len(i))
    v, i = np.pad(v, ((0, n - len(v)), (0, 0))), np.pad(i, ((0, n - len(i)), (0, 0)))
    parts = partes(song, membro)
    mix = i + v * ganho(n, sr, parts, fade)[:, None]
    config.TMP.mkdir(parents=True, exist_ok=True)
    tmp = config.TMP / f"seja-{membro}-{out.stem}.wav"
    sf.write(tmp, mix, sr, subtype="FLOAT")
    try:
        media_check.normalize(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)
    return parts


def _quadros(x: np.ndarray, sr: int, ms: float = 5.0) -> np.ndarray:
    k = int(sr * ms / 1000)
    x = x[: len(x) // k * k].reshape(-1, k)
    return 10 * np.log10((x ** 2).mean(1) + 1e-12)


def _pico(x: np.ndarray, c: float) -> float:
    """o quanto o pico de agudos em volta de `c` (±2 ms) sobressai da vizinhança (±20 ms), em dB"""
    from scipy.signal import butter, sosfilt

    seg = sosfilt(butter(4, 6000, "highpass", fs=SR, output="sos"), x[max(0, int((c - 0.05) * SR)): int((c + 0.05) * SR)])
    d = _quadros(seg, SR, 0.5)
    if len(d) < 81:
        return 0.0
    mid = len(d) // 2
    return float(d[mid - 4: mid + 5].max() - np.median(d[mid - 40: mid + 41]))


def estalo(out: Path, original: Path, parts, fade: float = FADE_S) -> float:
    """o pior estalo dos cortes (dB acima da original no mesmo ponto), medido no meio de cada fade, por fora da parte"""
    a, b = media_check.pcm(out, SR), media_check.pcm(original, SR)
    cortes = [c for p in parts for c in (p[0] - fade / 2, p[1] + fade / 2)]
    return max((_pico(a, c) - _pico(b, c) for c in cortes), default=0.0)


def _voz_separada(src: Path) -> np.ndarray:
    """a voz que o separador acha num áudio (o mesmo modelo do pipeline)"""
    import subprocess

    from . import separate

    with tempfile.TemporaryDirectory(dir=config.TMP) as d:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-ar", "44100", "-ac", "2",
                        "-c:a", "pcm_s16le", str(Path(d) / "audio.wav")], check=True)
        vocals, _ = separate.separate(Path(d))
        return media_check.pcm(vocals, SR)


def _ganho(folder: Path, out: Path, parts, fade: float) -> float:
    """quanto a normalização subiu o som: o arquivo pronto contra a mistura crua (instrumental + voz com os cortes)"""
    import soundfile as sf

    v, _ = sf.read(folder / "vocals.flac", dtype="float32", always_2d=True)
    i, _ = sf.read(folder / "instrumental.flac", dtype="float32", always_2d=True)
    n = min(len(v), len(i))
    mix = i[:n].mean(1) + v[:n].mean(1) * ganho(n, SR, parts, fade)
    got = media_check.pcm(out, SR)[:n]
    return float(np.sqrt((got ** 2).mean() / ((mix[: len(got)] ** 2).mean() + 1e-20)))


def fantasma(folder: Path, out: Path, parts, fade: float) -> float:
    """separando a voz de novo, o que sobra nas partes dele acima do vazamento do separador (o que ele acha de voz no
    próprio instrumental, guardado na pasta), em dBFS; a pior parte. Sem sobra acima do vazamento: −200"""
    vaz_f = folder / "vazamento-voz.flac"
    if not vaz_f.exists():
        import soundfile as sf
        sf.write(vaz_f, _voz_separada(folder / "instrumental.flac"), SR)
    vaz, v = media_check.pcm(vaz_f, SR), _voz_separada(out)
    # a mesma escala: o modo foi normalizado (subiu por igual); o vazamento é do instrumental cru
    g = _ganho(folder, out, parts, fade)
    pior = -200.0
    for a, b in parts:
        s = slice(int((a + fade) * SR), int((b - fade) * SR))
        if s.stop - s.start < SR // 20:
            continue
        sobra = float((v[s] ** 2).mean()) - float((vaz[s] ** 2).mean()) * g ** 2
        pior = max(pior, 10 * np.log10(sobra) if sobra > 1e-20 else -200.0)
    return pior


def outras(out: Path, original: Path, parts, fade: float) -> tuple[float, float]:
    """fora das partes dele, quanto tempo (s) o som muda mais que 3 dB: longe dos cortes e perto deles. A normalização
    sobe o volume por igual (sem a voz dele, a música fica mais baixa): a diferença do meio é descontada"""
    qa, qb = _quadros(media_check.pcm(out, SR), SR), _quadros(media_check.pcm(original, SR), SR)
    n = min(len(qa), len(qb))
    # o tempo de cada quadro pelo tamanho real dele (220 amostras = 4,989 ms: contando 5 ms, a conta atrasava 0,2 s aos 88 s)
    passo = int(SR * 0.005) / SR
    t = np.arange(n) * passo
    dentro = np.zeros(n, bool); perto = np.zeros(n, bool)
    for a, b in parts:
        dentro |= (t >= a) & (t <= b)
        perto |= (t >= a - fade - 0.02) & (t <= b + fade + 0.02)
    fora = ~dentro & (qb[:n] > qb[:n].max() - 50)   # fora das partes, onde há som
    dif = qa[:n] - qb[:n]
    dif -= np.median(dif[fora & ~perto])
    muda = fora & (np.abs(dif) > OUTRAS_DESVIO_DB)
    return float((muda & ~perto).sum() * passo), float((muda & perto & ~dentro).sum() * passo)


def check(folder: Path, out: Path, original: Path, parts, fade: float = FADE_S) -> dict:
    e, f = estalo(out, original, parts, fade), fantasma(folder, out, parts, fade)
    longe, perto = outras(out, original, parts, fade)
    return {"partes": len(parts), "estalo_db": round(e, 1), "fantasma_db": round(f, 1), "outras_longe_s": round(longe, 2),
            "outras_perto_s": round(perto, 2),
            "passou": e < ESTALO_MAX_DB and f < FANTASMA_MAX_DB and longe < 0.5}


def render(folder: Path, membro: str) -> Path:
    """3.14: o vídeo do modo, com o áudio sem a voz do membro e o visual dela no lugar dele (video-seja-<membro>.mp4)"""
    import subprocess

    from . import tema

    out = folder.resolve() / f"video-seja-{membro}.mp4"   # o render roda dentro de video/
    props = json.dumps({"folder": f"musicas/{folder.name}", "audio": f"seja-{membro}", "tema": tema.current(), "seja": membro})
    subprocess.run(["npx", "remotion", "render", "src/index.ts", "KaraokeCelular", str(out), "--codec=h264", "--hardware-acceleration=if-possible",
                    "--color-space=bt709", f"--props={props}"], cwd=config.VIDEO, check=True, capture_output=True, shell=True)   # o npx é um .cmd
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    folder, membro = Path(sys.argv[1]), sys.argv[2]
    fade = float(sys.argv[sys.argv.index("--fade") + 1]) if "--fade" in sys.argv else FADE_S
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    pub = config.VIDEO / "public" / "musicas" / folder.name
    out = pub / f"seja-{membro}.m4a" if fade == FADE_S else config.TMP / f"seja-{membro}-fade{fade}.m4a"
    parts = make(folder, song, membro, out, fade)
    print(json.dumps({"saida": str(out), **check(folder, out, pub / "original.m4a", parts, fade)}, ensure_ascii=False), flush=True)
    if "--video" in sys.argv and fade == FADE_S:
        print(json.dumps({"video": str(render(folder, membro))}, ensure_ascii=False))


if __name__ == "__main__":
    main()
