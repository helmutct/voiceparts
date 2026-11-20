"""O cover (7.2): a gravação dela (7.1) vira um vídeo com o karaokê, o instrumental limpo e a voz dela.

O ponto difícil é o tempo: onde, na música, a gravação começa.
- Vídeo da câmera do celular, com o karaokê tocando em voz alta: o instrumental vazou na gravação. A voz é separada
  (o modelo da 1.4), e o instrumental que sobrou casa com o da música pelo espectro (o mesmo da 5.1).
- Gravação no app, com fone: nada vaza. O app anota onde o karaokê estava quando a gravação começou (`inicio_s`), mas
  o microfone de cada celular atrasa diferente; o resto se acha casando a voz dela com a voz original (quem canta
  junto entra no tempo das frases).
Em ambos, o encontro grosso (~46 ms) é refinado pelo envelope de volume (10 ms, o da 1.8).

You & Me (17/11/2026): gravada por cima do vídeo do dueto, o cover usa esse vídeo, e a voz dela some nas partes só da
YOU (com o fade de 20 ms): quem recebe ouve só a música ali, e canta.

uso: uv run python -m app.cover <pasta da música> <gravação> <tipo: microfone|camera|video> [inicio_s] [--dueto <voiceparts>_<you>]
     uv run python -m app.cover --teste <pasta da música> <pasta de saída>   (as gravações de teste da 7.2)
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

from . import config, dueto, media_check, separate, som

# a voz dela: um pouco acima do instrumental, com um eco curto (as opções da tela)
VOZ = 1.0
ECO = 0.25
FINE_S = 0.25        # o refinamento procura até este tanto em volta do encontro grosso
GUESS_S = 2.0        # com fone: até este tanto em volta do ponto que o app anotou


def _wav(src: Path, dst: Path) -> Path:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-vn", "-ac", "2", "-ar", "44100",
                    "-c:a", "pcm_s16le", str(dst)], check=True)
    return dst


def coarse(rec: np.ndarray, ref: np.ndarray, lo: int = 0, hi: int | None = None) -> int:
    """o quadro de `ref` (espectro da 5.1) onde `rec` começa, procurando entre lo e hi"""
    n = min(rec.shape[1], ref.shape[1])
    rec = rec[:, :n]
    hi = ref.shape[1] - n if hi is None else min(hi, ref.shape[1] - n)
    lo = max(0, lo)
    return max(range(lo, hi + 1), key=lambda o: som.sim(rec, ref[:, o:o + n])) if hi >= lo else lo


def offset(rec_audio: Path, ref_audio: Path, guess: float | None = None) -> tuple[float, float]:
    """(onde a gravação começa na música, em s; a correlação do refinamento). `guess` limita a procura grossa"""
    dt = som.HOP / som.SR
    a, b = som.features(rec_audio), som.features(ref_audio)
    lo, hi = (None, None) if guess is None else (int((guess - GUESS_S) / dt), int((guess + GUESS_S) / dt))
    o = coarse(a, b, lo or 0, hi) * dt
    # o refinamento: o envelope de volume da gravação contra o da música a partir do encontro grosso
    ea, eb = media_check.envelope(rec_audio), media_check.envelope(ref_audio)
    start = max(0, int((o - FINE_S) / media_check.HOP_S))
    seg = eb[start: start + len(ea) + int(2 * FINE_S / media_check.HOP_S)]
    c, lag = media_check.match(seg, ea, max_lag_s=2 * FINE_S)
    # match: lag é o atraso de `ea` em relação a `seg`; `ea` começa em `start` + o que o lag diz
    return round(start * media_check.HOP_S - lag, 3), round(c, 3)


def build(folder: Path, pub: Path, rec: Path, tipo: str, inicio_s: float | None, out: Path,
          voz: float = VOZ, eco: float = ECO, so_voz: bool = False, par: tuple[str, str] | None = None) -> dict:
    """monta o cover em `out`. `so_voz`: sem a janelinha da câmera (só o karaokê e a voz). `par`: o You & Me
    (VOICEPARTS, YOU) por cima do qual ela gravou"""
    work = out.parent / (out.stem + ".trabalho"); work.mkdir(parents=True, exist_ok=True)
    try:
        audio = _wav(rec, work / "audio.wav")
        if tipo == "microfone":
            # com fone, a gravação já é só a voz; casa com a voz original, perto de onde o app anotou
            voice = audio
            at, c = offset(voice, folder / "vocals.flac", inicio_s if inicio_s is not None else None)
        else:
            # o karaokê vazou: separa (o separador lê audio.m4a) e casa o instrumental que sobrou com o da música
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(audio), "-c:a", "aac", "-b:a", "256k",
                            str(work / "audio.m4a")], check=True)
            voice, leak = separate.separate(work)
            at, c = offset(leak, folder / "instrumental.flac")
        has_video = tipo in ("camera", "video") and not so_voz and _has_video(rec)
        karaoke, mudo = None, []
        if par:
            song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
            karaoke = folder / f"video-dueto-{par[0]}_{par[1]}.mp4"
            mudo = dueto.partes(song, dueto.lados_do_video(folder, song, *par), dueto.YOU)   # a divisão com que o vídeo foi feito
        _mix(pub, folder, voice, rec if has_video else None, at, voz, eco, out, work, karaoke, mudo)
        return {"inicio_na_musica_s": at, "correlacao": c, "janelinha": has_video, "partes_da_you": len(mudo)}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _has_video(path: Path) -> bool:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=codec_type", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True).stdout
    return "video" in out


def _mix(pub: Path, folder: Path, voice: Path, cam: Path | None, at: float, voz: float, eco: float, out: Path, work: Path,
         karaoke: Path | None = None, mudo=()):
    """o vídeo do karaokê (ou do dueto) com o som trocado: o instrumental limpo e a voz dela no ponto `at` da música;
    nos trechos `mudo` (no tempo da música), a voz dela some"""
    import soundfile as sf

    karaoke = karaoke or folder / "video-karaoke.mp4"
    # a voz no tempo da música: começa `at` s depois do início (ou, antes do início, perde o pedaço que sobra)
    place = f"adelay={int(at * 1000)}:all=1" if at >= 0 else f"atrim=start={-at},asetpts=PTS-STARTPTS"
    echo = f",aecho=1:1:70|140:{eco:.2f}|{eco * 0.5:.2f}" if eco > 0 else ""
    placed = work / "voz.wav"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(voice), "-filter_complex",
                    f"[0:a]aresample=44100,pan=stereo|c0=c0|c1=c0,highpass=f=80,volume={voz}{echo},{place}[v]", "-map", "[v]",
                    "-c:a", "pcm_f32le", str(placed)], check=True)
    if mudo:
        v, sr = sf.read(placed, dtype="float32", always_2d=True)
        sf.write(placed, v * dueto.ganho(len(v), sr, mudo)[:, None], sr, subtype="FLOAT")
    mixed = work / "mistura.wav"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(pub / "instrumental.m4a"), "-i", str(placed),
                    "-filter_complex", "[0:a]aresample=44100[i];[i][1:a]amix=inputs=2:normalize=0:duration=first[a]",
                    "-map", "[a]", "-c:a", "pcm_f32le", str(mixed)], check=True)
    sound = work / "som.m4a"
    media_check.normalize(mixed, sound)
    if cam is None:
        args = ["-i", str(karaoke), "-i", str(sound), "-map", "0:v", "-map", "1:a", "-c:v", "copy"]
    else:
        # a janelinha: o vídeo dela em cima, à direita, no mesmo tempo da voz
        shift = f"setpts=PTS-STARTPTS+{at}/TB" if at >= 0 else f"trim=start={-at},setpts=PTS-STARTPTS"
        args = ["-i", str(karaoke), "-i", str(sound), "-i", str(cam), "-filter_complex",
                f"[2:v]{shift},scale=216:384:force_original_aspect_ratio=increase,crop=216:384,format=yuv420p[c];"
                f"[0:v][c]overlay=x=W-w-24:y=24:eof_action=pass[o]", "-map", "[o]", "-map", "1:a",
                "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-color_primaries", "bt709",
                "-color_trc", "bt709", "-colorspace", "bt709"]
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args, "-c:a", "copy", "-shortest", "-movflags", "+faststart", str(out)],
                   check=True)


# "outra cantora" para as gravações de teste: a voz original um tom acima (mesmo andamento), mais baixa
OUTRA = "asetrate=44100*1.12,aresample=44100,atempo=0.892857,volume=0.8"


def test_recordings(folder: Path, out: Path) -> list[dict]:
    """duas gravações deslocadas de propósito, a partir da voz e do instrumental separados da música: com fone (só a
    voz, com ruído, 0,25 s atrasada em relação ao ponto que o app anota, 30,37 s) e do celular com o karaokê em voz
    alta (o instrumental vaza; 0,73 s de ruído antes de 55,5 s da música, com vídeo)"""
    out.mkdir(parents=True, exist_ok=True)
    ff = lambda *a: subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *a], check=True)
    t0, lat, t1, pre = 30.37, 0.25, 55.5, 0.73
    ff("-ss", str(t0), "-t", "40", "-i", str(folder / "vocals.flac"), "-f", "lavfi", "-i", "anoisesrc=a=0.01:d=40",
       "-filter_complex", f"[0:a]{OUTRA},pan=mono|c0=c0,adelay={int(lat * 1000)}[v];[1:a]aresample=44100[n];[v][n]amix=inputs=2:normalize=0:duration=first",
       "-ar", "48000", str(out / "fone.webm"))
    ff("-ss", str(t1), "-t", "35", "-i", str(folder / "vocals.flac"), "-ss", str(t1), "-t", "35", "-i", str(folder / "instrumental.flac"),
       "-f", "lavfi", "-i", "anoisesrc=a=0.02:d=36", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=30:duration=36",
       "-filter_complex", f"[0:a]{OUTRA}[v];[1:a]volume=0.5[i];[v][i]amix=inputs=2:normalize=0,adelay={int(pre * 1000)}:all=1[m];"
       "[2:a]aresample=44100,pan=stereo|c0=c0|c1=c0[n];[m][n]amix=inputs=2:normalize=0:duration=longest,aresample=48000[a]",
       "-map", "3:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(out / "celular.mp4"))
    return [{"arquivo": str(out / "fone.webm"), "tipo": "microfone", "inicio_anotado": t0, "certo": round(t0 - lat, 3)},
            {"arquivo": str(out / "celular.mp4"), "tipo": "video", "certo": round(t1 - pre, 3)}]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1] == "--teste":
        print(json.dumps(test_recordings(Path(sys.argv[2]), Path(sys.argv[3])), ensure_ascii=False))
        return
    args = sys.argv[1:]
    par = None
    if "--dueto" in args:
        k = args.index("--dueto"); par = tuple(args[k + 1].split("_", 1)); del args[k:k + 2]
    folder, rec, tipo = Path(args[0]), Path(args[1]), args[2]
    inicio = float(args[3]) if len(args) > 3 else None
    pub = config.VIDEO / "public" / "musicas" / folder.name
    out = folder / "covers" / (rec.stem + "-cover.mp4"); out.parent.mkdir(exist_ok=True)
    print(json.dumps(build(folder, pub, rec, tipo, inicio, out, par=par), ensure_ascii=False))


if __name__ == "__main__":
    main()
