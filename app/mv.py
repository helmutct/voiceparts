"""O MV de fundo (5.1): o clipe oficial, desfocado e escurecido, no lugar da capa. Só quando o MV contém a música
inteira, no mesmo tempo: o som do MV casa com o da música em pelo menos 90% das janelas de 5 s, num deslocamento
só (`mv_offset`). MV com partes a mais no meio (uma cena falada, outra música) não casa de ponta a ponta: fica a capa.

uso: uv run python -m app.mv "<grupo> <música>" <pasta da música>   (procura, baixa e mede, sem mexer no vídeo)
     uv run python -m app.mv --confere <vídeo pronto> <fundo.mp4>      (o fundo do vídeo acompanha o MV?)
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

from .identity import clean_artist, clean_title, same_title, title_in
from .official import _ytdlp

MV_WORDS = ("mv", "m/v", "music video", "official video")
NOT_MV = ("teaser", "performance", "dance practice", "making", "reaction", "behind", "lyric", "audio", "live", "special clip")
WINDOW_S = 5.0
MIN_COVER = 0.9
# o mesmo som dá ~0,98; outro trecho da mesma música, 0,3 a 0,8 (medido no Magnetic)
MIN_SIM = 0.9
SR, HOP = 11025, 512


def _is_mv(title: str, song: str) -> bool:
    t = f" {title.lower()} "
    return any(w in t for w in MV_WORDS) and not any(w in t for w in NOT_MV) and (same_title(title, song) or title_in(song, title))


def find(artist: str, title: str, duration: float) -> dict | None:
    """o MV oficial: na busca do YouTube, o primeiro com jeito de MV, o nome da música, e duração que pode conter a música"""
    q = f"{clean_artist(artist)} {clean_title(title)} MV"
    for line in _ytdlp("--flat-playlist", "--playlist-end", "6", "--print", "%(.{id,title,channel,duration})j", f"ytsearch6:{q}"):
        try:
            d = json.loads(line)
        except ValueError:
            continue
        dur = d.get("duration") or 0
        if _is_mv(d.get("title") or "", title) and duration - 10 <= dur <= duration + 240:
            return d
    return None


def download(video_id: str, folder: Path) -> Path:
    out = folder / "mv.mp4"
    if not out.exists():
        _ytdlp("-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[height<=720]", "--merge-output-format", "mp4",
               "-o", str(out), f"https://www.youtube.com/watch?v={video_id}")
    return out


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


def _sim(a: np.ndarray, b: np.ndarray) -> float:
    return float((a * b).sum(0).mean())


def match(song_audio: Path, mv_video: Path) -> dict:
    """onde a música começa dentro do MV (um deslocamento só), e quanto dela casa de ponta a ponta nele
    (janelas de 5 s, cada uma com ±0,3 s de folga)"""
    s, m = features(song_audio), features(mv_video)
    dt = HOP / SR
    if m.shape[1] < s.shape[1]:
        return {"offset_s": None, "cobertura": 0.0, "motivo": "o MV é mais curto que a música"}
    n = s.shape[1]
    off = max(range(m.shape[1] - n + 1), key=lambda o: _sim(s, m[:, o:o + n]))
    w, slack, ok, total = int(WINDOW_S / dt), int(0.3 / dt), 0, 0
    for a in range(0, n - w + 1, w):
        total += 1
        best = max((_sim(s[:, a:a + w], m[:, off + a + d: off + a + d + w]) for d in range(-slack, slack + 1)
                    if 0 <= off + a + d and off + a + d + w <= m.shape[1]), default=0.0)
        ok += best >= MIN_SIM
    cover = ok / total if total else 0.0
    return {"offset_s": round(off * dt, 2), "cobertura": round(cover, 3), "janelas": total}


# escurecido para 40% do brilho (a tarefa pede 35–45%) e desfocado forte: o MV é fundo, a letra é que se lê
BRILHO = 0.4
FUNDO = f"scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=6,colorchannelmixer=rr={BRILHO}:gg={BRILHO}:bb={BRILHO}"
VERSAO = 1


def background(mv_video: Path, offset_s: float, duration: float, out: Path):
    """o fundo: o MV a partir de onde a música começa, do tamanho da música, sem som. Desfoca em 270×480 (rápido, e
    o desfoque forte não perde nada) e o vídeo estica na tela; o MV que começa antes da música ganha o primeiro quadro"""
    pad = max(0.0, -offset_s)
    vf = (f"tpad=start_duration={pad}:start_mode=clone," if pad else "") + FUNDO
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(max(0.0, offset_s)), "-i", str(mv_video),
                    "-t", str(duration), "-an", "-vf", vf, "-r", "30", "-c:v", "libx264", "-crf", "26", "-preset", "veryfast",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)], check=True)


def prepare(folder: Path, pub: Path, artist: str, title: str, duration: float) -> dict:
    """decide o fundo da música: o MV (`fundo.mp4` em pub) quando ele contém a música inteira, senão a capa.
    A decisão fica em mv.json: a busca no YouTube é feita uma vez por música; o MV baixado só fica se for usado"""
    mark = folder / "mv.json"
    got = json.loads(mark.read_text(encoding="utf-8")) if mark.exists() else None
    if not got or got.get("versao") != VERSAO:
        d = find(artist, title, duration)
        got = {"versao": VERSAO, "id": d and d["id"], "titulo": d and d["title"]}
        if d:
            got |= match(folder / "audio.wav", download(d["id"], folder))
        got["usa"] = bool(d) and got.get("cobertura", 0) >= MIN_COVER
        mark.write_text(json.dumps(got, ensure_ascii=False), encoding="utf-8")
    out, raw = pub / "fundo.mp4", folder / "mv.mp4"
    if got["usa"]:
        if not out.exists():
            background(download(got["id"], folder), got["offset_s"], duration, out)
    else:
        out.unlink(missing_ok=True); raw.unlink(missing_ok=True)
    return got


def follows(video: Path, fundo: Path) -> tuple[float, float]:
    """(semelhança no mesmo instante, semelhança 3 s fora): a faixa de cima do vídeo pronto (acima do título, sem letra),
    2 quadros por segundo, contra o fundo.mp4. O fundo acompanha quando a primeira é alta e a segunda não"""
    def frames(path):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-vf", "fps=2,scale=27:48,format=gray", "-f", "rawvideo", "-"],
                             capture_output=True, check=True).stdout
        return np.frombuffer(raw, np.uint8).reshape(-1, 48, 27).astype(np.float32)[:, :4]
    v, f = frames(video), frames(fundo)
    n = min(len(v), len(f))
    def corr(a, b):
        a, b = a - a.mean(), b - b.mean()
        d = float(np.linalg.norm(a) * np.linalg.norm(b))
        return float((a * b).sum()) / d if d else 0.0
    same = [corr(v[i], f[i]) for i in range(6, n - 6, 4)]
    off = [corr(v[i], f[i + 6]) for i in range(6, n - 6, 4)]
    return float(np.median(same)), float(np.median(off))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1] == "--confere":   # uv run python -m app.mv --confere <vídeo pronto> <fundo.mp4>
        same, off = follows(Path(sys.argv[2]), Path(sys.argv[3]))
        print(f"mesmo instante {same:.2f}, 3 s fora {off:.2f}:", "acompanha" if same > 0.8 and same - off > 0.3 else "NÃO acompanha")
        return
    q, folder = sys.argv[1], Path(sys.argv[2])
    rel = json.loads((folder / "relatorio.json").read_text(encoding="utf-8"))["musica"]
    d = find(rel["artist"], rel["title"], rel["duration"])
    print("MV:", d)
    if not d:
        return
    path = download(d["id"], folder)
    r = match(folder / "audio.wav", path)
    print("casamento:", r, "→", "usa o MV" if r["cobertura"] >= MIN_COVER else "fica a capa")


if __name__ == "__main__":
    main()
