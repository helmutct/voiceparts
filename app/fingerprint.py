"""Identidade pelo som: impressão digital (Chromaprint) consultada no AcoustID (1.16, 1.16b).

"Não achei" não decide nada (a cobertura de K-pop é parcial); só "achei outra gravação" reprova.
"""
import json
import os
import subprocess
import time

from . import config, net
from .identity import same_artist, same_title


def fingerprint(audio_path) -> tuple[int, str]:
    out = subprocess.run(["fpcalc", "-json", str(audio_path)], capture_output=True, text=True, check=True)
    d = json.loads(out.stdout)
    return int(d["duration"]), d["fingerprint"]


def lookup(audio_path) -> list[dict]:
    """gravações com essa impressão digital: título, artistas, duração e a nota do AcoustID"""
    duration, fp = fingerprint(audio_path)
    d, _ = net.get_json("AcoustID", "https://api.acoustid.org/v2/lookup", method="POST",
                        data={"client": os.environ["ACOUSTID_API_KEY"], "duration": duration, "fingerprint": fp, "meta": "recordings", "format": "json"})
    if d.get("status") != "ok":
        raise net.Unavailable(f"AcoustID indisponível ({d.get('error')})")
    out = []
    for res in d.get("results", []):
        for rec in res.get("recordings", []) or []:
            if rec.get("title"):
                out.append({"score": res["score"], "title": rec["title"], "artists": [a["name"] for a in rec.get("artists", [])],
                            "artist_ids": [a["id"] for a in rec.get("artists", []) if a.get("id")], "duration": rec.get("duration")})
    return out


ALIASES = config.DATA / "musicbrainz_artistas.json"


def artist_names(mbid: str) -> list[str]:
    """o nome e os outros nomes do artista no MusicBrainz ("Paul Kim", "폴킴", "김태형"), guardados"""
    cache = json.loads(ALIASES.read_text(encoding="utf-8")) if ALIASES.exists() else {}
    if mbid not in cache:
        time.sleep(1.1)  # o MusicBrainz pede no máximo 1 pedido por segundo
        d, _ = net.get_json("MusicBrainz", f"https://musicbrainz.org/ws/2/artist/{mbid}", {"inc": "aliases", "fmt": "json"})
        cache[mbid] = [d["name"], *(a["name"] for a in d.get("aliases") or [])]
        ALIASES.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    return cache[mbid]


def artist_aliases(audio_path, artist: str) -> list[str]:
    """todos os nomes do artista desta gravação no MusicBrainz ("BOL4" → "볼빨간사춘기", "Bolbbalgan4"):
    os outros sites podem chamá-lo por qualquer um (1.38). Só artistas que são o do iTunes."""
    out = []
    for r in lookup(audio_path):
        if r["score"] >= 0.8:
            for m in r.get("artist_ids", []):
                names = artist_names(m)
                if same_artist(artist, names):
                    out += names
    return list(dict.fromkeys(out))


def _same_artist(artist: str, rec: dict) -> bool:
    """pelo nome creditado ou, se não bater, pelo artista (MBID) e todos os nomes dele (1.33):
    o AcoustID credita "폴킴", o iTunes diz "Paul Kim" — o mesmo artista"""
    return same_artist(artist, rec["artists"]) or any(same_artist(artist, artist_names(m)) for m in rec.get("artist_ids", []))


def check(audio_path, title: str, artist: str, duration: float | None = None) -> tuple[str, str]:
    """("confirmada" | "outra gravação" | "sem dados", detalhe).
    Com `duration`, a gravação do AcoustID também precisa ter a duração a até 3 s (uma versão
    ao vivo pode ter o mesmo nome e o mesmo artista)."""
    recs = [r for r in lookup(audio_path) if r["score"] >= 0.8]
    if not recs:
        return "sem dados", "o AcoustID não conhece esta gravação"
    ok = [r for r in recs if same_title(r["title"], title) and _same_artist(artist, r)
          and (duration is None or r["duration"] is None or abs(r["duration"] - duration) <= 3)]
    if ok:
        return "confirmada", f"{ok[0]['title']} — {', '.join(ok[0]['artists'])} (nota {ok[0]['score']:.2f})"
    # título em outra língua (1.26): o MusicBrainz guarda o original ("아주 NICE"), o iTunes dá em
    # inglês ("VERY NICE"). Mesmo artista, mesma duração (±2 s) e nota alta confirmam; a letra e
    # a nota do alinhador continuam conferindo depois.
    if duration is not None:
        alias = [r for r in recs if r["score"] >= 0.9 and _same_artist(artist, r) and r["duration"] is not None
                 and abs(r["duration"] - duration) <= 2]
        if alias:
            r = alias[0]
            return "confirmada", f"{r['title']} — {', '.join(r['artists'])} (título em outra língua; {r['duration']} s, nota {r['score']:.2f})"
    r = recs[0]
    return "outra gravação", f"o som é de {r['title']} — {', '.join(r['artists'])} ({r['duration']} s, nota {r['score']:.2f})"
