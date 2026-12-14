"""O baixador (20/11/2026): baixa o áudio das músicas novas para a nuvem preparar o resto, em qualquer computador.

O YouTube não deixa a nuvem baixar ("confirme que não é um robô"); um computador de casa, sim. Este é o mesmo passo que o
pipeline faz no começo (a gravação oficial que o som confirma, e a capa), sem nada mais do projeto: roda no PC do
preparador e no programa `baixador.py` que qualquer Windows ou Mac roda com o `uv`. Nada fica no computador: cada música
é baixada numa pasta temporária, mandada para a nuvem e apagada.
"""
import json
import shutil
import tempfile
import time
from pathlib import Path

import requests

from . import config, net, official
from .identity import clean_title, folder_name, primary_artist

ARQUIVOS = ("audio.m4a", "escolha.json", "capa.jpg")
# 1.54: com 5 min entre as que pedem algo ao YouTube, ele não pede "não sou um robô"; num pedido, a fila espera 30 min
YOUTUBE_GAP_S = 5 * 60
BLOCK_WAIT_S = 30 * 60
# quem baixa confere a cada tanto se há música nova (20/11/2026: 5 s, e não 20 ou 30: ela pede e já vê "Baixando"; uma
# conferência é uma consulta pequena ao Worker, ~17 mil por dia por computador ligado, dentro do grátis)
ESPERA_S = 5
ESPERA = {"ate": 0.0}


def baixar(itunes_id: int, pasta: Path, capa=official.capa_por_http) -> tuple[str | None, str | None]:
    """os ARQUIVOS da música na `pasta`: (slug, None), ou (None, motivo) quando não há gravação oficial confirmada"""
    meta = official.itunes_track(itunes_id)
    if not meta:
        return None, "não achei a música no iTunes"
    slug = folder_name(primary_artist(meta["artist"]), clean_title(meta["title"]))
    chosen, _log = official.choose(meta, pasta, capa=capa)
    if not chosen:
        return None, "nenhum áudio oficial confirmado"
    (pasta / "escolha.json").write_text(json.dumps(chosen, ensure_ascii=False), encoding="utf-8")
    return slug, None


class Nuvem:
    """como falar com a nuvem (o PC usa as rotas dele; o baixador, as dele, com a chave)"""

    def pedidos(self) -> list[dict]: ...
    def pegar(self, pid: int) -> bool: ...   # só este computador baixa esta música (False: outro já pegou)
    def nao_da(self, pid: int, motivo: str) -> None: ...
    def enviar(self, pid: int, nome: str, arquivo: Path) -> None: ...
    def pronto(self, pid: int, slug: str) -> None: ...


def atender(nuvem: Nuvem, capa=official.capa_por_http) -> int:
    """as músicas novas que esperam o áudio, uma de cada vez; quantas mandou"""
    feitos = 0
    for p in nuvem.pedidos():
        if time.time() < ESPERA["ate"]:
            break
        print(f"baixando para a nuvem: pedido {p['id']}: {p['artista']} — {p['titulo']}", flush=True)
        if not nuvem.pegar(p["id"]):
            continue   # outro computador pegou
        pasta = Path(tempfile.mkdtemp(prefix="aos-baixar-", dir=config.TMP))
        try:
            try:
                slug, motivo = baixar(int(p["itunes_id"]), pasta, capa)
            except net.Unavailable as e:
                # YouTube fora do ar, ou pedindo "não sou um robô": a música continua esperando, e a fila espera
                ESPERA["ate"] = time.time() + (BLOCK_WAIT_S if "robô" in str(e) else YOUTUBE_GAP_S)
                print(f"  não deu agora: {e}", flush=True)
                break
            ESPERA["ate"] = time.time() + YOUTUBE_GAP_S
            if not slug:
                nuvem.nao_da(p["id"], motivo)
                print(f"  não dá: {motivo}", flush=True)
                continue
            for nome in ARQUIVOS:
                if (pasta / nome).exists():
                    nuvem.enviar(p["id"], nome, pasta / nome)
            nuvem.pronto(p["id"], slug)
            print(f"  enviado: {slug}", flush=True)
            feitos += 1
        finally:
            shutil.rmtree(pasta, ignore_errors=True)   # nada fica no computador
    return feitos


class NuvemDoBaixador(Nuvem):
    """as rotas do baixador, com a chave dele (só baixar músicas novas)"""

    def __init__(self, base: str, chave: str):
        self.base, self.s = base.rstrip("/"), requests.Session()
        self.s.headers.update({"Authorization": f"Bearer {chave}", "User-Agent": config.USER_AGENT})

    def _ok(self, r: requests.Response) -> dict:
        r.raise_for_status()
        return r.json()

    def config(self) -> dict:
        return self._ok(self.s.get(f"{self.base}/api/baixador/config", timeout=60))

    def pedidos(self) -> list[dict]:
        return self._ok(self.s.get(f"{self.base}/api/baixador/pedidos", timeout=60)).get("pedidos") or []

    def pegar(self, pid):
        return bool(self._ok(self.s.post(f"{self.base}/api/baixador/pedido/{pid}/pegar", json={}, timeout=60)).get("ok"))

    def nao_da(self, pid, motivo):
        self._ok(self.s.post(f"{self.base}/api/baixador/pedido/{pid}/nao-da", json={"motivo": motivo}, timeout=60))

    def enviar(self, pid, nome, arquivo):
        with open(arquivo, "rb") as f:
            self._ok(self.s.put(f"{self.base}/api/baixador/pedido/{pid}/{nome}", data=f, timeout=600))

    def pronto(self, pid, slug):
        self._ok(self.s.post(f"{self.base}/api/baixador/pedido/{pid}/pronto", json={"slug": slug}, timeout=60))


def rodar(base: str, chave: str) -> None:
    """o baixador ligado: confere a cada ESPERA_S se há música nova esperando o áudio"""
    nuvem = NuvemDoBaixador(base, chave)
    print("baixador ligado: as músicas novas que ela pedir são baixadas aqui e mandadas para a nuvem (nada fica neste computador)", flush=True)
    while True:
        try:
            if not atender(nuvem):
                time.sleep(ESPERA_S)
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code == 404 and "/pedidos" in (e.request.url if e.request else ""):
                raise SystemExit("esta chave não vale mais (o computador foi desligado na /owner): pegue um comando novo lá")
            print(f"a nuvem recusou ({e}); tento de novo em {ESPERA_S} s", flush=True)
            time.sleep(ESPERA_S)
        except requests.RequestException as e:
            print(f"sem conexão com a nuvem ({type(e).__name__}); tento de novo em {ESPERA_S} s", flush=True)
            time.sleep(ESPERA_S)
