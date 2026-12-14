"""yt-dlp sempre atualizado (2.14): ele para de funcionar quando o YouTube muda, e atualizar resolve quase sempre.
Atualiza pelo uv, mudando o uv.lock junto (senão o próximo `uv run` volta a versão antiga). Só entre músicas:
o Windows não troca um yt-dlp.exe em uso.

uso: uv run python -m app.ytdlp   (confere e atualiza agora)
"""
import datetime
import importlib.metadata as md
import shutil
import subprocess

from . import config

PACKAGES = ("yt-dlp", "yt-dlp-ejs")
STATE = {"dia": None}


def versions() -> dict:
    out = {}
    for p in PACKAGES:
        try:
            out[p] = md.version(p)
        except md.PackageNotFoundError:
            out[p] = None
    return out


def update() -> dict:
    """atualiza os dois e devolve {pacote: (antes, depois)}; sem o uv, só confere

    ⚠️ BOUNDARY (voiceparts): acquiring the audio is an INPUT to this project,
    so the downloader is not installed here and there is nothing to upgrade.
    Self-updating also needs the network, which the workspace does not have —
    it would block for the full 600 s timeout instead of failing.
    """
    before = versions()
    if not any(before.values()):
        return {p: (None, None) for p in PACKAGES}
    uv = shutil.which("uv")
    if uv:
        upgrade = [a for p in PACKAGES for a in ("--upgrade-package", p)]
        for cmd in ([uv, "lock", *upgrade], [uv, "sync", "--inexact"]):
            subprocess.run(cmd, cwd=config.ROOT, check=True, capture_output=True, timeout=600, creationflags=config.sem_janela())
    after = versions()
    return {p: (before[p], after[p]) for p in PACKAGES}


def describe(changes: dict) -> str:
    return ", ".join(f"{p} {a}" if a == b else f"{p} {a} → {b}" for p, (a, b) in changes.items())


def daily(today: str | None = None, force: bool = False) -> str | None:
    """na primeira vez do dia (e ao abrir o preparador, com `force`); devolve o que vai para o registro"""
    today = today or datetime.date.today().isoformat()
    if not force and STATE["dia"] == today:
        return None
    try:
        text = f"yt-dlp conferido: {describe(update())}"
    except (OSError, subprocess.SubprocessError) as e:
        text = f"yt-dlp: não deu para atualizar agora ({e}); fica {describe({p: (v, v) for p, v in versions().items()})}"
    STATE["dia"] = today
    return text


if __name__ == "__main__":
    print(daily(force=True))
