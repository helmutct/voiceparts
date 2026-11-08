"""Atualizar o app (8.2), pelo item do menu da bandeja, só para o papai: traz do GitHub o que mudou, instala, compila o
player, publica a nuvem quando ela mudou, e recomeça o preparador. Cada passo vai para data/logs/atualizar.log.

uso: uv run python -m app.atualizar   (o mesmo que o item da bandeja, sem recomeçar o preparador)
"""
import subprocess
import sys
import time

from . import config

LOG = config.DATA / "logs" / "atualizar.log"


def _log(text: str) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")


def _run(step: str, args: list[str] | str, cwd=None, **kw) -> str:
    """um passo; falhou, para tudo (o que já estava instalado continua valendo)"""
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    p = subprocess.run(args, cwd=cwd or config.ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       shell=isinstance(args, str), creationflags=flags, **kw)
    if p.returncode:
        _log(f"FALHOU {step}: {(p.stderr or p.stdout).strip()[-600:]}")
        raise RuntimeError(step)
    _log(f"ok {step}")
    return p.stdout


def changed(old: str, new: str, path: str) -> bool:
    return bool(_run(f"o que mudou em {path}", ["git", "diff", "--name-only", old, new, "--", path]).strip())


def update(publish: bool = True) -> dict:
    """atualiza; devolve o que mudou. `publish=False` não publica a nuvem (para conferir sem mexer no app no ar)"""
    _log("INÍCIO atualizar o app")
    old = _run("versão atual", ["git", "rev-parse", "HEAD"]).strip()
    _run("trazer do GitHub", ["git", "pull", "--ff-only"])
    new = _run("versão nova", ["git", "rev-parse", "HEAD"]).strip()
    if new == old:
        _log("FIM nada novo")
        return {"novos": 0}
    commits = _run("o que chegou", ["git", "log", "--oneline", f"{old}..{new}"]).strip().splitlines()
    for c in commits:
        _log(f"   chegou: {c}")
    _run("instalar o Python (uv sync)", ["uv", "sync"])
    for folder in ("video", "cloud"):
        if changed(old, new, f"{folder}/package-lock.json"):
            _run(f"instalar o {folder} (npm ci)", "npm ci", cwd=config.ROOT / folder)
    if changed(old, new, "video"):
        _run("compilar a prévia", "npm run build:previa", cwd=config.VIDEO)
        _run("compilar o player", "npm run build:player", cwd=config.VIDEO)
        _run("compilar as conferências", "npm run build:check", cwd=config.VIDEO)
    published = False
    if publish and (changed(old, new, "cloud") or changed(old, new, "video")):
        _run("migrações da nuvem", "npx wrangler d1 migrations apply voiceparts-on-stage --remote", cwd=config.ROOT / "cloud", input="y\n")
        _run("publicar a nuvem", "npx wrangler deploy", cwd=config.ROOT / "cloud")
        published = True
    _log(f"FIM {len(commits)} mudança(s) {old[:7]}→{new[:7]}" + (", nuvem publicada" if published else ""))
    return {"novos": len(commits), "de": old, "para": new, "publicada": published}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    print(update())


if __name__ == "__main__":
    main()
