"""Locating the separated tracks.

⚠️ BOUNDARY (voiceparts): separation is an INPUT to this project. The module
that drove the separator (audio-separator / Roformer, on a GPU) stayed in the
private app. What remains is the lookup: the two stems are expected to already
be in the song folder.
"""
from pathlib import Path


def separate(folder: Path) -> tuple[Path, Path]:
    """os caminhos de vocals.flac e instrumental.flac, que precisam existir"""
    vocals, inst = folder / "vocals.flac", folder / "instrumental.flac"
    missing = [p.name for p in (vocals, inst) if not p.exists()]
    if missing:
        raise FileNotFoundError(
            f"{', '.join(missing)} missing in {folder}: voiceparts consumes an "
            "isolated vocal, it does not produce one. See app/audit.py.")
    return vocals, inst
