# /// script
# requires-python = ">=3.14"
# dependencies = ["yt-dlp[default]>=2026.10.26", "deno", "requests"]
# ///
"""Voiceparts On Stage: o baixador das músicas novas (20/11/2026), para qualquer computador Windows ou Mac.

O YouTube não deixa a nuvem baixar as músicas; um computador de casa, sim. Este programa baixa só o áudio das músicas
novas que ela pedir, manda para a nuvem (que faz o resto) e apaga: nada fica no computador. Não depende de pasta nenhuma:
o `uv` busca o Python e o que mais precisa, e este arquivo vem do endereço do app.

Instalar (a página /papai mostra o comando com a chave):
  Windows (PowerShell):  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
                         ~\\.local\\bin\\uv run https://app.voiceparts.workers.dev/baixador.py <chave> --ao-ligar
  Mac (Terminal):        curl -LsSf https://astral.sh/uv/install.sh | sh
                         ~/.local/bin/uv run https://app.voiceparts.workers.dev/baixador.py <chave> --ao-ligar

  <chave>          guarda a chave deste computador (só na primeira vez)
  --ao-ligar       liga o baixador junto com o computador (e já liga agora)
  --nao-ao-ligar   tira de ligar junto com o computador
"""
import io
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import zipfile
from pathlib import Path

import requests

BASE = os.environ.get("VP_BASE", "https://app.voiceparts.workers.dev")
URL = f"{BASE}/baixador.py"
FPCALC = "https://github.com/acoustid/chromaprint/releases/download/v1.6.2/chromaprint-fpcalc-1.6.2-{}"
NOME = "voiceparts-on-stage"


def _pasta(tipo: str) -> Path:
    """a pasta do programa neste sistema: "config" (a chave) ou "cache" (o código e o fpcalc)"""
    casa = Path.home()
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA" if tipo == "config" else "LOCALAPPDATA", casa))
    elif sys.platform == "darwin":
        base = casa / "Library" / ("Application Support" if tipo == "config" else "Caches")
    else:
        base = casa / (".config" if tipo == "config" else ".cache")
    p = base / NOME / "baixador"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _uv() -> str:
    """o uv que rodou este programa (para ligar junto com o computador)"""
    return os.environ.get("UV") or shutil.which("uv") or str(Path.home() / ".local" / "bin" / ("uv.exe" if sys.platform == "win32" else "uv"))


def ao_ligar(ligar: bool) -> str:
    """liga (ou tira) o baixador junto com o computador"""
    if sys.platform == "win32":
        f = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "Voiceparts On Stage - baixador.vbs"
        if not ligar:
            f.unlink(missing_ok=True)
            return "não liga mais junto com o computador"
        f.parent.mkdir(parents=True, exist_ok=True)
        uvw = str(Path(_uv()).with_name("uvw.exe")) if Path(_uv()).with_name("uvw.exe").exists() else _uv()
        # sem janela: o uvw roda sem console, e o registro vai para um arquivo
        f.write_text(f'CreateObject("Wscript.Shell").Run """{uvw}"" run {URL} --fundo", 0, False\n', encoding="utf-8")
        return f"liga junto com o computador ({f})"
    if sys.platform == "darwin":
        f = Path.home() / "Library" / "LaunchAgents" / "br.voiceparts.baixador.plist"
        if not ligar:
            subprocess.run(["launchctl", "unload", str(f)], capture_output=True)
            f.unlink(missing_ok=True)
            return "não liga mais junto com o computador"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>br.voiceparts.baixador</string>
  <key>ProgramArguments</key><array><string>{_uv()}</string><string>run</string><string>{URL}</string><string>--fundo</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
""", encoding="utf-8")
        subprocess.run(["launchctl", "unload", str(f)], capture_output=True)
        subprocess.run(["launchctl", "load", "-w", str(f)], capture_output=True)
        return f"liga junto com o computador ({f})"
    return "ligar junto com o computador: só no Windows e no Mac"


def _fpcalc(cache: Path) -> None:
    """o fpcalc (a impressão digital do som, que confere a gravação), baixado uma vez para este sistema"""
    if shutil.which("fpcalc"):
        return
    pasta = cache / "fpcalc"
    exe = pasta / ("fpcalc.exe" if sys.platform == "win32" else "fpcalc")
    if not exe.exists():
        arquivo = {"win32": "windows-x86_64.zip", "darwin": "macos-universal.tar.gz"}.get(sys.platform,
                   "linux-arm64.tar.gz" if platform.machine() in ("arm64", "aarch64") else "linux-x86_64.tar.gz")
        dados = requests.get(FPCALC.format(arquivo), timeout=120).content
        pasta.mkdir(parents=True, exist_ok=True)
        if arquivo.endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(dados)) as z:
                membro = next(n for n in z.namelist() if n.endswith("fpcalc.exe"))
                exe.write_bytes(z.read(membro))
        else:
            with tarfile.open(fileobj=io.BytesIO(dados)) as t:
                membro = next(m for m in t.getmembers() if m.name.endswith("/fpcalc") or m.name == "fpcalc")
                exe.write_bytes(t.extractfile(membro).read())
            exe.chmod(0o755)
    os.environ["PATH"] = f"{pasta}{os.pathsep}{os.environ.get('PATH', '')}"


def _codigo(s: requests.Session, cache: Path, versao: str) -> Path:
    """o código do baixador (as mesmas regras do app para achar a gravação oficial), na versão publicada"""
    pasta = cache / "codigo" / versao.strip('"')
    if not (pasta / "app" / "baixador.py").exists():
        r = s.get(f"{BASE}/api/baixador/codigo", timeout=120)
        r.raise_for_status()
        shutil.rmtree(cache / "codigo", ignore_errors=True)
        pasta.mkdir(parents=True)
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            z.extractall(pasta)
    return pasta


def main():
    args = sys.argv[1:]
    fundo = "--fundo" in args
    cache = _pasta("cache")
    if fundo:   # (ligado junto com o computador: sem janela, o registro vai para um arquivo)
        log = open(cache / "baixador.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = log
    if "--nao-ao-ligar" in args:
        print(ao_ligar(False))
        return
    chave_arq = _pasta("config") / "chave.txt"
    novas = [a for a in args if not a.startswith("--")]
    if novas:
        chave_arq.write_text(novas[0].strip(), encoding="utf-8")
    if not chave_arq.exists():
        sys.exit("falta a chave deste computador: pegue o comando na página /papai do app")
    chave = chave_arq.read_text(encoding="utf-8").strip()
    if "--ao-ligar" in args:
        print(ao_ligar(True), flush=True)
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {chave}", "User-Agent": "voiceparts-on-stage-baixador/1.0"})
    r = s.get(f"{BASE}/api/baixador/config", timeout=60)
    if r.status_code == 404:
        sys.exit("esta chave não vale mais (o computador foi desligado na /papai): pegue um comando novo lá")
    r.raise_for_status()
    cfg = r.json()
    if not cfg.get("codigo"):
        sys.exit("o código do baixador ainda não foi publicado na nuvem")
    _fpcalc(cache)
    os.environ["ACOUSTID_API_KEY"] = cfg.get("acoustid") or ""
    tmp = Path(tempfile.gettempdir()) / "aos-baixador"
    tmp.mkdir(parents=True, exist_ok=True)
    os.environ["VP_TMP"] = str(tmp)
    sys.path.insert(0, str(_codigo(s, cache, cfg["codigo"])))

    # uma versão nova do código publicada: o baixador recomeça com ela (confere a cada 30 min)
    def vigiar():
        while True:
            time.sleep(30 * 60)
            try:
                if s.get(f"{BASE}/api/baixador/config", timeout=60).json().get("codigo") != cfg["codigo"]:
                    os.execv(sys.executable, [sys.executable, *sys.argv])
            except Exception:
                pass
    threading.Thread(target=vigiar, daemon=True).start()
    from app import baixador
    baixador.rodar(BASE, chave)


if __name__ == "__main__":
    main()
