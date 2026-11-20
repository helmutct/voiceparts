"""O render do vídeo (Remotion): no PC, inteiro, como sempre; na nuvem (20/11/2026), em pedaços ao mesmo tempo.

O render é a etapa mais longa (4 a 7 min no PC, só processador). Na nuvem, os quadros são divididos em pedaços; cada
pedaço é feito sem som num contêiner próprio (`render_pedaco`, no app do Modal), os pedaços são juntados sem recodificar e
o áudio da música entra no fim, também sem recodificar (o mesmo arquivo, então a conferência do áudio continua valendo).
"""
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from . import config

FPS = 30
# quadros por pedaço: 8 s de música; uma música de 3 a 4 min vira 23 a 30 pedaços, ao mesmo tempo (medido em 20/11/2026:
# pedaços de 1161 quadros levaram de 27 a 77 s, e os de 387, de 9 a 40 s; o vídeo espera o mais lento, e o custo fixo é ~9 s)
QUADROS_POR_PEDACO = 240
ARGS = ["--codec=h264", "--hardware-acceleration=if-possible", "--color-space=bt709"]


def comando(out: Path, props: dict, extra: list[str] | None = None, entrada: str = "src/index.ts") -> tuple[list[str], bool]:
    """a linha do Remotion, e se precisa do shell (no Windows, o npx é um .cmd; no Linux, com shell e lista, só o npx
    rodaria, sem os argumentos). `entrada`: o código do vídeo, ou um pacote já pronto (`npx remotion bundle`)"""
    extra = list(extra or [])
    base = [a for a in ARGS if not any(e.split("=")[0] == a.split("=")[0] for e in extra)]   # (uma opção em `extra` vale no lugar da padrão)
    return (["npx", "remotion", "render", entrada, "KaraokeCelular", str(out), *base, *extra,
             f"--props={json.dumps(props, ensure_ascii=False)}"], sys.platform == "win32")


def na_nuvem() -> bool:
    return bool(os.environ.get("VP_NUVEM"))


def pedacos(total: int, por: int = QUADROS_POR_PEDACO) -> list[tuple[int, int]]:
    """(primeiro, último) de cada pedaço, inclusive, cobrindo 0..total-1 sem buraco nem sobreposição; o último pedaço
    pequeno demais (menos de 1/4) vai junto do anterior"""
    if total <= 0:
        return []
    n = max(1, math.ceil(total / por))
    if n > 1 and total - (n - 1) * por < por / 4:
        n -= 1
    tam = math.ceil(total / n)
    return [(a, min(total, a + tam) - 1) for a in range(0, total, tam)]


def juntar(partes: list[Path], audio: Path, out: Path) -> None:
    """os pedaços em ordem, sem recodificar, e o áudio da música por cima (também sem recodificar)"""
    with tempfile.TemporaryDirectory(dir=config.TMP) as d:
        lista = Path(d) / "lista.txt"
        lista.write_text("".join(f"file '{p.resolve().as_posix()}'\n" for p in partes), encoding="utf-8")
        mudo = Path(d) / "mudo.mp4"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lista), "-c", "copy", str(mudo)],
                       check=True, capture_output=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(mudo), "-i", str(audio), "-map", "0:v", "-map", "1:a", "-c", "copy",
                        "-shortest", "-movflags", "+faststart", str(out)], check=True, capture_output=True)


def remotion(out: Path, props: dict) -> None:
    """o vídeo em `out`, com as props do render (folder, audio, tema, dueto)"""
    if na_nuvem():
        return _em_pedacos(out, props)
    args, shell = comando(out, props)
    subprocess.run(args, cwd=config.VIDEO, check=True, capture_output=True, shell=shell)


def _em_pedacos(out: Path, props: dict) -> None:
    import modal

    pub = config.VIDEO / "public" / props["folder"]
    song = json.loads((pub / "song.json").read_text(encoding="utf-8"))
    total = math.ceil(song["duration"] * FPS)
    # a pasta pública da música vai junto de cada pedaço: só o que o render lê (a letra, as fotos, a capa e o áudio das
    # props, que o vídeo carrega mesmo sem som); os outros áudios eram ~15 MB a mais para cada um dos ~20 pedaços
    outros_audios = {f"{a}.m4a" for a in ("instrumental", "original", "guia")} - {f"{props['audio']}.m4a"}
    arquivos = {f.name: f.read_bytes() for f in pub.iterdir() if f.is_file() and f.name not in outros_audios
                and f.suffix in (".json", ".jpg", ".png", ".m4a") and f.name != "fonte.json"}
    fazer = modal.Function.from_name("voiceparts-on-stage", "render_pedaco")
    faixas = pedacos(total)
    with tempfile.TemporaryDirectory(dir=config.TMP) as d:
        partes = []
        for k, dados in enumerate(fazer.map([props] * len(faixas), [arquivos] * len(faixas), faixas)):
            p = Path(d) / f"pedaco-{k:03d}.mp4"
            p.write_bytes(dados)
            partes.append(p)
        juntar(partes, pub / f"{props['audio']}.m4a", out)


def pedaco(props: dict, arquivos: dict[str, bytes], faixa: tuple[int, int]) -> bytes:
    """um pedaço, sem som (quem roda: o `render_pedaco` do Modal, num contêiner só dele). 20/11/2026: do pacote do vídeo já
    pronto (VP_PACOTE, feito na publicação): sem ele, cada pedaço refazia o pacote do código (~15 s) antes do 1º quadro"""
    pacote = os.environ.get("VP_PACOTE")
    pub = (Path(pacote) / "public" if pacote else config.VIDEO / "public") / props["folder"]
    pub.mkdir(parents=True, exist_ok=True)
    for nome, dados in arquivos.items():
        (pub / nome).write_bytes(dados)
    out = Path(tempfile.mkdtemp(dir=config.TMP)) / "pedaco.mp4"
    # (o os.cpu_count() vê os núcleos da máquina inteira, e não os do contêiner: o Remotion recusa; VP_CPUS vem do Modal)
    cpus = os.environ.get("VP_CPUS")
    # sem a aceleração de vídeo: no contêiner Linux ela derrubava o FFmpeg no meio ("FFmpeg closed its Remotion
    # shared-memory ACK pipe"); sem ela, o pedaço sai (medido: 300 quadros em ~50 s, com a partida)
    args, shell = comando(out, props, [f"--frames={faixa[0]}-{faixa[1]}", "--muted", "--hardware-acceleration=disable",
                                       *([f"--concurrency={cpus}"] if cpus else [])], entrada=pacote or "src/index.ts")
    import time
    t0 = time.time()
    r = subprocess.run(args, cwd=config.VIDEO, capture_output=True, text=True, shell=shell)
    print(f"pedaço {faixa[0]}-{faixa[1]} ({faixa[1] - faixa[0] + 1} quadros): {time.time() - t0:.1f} s", flush=True)
    if r.returncode:
        saida = (r.stderr or "") + (r.stdout or "")
        pistas = [l for l in saida.splitlines() if any(k in l.lower() for k in ("ffmpeg", "error", "invalid", "failed"))]
        raise RuntimeError(f"render do pedaço {faixa}: {chr(10).join(pistas[-25:])[-3000:]}")
    return out.read_bytes()
