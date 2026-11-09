"""O tema do vídeo (5.2): escolhido no celular e salvo na nuvem; o preparador traz para `data/tema.json`, e o pipeline
usa no próximo vídeo. Os temas são os de `video/src/temas.ts` (fonte, cores e brilho)."""
import json
import re

from . import config

FILE = config.DATA / "tema.json"
DEFAULT = "classico"


def themes() -> list[str]:
    return re.findall(r"^  (\w+): \{ nome:", (config.VIDEO / "src" / "temas.ts").read_text(encoding="utf-8"), re.M)


def current() -> str:
    try:
        t = json.loads(FILE.read_text(encoding="utf-8"))["tema"]
    except (OSError, ValueError, KeyError, TypeError):
        return DEFAULT
    return t if t in themes() else DEFAULT


def save(theme: str) -> bool:
    """grava o tema; True quando mudou"""
    if theme not in themes() or current() == theme:
        return False
    FILE.write_text(json.dumps({"tema": theme}), encoding="utf-8")
    return True


def veil(theme: str) -> tuple[tuple[int, int, int], float]:
    """a cor do véu do tema e quanto ele cobre a capa atrás da letra (o meio do degradê, `temas.ts`)"""
    src = (config.VIDEO / "src" / "temas.ts").read_text(encoding="utf-8")
    m = re.search(rf"^  {re.escape(theme)}: \{{.*?veu: \{{ cor: \"(\d+),(\d+),(\d+)\", capa: \[[\d.]+, ([\d.]+)", src, re.M | re.S)
    if not m:
        raise ValueError(f"tema sem véu: {theme}")
    return (int(m[1]), int(m[2]), int(m[3])), float(m[4])
