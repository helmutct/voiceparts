"""O palco do vídeo (18/11/2026): o que o computador mede para o vídeo ficar vivo.

- A capa do álbum, quadrada: a miniatura do áudio oficial (capa.jpg, 1280×720) tem a capa no meio, com faixas dos lados;
  o recorte do centro é a capa (o palco das músicas sem membros).
- A paleta: as 3 cores mais vivas da capa (a luz do palco das músicas sem membros).
- A energia: os graves da música, por quadro do vídeo (0–100): a luz do palco pulsa com eles.

uso: uv run python -m app.palco <pasta da música>   (grava capa.jpg na pasta do vídeo e paleta/energia no song.json)
"""
import colorsys
import json
import sys
from pathlib import Path

import numpy as np

from . import config

FPS = 30
GRAVES_HZ = (30, 180)


def capa_quadrada(capa: Path, out: Path, lado: int = 720) -> Path:
    from PIL import Image

    im = Image.open(capa).convert("RGB")
    w, h = im.size
    m = min(w, h)
    im = im.crop(((w - m) // 2, (h - m) // 2, (w - m) // 2 + m, (h - m) // 2 + m)).resize((lado, lado), Image.LANCZOS)
    im.save(out, quality=90)
    return out


def paleta(capa: Path, n: int = 3) -> list[str]:
    """as cores mais vivas e presentes da capa (saturadas e nem escuras nem quase brancas), da mais forte para a menos"""
    from PIL import Image

    im = Image.open(capa).convert("RGB").resize((64, 64))
    q = im.quantize(colors=12, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()[: 12 * 3]
    contagem = sorted(q.getcolors(), reverse=True)
    notas = []
    for c, k in contagem:
        r, g, b = pal[3 * k: 3 * k + 3]
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        nota = c * (s + 0.1) * (1 if 0.25 < v < 0.98 else 0.2)
        notas.append((nota, "#%02x%02x%02x" % (r, g, b)))
    notas.sort(reverse=True)
    out = []
    for _, cor in notas:
        if cor not in out:
            out.append(cor)
    return out[:n] or ["#ff5fa8"]


def energia(audio: Path, duracao: float | None = None) -> list[int]:
    """os graves (30–180 Hz) de cada quadro do vídeo, de 0 a 100: sobe rápido na batida e desce devagar"""
    import soundfile as sf

    x, sr = sf.read(audio, dtype="float32", always_2d=True)
    x = x.mean(1)
    passo = sr // FPS
    n = int(np.ceil((duracao or len(x) / sr) * FPS))
    janela = 2 * passo
    freqs = np.fft.rfftfreq(janela, 1 / sr)
    banda = (freqs >= GRAVES_HZ[0]) & (freqs <= GRAVES_HZ[1])
    hann = np.hanning(janela).astype(np.float32)
    e = np.zeros(n, dtype=np.float32)
    for f in range(n):
        s = x[f * passo: f * passo + janela]
        if len(s) < janela:
            s = np.pad(s, (0, janela - len(s)))
        e[f] = np.log10(np.sum(np.abs(np.fft.rfft(s * hann))[banda] ** 2) + 1e-9)
    lo, hi = np.percentile(e, 10), np.percentile(e, 97)
    e = np.clip((e - lo) / max(1e-6, hi - lo), 0, 1)
    # sobe na hora e desce em ~0,25 s (a luz acompanha a batida sem piscar)
    out, atual = [], 0.0
    for v in e:
        atual = v if v > atual else atual + (v - atual) * 0.13
        out.append(int(round(atual * 100)))
    return out


def preparar(folder: Path, pub: Path, song: dict) -> bool:
    """a capa quadrada na pasta do vídeo, e a paleta e a energia no song.json; devolve se o song.json mudou"""
    mudou = False
    capa = folder / "capa.jpg"
    if capa.exists() and not (pub / "capa.jpg").exists():
        capa_quadrada(capa, pub / "capa.jpg")
    if (pub / "capa.jpg").exists() and not song.get("paleta"):
        song["paleta"] = paleta(pub / "capa.jpg"); mudou = True
    inst = folder / "instrumental.flac"
    n = int(np.ceil(song.get("duration", 0) * FPS))
    if inst.exists() and len(song.get("energia") or []) != n:
        song["energia"] = energia(inst, song.get("duration")); mudou = True
    return mudou


def main():
    folder = Path(sys.argv[1])
    pub = config.VIDEO / "public" / "musicas" / folder.name
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    if preparar(folder, pub, song):
        import shutil

        from .song import save
        save(folder / "song.json", song)
        shutil.copy(folder / "song.json", pub / "song.json")
    print(json.dumps({"capa": (pub / "capa.jpg").exists(), "paleta": song.get("paleta"), "energia": len(song.get("energia") or [])}))


if __name__ == "__main__":
    main()
