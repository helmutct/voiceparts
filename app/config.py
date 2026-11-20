"""Caminhos e constantes do preparador."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SONGS = DATA / "songs"
# na nuvem (Modal), os modelos vêm na imagem e os temporários ficam no disco do contêiner, fora do volume dos dados
MODELS = Path(os.environ["VP_MODELOS"]) if os.environ.get("VP_MODELOS") else DATA / "models"
HISTORY = DATA / "historico.sqlite3"
LRCLIB_DB = DATA / "lrclib" / "lrclib-db-dump-20261030T182259Z.sqlite3"
VIDEO = ROOT / "video"

# nada do projeto escreve no C:, que quase não tem espaço (1.53): temporários (inclusive os quadros do
# render e os do yt-dlp), modelos. Os programas chamados por aqui herdam estes caminhos.
TMP = Path(os.environ["VP_TMP"]) if os.environ.get("VP_TMP") else DATA / "tmp"
TMP.mkdir(parents=True, exist_ok=True)
for _name in ("TEMP", "TMP", "TMPDIR"):
    os.environ[_name] = str(TMP)
tempfile.tempdir = str(TMP)  # o Python guarda a pasta temporária da primeira vez que a usa
os.environ["HF_HOME"] = str(MODELS / "huggingface")

def cpus() -> int:
    """os núcleos que este processo pode usar (no contêiner da nuvem, VP_CPUS: o os.cpu_count() vê a máquina inteira)"""
    return int(os.environ.get("VP_CPUS") or os.cpu_count() or 4)


USER_AGENT = "voiceparts-on-stage/0.1 (https://github.com/helmutct/voiceparts-on-stage)"

SEPARATION_MODEL = "vocals_mel_band_roformer.ckpt"
ALIGN_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"
WHISPER_MODEL = "openai/whisper-large-v3-turbo"

# chaves do .env (sem sobrescrever o que já está no ambiente)
_ENV = ROOT / ".env"
if _ENV.exists():
    for _line in _ENV.read_text(encoding="utf-8").splitlines():
        if "=" in _line and not _line.lstrip().startswith("#"):
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip())

# ferramentas instaladas fora do PATH do sistema (0.5, 1.16)
_LOCAL = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs"
for tool in ("ffmpeg/bin", "deno", "chromaprint"):
    p = _LOCAL / tool
    if p.exists() and str(p) not in os.environ.get("PATH", ""):
        os.environ["PATH"] = f"{p}{os.pathsep}{os.environ.get('PATH', '')}"
# os programas do próprio ambiente (o yt-dlp): o `uv run` põe a pasta no PATH, mas a bandeja ligada pela tarefa agendada
# não, e a música nova parava em "yt-dlp não encontrado" (09/11/2026)
_SCRIPTS = Path(sys.prefix) / ("Scripts" if os.name == "nt" else "bin")
if _SCRIPTS.exists() and str(_SCRIPTS) not in os.environ.get("PATH", "").split(os.pathsep):
    os.environ["PATH"] = f"{_SCRIPTS}{os.pathsep}{os.environ.get('PATH', '')}"


def sem_janela() -> int:
    """as opções de um programa de console chamado daqui: sem janela no Windows. A bandeja roda com pythonw (sem
    console), e cada yt-dlp ou fpcalc chamado sem isso abria uma janela preta (20/11/2026, ao baixar para a nuvem)"""
    import subprocess
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0


def preparo() -> str:
    """onde o preparo roda: "pc" (este computador, com o banco grande da LRCLIB) ou "nuvem" (servidor sem o banco,
    que busca as letras na API da LRCLIB). Lido a cada chamada, depois do .env, para os testes poderem trocar"""
    return "nuvem" if os.environ.get("PREPARO", "pc").strip().lower() == "nuvem" else "pc"
