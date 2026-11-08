"""A limpeza semanal (8.1), autorizada pelo papai em 08/11/2026.

No PC: o `audio.wav` (o maior arquivo de cada música, ~30–50 MB) das músicas não tocadas há 60 dias sai; o original
(`audio.m4a`) fica, e o pipeline refaz o WAV dele quando a música for refeita (`separate.separate`). Nada mais é
apagado no PC: separação, vídeos e relatórios ficam.
Na nuvem: os vídeos das músicas salvas na galeria há mais de 30 dias saem do R2 (`/api/pc/limpar`); o song.json, os
áudios e o fundo ficam, e tocar na música pede ao PC para refazer.

uso: uv run python -m app.limpeza [--ver]   (--ver: só mostra o que sairia do PC)
"""
import json
import os
import sys
import time
from datetime import datetime

import requests

from . import config

PARADA_DIAS = 60
SEMANA_S = 7 * 86400
STATE = config.DATA / "limpeza.json"


def _played(base: str) -> dict[str, float]:
    """quando cada música foi tocada por último (a nuvem sabe; 2.11)"""
    r = requests.get(f"{base}/api/musicas", cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT}, timeout=60)
    r.raise_for_status()
    stamp = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    return {m["slug"]: stamp(m.get("tocada") or m["atualizada"]) for m in r.json()["musicas"]}


def stale_wavs(played: dict[str, float], now: float, days: int = PARADA_DIAS) -> list:
    """os WAV que podem sair: a música não tocada há `days` dias (sem registro de tocada, vale a última vez que o
    PC mexeu nela) e com o original ao lado para refazer"""
    out = []
    for wav in sorted(config.SONGS.glob("*/audio.wav")):
        folder = wav.parent
        last = played.get(folder.name) or max((f.stat().st_mtime for f in folder.glob("*.json")), default=wav.stat().st_mtime)
        if now - last > days * 86400 and (folder / "audio.m4a").exists():
            out.append(wav)
    return out


def run(base: str, post, now: float | None = None, force: bool = False) -> dict | None:
    """uma vez por semana (ou `force`): limpa o PC e pede a limpeza da nuvem. `post(path, body)` fala com a nuvem"""
    now = now or time.time()
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    if not force and now - state.get("ultima", 0) < SEMANA_S:
        return None
    wavs = stale_wavs(_played(base), now)
    freed = sum(w.stat().st_size for w in wavs)
    for w in wavs:
        w.unlink()
    cloud = post("/api/pc/limpar", {})
    result = {"ultima": now, "wav_apagados": [w.parent.name for w in wavs], "mb_liberados": round(freed / 2**20), "nuvem": cloud.get("limpas", [])}
    STATE.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    return result


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    from . import preparador
    if sys.argv[1:] == ["--ver"]:
        wavs = stale_wavs(_played(preparador.BASE), time.time())
        print(f"{len(wavs)} WAV sairiam ({sum(w.stat().st_size for w in wavs) / 2**20:.0f} MB): {[w.parent.name for w in wavs]}")
        return
    print(run(preparador.BASE, preparador._post, force=True))


if __name__ == "__main__":
    main()
