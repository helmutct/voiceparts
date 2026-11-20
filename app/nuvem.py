"""Configurar o preparo na nuvem (Modal), do PC do papai (20/11/2026).

    python -m app.nuvem configurar   publica o app do Modal, os segredos, e leva PREPARO (do .env) para o Worker;
                                     na primeira vez, semeia o volume com as músicas que já existem
    python -m app.nuvem semear       só semeia (de novo) o volume com as músicas da biblioteca
    python -m app.nuvem baixador     só publica (de novo) o código do baixador de qualquer computador

PREPARO=nuvem no .env: a nuvem prepara tudo, e o PC (se ligado) só baixa o áudio das músicas novas. PREPARO=pc: o PC
prepara, como antes. Mudou o .env, rode `configurar` de novo.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import requests

from . import config

APP_MODAL = "voiceparts-on-stage"
VOLUME = "aos-dados"
SEGREDOS = ("APP_UPLOAD_SECRET", "APP_ACCESS_KEY", "ACOUSTID_API_KEY")
# o que não vai para o volume: o WAV (refeito do original quando falta), os candidatos baixados, os covers, as sobras do MV
FORA = {"audio.wav", "candidatos", "covers", "mv.mp4", "mv.json", "fundo.mp4", "fundo.jpg", "history"}
DADOS_GERAIS = ("groups", "ccl", "dueto", "tema.json", "musicbrainz_artistas.json", "historico.sqlite3")


def _modal(*args: str, **kw) -> subprocess.CompletedProcess:
    return subprocess.run(["uvx", "modal", *args], cwd=config.ROOT, check=True, text=True, encoding="utf-8",
                          env={**os.environ, "PYTHONIOENCODING": "utf-8"}, **kw)


def _wrangler_secret(nome: str, valor: str) -> None:
    subprocess.run(f"npx wrangler secret put {nome}", cwd=config.ROOT / "cloud", input=valor, text=True, encoding="utf-8", errors="replace", check=True,
                   shell=True, capture_output=True)


def biblioteca() -> list[str]:
    """as músicas que estão na biblioteca dela (na nuvem)"""
    from .preparador import BASE
    r = requests.get(f"{BASE}/api/musicas", cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT}, timeout=60)
    r.raise_for_status()
    return [m["slug"] for m in r.json()["musicas"]]


def semear() -> None:
    """as pastas de trabalho e as públicas das músicas da biblioteca, e os dados gerais, para o volume: os ajustes, os
    You & Me e os covers das músicas que já existem funcionam na nuvem sem baixar nada de novo"""
    with tempfile.TemporaryDirectory(dir=config.TMP) as d:
        raiz = Path(d)
        for slug in biblioteca():
            for origem, destino in ((config.SONGS / slug, raiz / "data" / "songs" / slug),
                                    (config.VIDEO / "public" / "musicas" / slug, raiz / "musicas" / slug)):
                if origem.exists():
                    shutil.copytree(origem, destino, ignore=lambda _d, nomes: [n for n in nomes if n in FORA])
        for nome in DADOS_GERAIS:
            o = config.DATA / nome
            if o.is_dir():
                shutil.copytree(o, raiz / "data" / nome)
            elif o.exists():
                (raiz / "data").mkdir(parents=True, exist_ok=True)
                shutil.copy2(o, raiz / "data" / nome)
        tam = sum(f.stat().st_size for f in raiz.rglob("*") if f.is_file())
        print(f"semeando o volume: {tam / 2**20:.0f} MB", flush=True)
        for parte in ("data", "musicas"):
            _modal("volume", "put", "--force", VOLUME, str(raiz / parte), f"/{parte}")


# 20/11/2026: o código que o baixador de qualquer computador usa (o mesmo do app para achar a gravação oficial)
CODIGO_DO_BAIXADOR = ("__init__.py", "config.py", "identity.py", "net.py", "fingerprint.py", "official.py", "baixador.py")


def publicar_baixador() -> None:
    """o código do baixador vai para a nuvem (baixador/codigo.zip); cada baixador pega a versão nova sozinho"""
    import io
    import zipfile
    from .preparador import _put
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for nome in CODIGO_DO_BAIXADOR:
            z.write(config.ROOT / "app" / nome, f"app/{nome}")
    _put("baixador/codigo.zip", buf.getvalue())
    _wrangler_secret("ACOUSTID_API_KEY", os.environ["ACOUSTID_API_KEY"])
    print(f"código do baixador publicado ({len(buf.getvalue()) // 1024} KB)", flush=True)


def configurar(semear_volume: bool | None = None) -> None:
    preparo = config.preparo()
    print(f"PREPARO={preparo}", flush=True)
    faltam = [k for k in SEGREDOS if not os.environ.get(k)]
    if faltam:
        sys.exit(f"faltam no .env: {', '.join(faltam)}")
    _modal("secret", "create", "--force", "aos", *(f"{k}={os.environ[k]}" for k in SEGREDOS), capture_output=True)
    # (o pacote do Modal roda pelo uvx, fora do ambiente do projeto: o endereço sai da própria saída do deploy)
    saida = _modal("deploy", "nuvem/modal_app.py", capture_output=True).stdout
    achado = re.search(r"https://\S+-acordar\S*\.modal\.run", saida)
    if not achado:
        sys.exit("o deploy não mostrou o endereço do acordar:\n" + saida[-2000:])
    url = achado.group(0)
    print(f"endereço que acorda a nuvem: {url}", flush=True)
    _wrangler_secret("MODAL_URL", url)
    _wrangler_secret("PREPARO", preparo)
    publicar_baixador()
    if semear_volume or (semear_volume is None and preparo == "nuvem" and not _volume_tem_musicas()):
        semear()
    print("pronto", flush=True)


def _volume_tem_musicas() -> bool:
    r = subprocess.run(["uvx", "modal", "volume", "ls", VOLUME, "/data/songs"], cwd=config.ROOT, capture_output=True, text=True,
                       encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    return r.returncode == 0 and bool(r.stdout.strip())


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    arg = sys.argv[1:2]
    if arg == ["configurar"]:
        configurar()
    elif arg == ["semear"]:
        semear()
    elif arg == ["baixador"]:
        publicar_baixador()
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
