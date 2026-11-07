"""O preparador (2.2): o PC pega os pedidos que ela fez na nuvem, prepara a música e envia o que o celular
precisa. Os arquivos grandes de trabalho (áudio original, voz separada) ficam só no PC.

uso: uv run python -m app.preparador                  (fica esperando pedidos)
     uv run python -m app.preparador --uma-vez        (um pedido, se houver, e sai)
     uv run python -m app.preparador --enviar <pasta> (envia uma música já pronta no PC para a biblioteca)
"""
import json
import os
import sys
import threading
import time

import requests

from . import config
from .holdout import run_isolated
from .song import load as load_song

BASE = "https://app.voiceparts.workers.dev"
# o que o celular precisa para cantar; a voz guia é o vídeo com voz
FILES = ("song.json", "video-karaoke.mp4", "video-comvoz.mp4")
# o plano grátis aceita até 100 MB por envio; acima disso, upload em partes (ainda não feito)
MAX_BYTES = 95 * 1024 * 1024
SIGNAL_S = 30
IDLE_S = 30
CAN_SING = ("pronta", "quase pronta")


def _headers(**extra) -> dict:
    return {"Authorization": f"Bearer {os.environ['APP_UPLOAD_SECRET']}", "User-Agent": config.USER_AGENT, **extra}


def _post(path: str, body: dict | None = None) -> dict:
    r = requests.post(f"{BASE}{path}", json=body or {}, headers=_headers(), timeout=60)
    r.raise_for_status()
    return r.json()


def _put(path: str, file) -> None:
    r = requests.put(f"{BASE}/api/upload/{path}", data=file, timeout=600, headers=_headers(**{"Content-Type": _type(path)}))
    r.raise_for_status()


def _size_online(path: str) -> int:
    # sem compressão: a Cloudflare comprime o JSON na entrega e aí não diz o tamanho original
    r = requests.head(f"{BASE}/files/{path}", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]},
                      headers={"User-Agent": config.USER_AGENT, "Accept-Encoding": "identity"})
    r.raise_for_status()
    return int(r.headers.get("Content-Length", 0))


def _type(path: str) -> str:
    return "application/json" if path.endswith(".json") else "video/mp4"


def files_to_send(folder) -> list:
    """os arquivos que vão para a nuvem; falta algum, ou passa do limite de um envio: erro claro, antes de enviar"""
    out = []
    for name in FILES:
        f = folder / name
        if not f.exists():
            raise FileNotFoundError(f"{folder.name}: falta {name}")
        if f.stat().st_size > MAX_BYTES:
            raise ValueError(f"{folder.name}/{name}: {f.stat().st_size / 2**20:.0f} MB, acima do limite de um envio")
        out.append(f)
    return out


def send(folder) -> dict:
    """envia a música pronta e a põe na biblioteca; confere o tamanho de cada arquivo no ar"""
    rep = json.loads((folder / "relatorio.json").read_text(encoding="utf-8"))
    if rep.get("situacao") not in CAN_SING:
        raise ValueError(f"{folder.name}: {rep.get('situacao')}, não dá para cantar")
    load_song(folder / "song.json")   # o formato conferido antes de ir para a nuvem (1.1)
    for f in files_to_send(folder):
        path = f"musicas/{folder.name}/{f.name}"
        with open(f, "rb") as fh:
            _put(path, fh)
        if _size_online(path) != f.stat().st_size:
            raise IOError(f"{path}: o tamanho no ar não confere")
    m = rep["musica"]
    _post("/api/pc/musica", {"slug": folder.name, "titulo": m["title"], "artista": m["artist"],
                             "itunes_id": m.get("itunes_id"), "situacao": rep["situacao"]})
    return rep


def outcome(rep: dict) -> tuple[str, str | None]:
    """o estado do pedido e o motivo, a partir do relatório do pipeline"""
    situacao = rep.get("situacao") or "erro"
    motivo = rep.get("indisponivel") or rep.get("parou_em") or (rep.get("erro") or {}).get("detalhe")
    return situacao, (str(motivo)[:500] if motivo else None)


def _keep_signaling(stop: threading.Event) -> None:
    # enquanto a música é preparada (minutos), a nuvem continua sabendo que o PC está ligado
    while not stop.wait(SIGNAL_S):
        try:
            _post("/api/pc/sinal")
        except requests.RequestException:
            pass


def prepare(p: dict) -> tuple[str, str | None]:
    stop = threading.Event()
    threading.Thread(target=_keep_signaling, args=(stop,), daemon=True).start()
    try:
        rep = run_isolated(f"{p['artista']} {p['titulo']}", p["itunes_id"], video=True)
    finally:
        stop.set()
    estado, motivo = outcome(rep)
    slug = rep.get("slug")
    if estado in CAN_SING:
        try:
            send(config.SONGS / slug)
        except (OSError, ValueError, requests.RequestException) as e:
            estado, motivo = "erro", f"envio: {e}"
    _post(f"/api/pc/pedido/{p['id']}", {"estado": estado, "slug": slug, "motivo": motivo})
    return estado, motivo


def once() -> dict | None:
    p = _post("/api/pc/proximo").get("pedido")
    if p:
        print(f"pedido {p['id']}: {p['artista']} — {p['titulo']}", flush=True)
        estado, motivo = prepare(p)
        print(f"  {estado}{f' ({motivo})' if motivo else ''}", flush=True)
    return p


def main():
    args = sys.argv[1:]
    if args[:1] == ["--enviar"] and len(args) == 2:
        rep = send(config.SONGS / args[1])
        print(f"na biblioteca: {rep['musica']['title']} — {rep['musica']['artist']} ({rep['situacao']})")
    elif args == ["--uma-vez"]:
        if not once():
            print("nenhum pedido na fila")
    elif not args:
        print("esperando pedidos (Ctrl+C para parar)", flush=True)
        while True:
            try:
                if not once():
                    time.sleep(IDLE_S)
            except requests.RequestException as e:
                # sem internet ou nuvem fora do ar: tenta de novo depois, sem perder nada
                print(f"nuvem fora de alcance: {e}", flush=True)
                time.sleep(IDLE_S)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
