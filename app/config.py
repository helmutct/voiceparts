"""Caminhos e constantes do preparador."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SONGS = DATA / "songs"
MODELS = DATA / "models"
LRCLIB_DB = DATA / "lrclib" / "lrclib-db-dump-20261030T182259Z.sqlite3"
VIDEO = ROOT / "video"

USER_AGENT = "voiceparts-on-stage/0.1 (https://github.com/helmutct/voiceparts-on-stage)"

SEPARATION_MODEL = "vocals_mel_band_roformer.ckpt"
ALIGN_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"
WHISPER_MODEL = "openai/whisper-large-v3-turbo"

# ferramentas instaladas fora do PATH do sistema (0.5)
_LOCAL = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs"
for tool in ("ffmpeg/bin", "deno"):
    p = _LOCAL / tool
    if p.exists() and str(p) not in os.environ.get("PATH", ""):
        os.environ["PATH"] = f"{p}{os.pathsep}{os.environ.get('PATH', '')}"
