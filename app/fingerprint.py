"""Identidade pelo som: impressão digital (Chromaprint) consultada no AcoustID (1.16, 1.16b).

"Não achei" não decide nada (a cobertura de K-pop é parcial); só "achei outra gravação" reprova.
"""
import json
import os
import subprocess
import time

from . import config, net
from .identity import clean_title, is_other_version, key, same_artist, same_title, scripts

# a mesma gravação tem a mesma duração; a folga é a dos metadados (segundos arredondados, silêncio nas pontas)
SAME_RECORDING_S = 3


def fingerprint(audio_path) -> tuple[int, str]:
    out = subprocess.run(["fpcalc", "-json", str(audio_path)], capture_output=True, text=True, check=True)
    d = json.loads(out.stdout)
    return int(d["duration"]), d["fingerprint"]


def lookup(audio_path) -> list[dict]:
    """as gravações do melhor resultado da impressão digital (1.42): os resultados abaixo dele são
    outras gravações parecidas (a versão japonesa com a mesma base dá 0,85). Vazio = sem dados."""
    duration, fp = fingerprint(audio_path)
    d, _ = net.get_json("AcoustID", "https://api.acoustid.org/v2/lookup", method="POST",
                        data={"client": os.environ["ACOUSTID_API_KEY"], "duration": duration, "fingerprint": fp, "meta": "recordings sources", "format": "json"})
    if d.get("status") != "ok":
        raise net.Unavailable(f"AcoustID indisponível ({d.get('error')})")
    results = d.get("results") or []
    if not results:
        return []
    best = max(results, key=lambda r: r["score"])
    return [{"score": best["score"], "title": rec["title"], "artists": [a["name"] for a in rec.get("artists", [])],
             "artist_ids": [a["id"] for a in rec.get("artists", []) if a.get("id")], "duration": rec.get("duration"), "sources": rec.get("sources") or 1}
            for rec in best.get("recordings") or [] if rec.get("title")]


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


def recording_names(audio_path, artist: str) -> tuple[list[str], list[str]]:
    """os nomes que o som revela: todos os nomes do artista desta gravação no MusicBrainz ("BOL4" →
    "볼빨간사춘기", "Bolbbalgan4") e o título da gravação ("If" → "만약에"). Os outros sites podem
    usar qualquer um (1.38, 1.45). Só artistas que são o do iTunes."""
    aliases = []
    recs = lookup(audio_path)
    for r in recs:
        for m in r.get("artist_ids", []):
            names = artist_names(m)
            if same_artist(artist, names):
                aliases += names
    titles = [r["title"] for r in winner(recs)] if recs else []
    return list(dict.fromkeys(aliases)), list(dict.fromkeys(titles))


def _same_artist(artist: str, rec: dict) -> bool:
    """pelo nome creditado ou, se não bater, pelo artista (MBID) e todos os nomes dele (1.33):
    o AcoustID credita "폴킴", o iTunes diz "Paul Kim" — o mesmo artista"""
    return same_artist(artist, rec["artists"]) or any(same_artist(artist, artist_names(m)) for m in rec.get("artist_ids", []))


def winner(recs: list[dict]) -> list[dict]:
    """a gravação mais votada do resultado: os rótulos vêm de contribuições, e os errados têm poucos
    envios ("Control" 3 × "Dynamite" 547; "Penguins" 1 × "Perfect" 5006). Mesmo título e artista somam."""
    groups = {}
    for r in recs:
        groups.setdefault((key(clean_title(r["title"])), tuple(key(a) for a in r["artists"])), []).append(r)
    return max(groups.values(), key=lambda g: sum(r.get("sources", 1) for r in g))


def check(audio_path, title: str, artist: str, duration: float | None = None) -> tuple[str, str]:
    """("confirmada" | "outra gravação" | "sem dados", detalhe): a música pedida tem que ser a vencedora
    do melhor resultado (1.42). O som dizendo o mesmo título e artista basta: a duração varia entre
    álbuns ("야야야": 233 s no iTunes, 230 s na gravação), e os tempos são conferidos depois (1.45).
    Título em outra língua, sem nome para comparar, precisa também da mesma duração."""
    recs = lookup(audio_path)
    if not recs:
        return "sem dados", "o AcoustID não conhece esta gravação"
    top = winner(recs); r = top[0]
    votes = sum(x.get("sources", 1) for x in top)
    who = f"{r['title']} — {', '.join(r['artists'])} ({r['duration']} s, {votes} envios, nota {r['score']:.2f})"
    known = [x["duration"] for x in top if x["duration"] is not None]
    fits = duration is None or not known or any(abs(d - duration) <= SAME_RECORDING_S for d in known)
    if not _same_artist(artist, r):
        return "outra gravação", f"o som é de {who}"
    if same_title(r["title"], title):
        return "confirmada", who
    if not fits:
        return "outra gravação", f"o som é de {who}"
    # título em outra língua (1.26): o MusicBrainz guarda o original ("아주 NICE"), o iTunes dá em inglês
    # ("VERY NICE"): mesmo artista e duração confirmam, se for outra escrita (dois nomes na mesma escrita são
    # duas músicas: "Perfect" não é "Penguins") e não for outra versão; a letra confere depois
    if known and duration is not None and scripts(r["title"]) != scripts(title) and not is_other_version(r["title"], title):
        return "confirmada", f"{who}; título em outra língua"
    return "outra gravação", f"o som é de {who}"
