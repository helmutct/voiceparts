"""Identidade pelo som: impressão digital (Chromaprint) consultada no AcoustID (1.16, 1.16b).

"Não achei" não decide nada (a cobertura de K-pop é parcial); só "achei outra gravação" reprova.
"""
import json
import os
import subprocess

import requests

from . import config
from .identity import clean_title, key, same_artist


def fingerprint(audio_path) -> tuple[int, str]:
    out = subprocess.run(["fpcalc", "-json", str(audio_path)], capture_output=True, text=True, check=True)
    d = json.loads(out.stdout)
    return int(d["duration"]), d["fingerprint"]


def lookup(audio_path) -> list[dict]:
    """gravações com essa impressão digital: título, artistas, duração e a nota do AcoustID"""
    duration, fp = fingerprint(audio_path)
    r = requests.post("https://api.acoustid.org/v2/lookup",
                      data={"client": os.environ["ACOUSTID_API_KEY"], "duration": duration, "fingerprint": fp, "meta": "recordings", "format": "json"},
                      headers={"User-Agent": config.USER_AGENT}, timeout=60)
    d = r.json()
    if d.get("status") != "ok":
        raise RuntimeError(f"AcoustID: {d.get('error')}")
    out = []
    for res in d.get("results", []):
        for rec in res.get("recordings", []) or []:
            if rec.get("title"):
                out.append({"score": res["score"], "title": rec["title"], "artists": [a["name"] for a in rec.get("artists", [])],
                            "duration": rec.get("duration")})
    return out


def check(audio_path, title: str, artist: str, duration: float | None = None) -> tuple[str, str]:
    """("confirmada" | "outra gravação" | "sem dados", detalhe).
    Com `duration`, a gravação do AcoustID também precisa ter a duração a até 3 s (uma versão
    ao vivo pode ter o mesmo nome e o mesmo artista)."""
    recs = [r for r in lookup(audio_path) if r["score"] >= 0.8]
    if not recs:
        return "sem dados", "o AcoustID não conhece esta gravação"
    ok = [r for r in recs if key(clean_title(r["title"])) == key(clean_title(title)) and same_artist(artist, r["artists"])
          and (duration is None or r["duration"] is None or abs(r["duration"] - duration) <= 3)]
    if ok:
        return "confirmada", f"{ok[0]['title']} — {', '.join(ok[0]['artists'])} (nota {ok[0]['score']:.2f})"
    # título em outra língua (1.26): o MusicBrainz guarda o original ("아주 NICE"), o iTunes dá em
    # inglês ("VERY NICE"). Mesmo artista, mesma duração (±2 s) e nota alta confirmam; a letra e
    # a nota do alinhador continuam conferindo depois.
    if duration is not None:
        alias = [r for r in recs if r["score"] >= 0.9 and same_artist(artist, r["artists"]) and r["duration"] is not None
                 and abs(r["duration"] - duration) <= 2]
        if alias:
            r = alias[0]
            return "confirmada", f"{r['title']} — {', '.join(r['artists'])} (título em outra língua; {r['duration']} s, nota {r['score']:.2f})"
    r = recs[0]
    return "outra gravação", f"o som é de {r['title']} — {', '.join(r['artists'])} ({r['duration']} s, nota {r['score']:.2f})"
