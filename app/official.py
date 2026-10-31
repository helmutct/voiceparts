"""Achar a gravação oficial (1.2, 0.15, 1.16, 1.16b): os nomes buscam candidatos, o som decide."""
import json
import shutil
import subprocess
import urllib.parse
from pathlib import Path

import requests

from . import config, fingerprint
from .identity import clean_artist, clean_title, is_other_version, key, same_artist

MV = ("m/v", " mv", "music video", "performance", "dance practice", "teaser", "making", "reaction")


def _meta(x: dict) -> dict:
    return {"title": x["trackName"], "artist": x["artistName"], "album": x.get("collectionName", ""), "itunes_id": x.get("trackId"),
            "year": x.get("releaseDate", "")[:4], "duration": x["trackTimeMillis"] / 1000, "artwork": x.get("artworkUrl100", "")}


def itunes(query: str) -> dict | None:
    """nome, artista, álbum, ano e duração oficial da gravação"""
    items = []
    # a loja da Coreia não responde; a dos EUA tem o K-pop, e BR/JP ficam de reserva
    for country in ("US", "BR", "JP"):
        r = requests.get("https://itunes.apple.com/search", params={"term": query, "entity": "song", "limit": 10, "country": country},
                         headers={"User-Agent": config.USER_AGENT}, timeout=30)
        items = [x for x in r.json().get("results", []) if not is_other_version(x.get("trackName", ""), query)]
        if items:
            break
    return _meta(items[0]) if items else None


def itunes_track(track_id: int) -> dict | None:
    """a faixa exata que ela escolheu no card "É essa?" (1.16b)"""
    for country in ("US", "BR", "JP"):
        r = requests.get("https://itunes.apple.com/lookup", params={"id": track_id, "country": country},
                         headers={"User-Agent": config.USER_AGENT}, timeout=30)
        res = [x for x in r.json().get("results", []) if x.get("kind") == "song"]
        if res:
            return _meta(res[0])
    return None


def _ytdlp(*args: str) -> list[str]:
    out = subprocess.run(["yt-dlp", "--no-warnings", *args], capture_output=True, text=True, encoding="utf-8", timeout=300)
    return [line for line in out.stdout.splitlines() if line.strip()]


def candidates(meta: dict):
    """áudios oficiais possíveis, um de cada vez (quem usa para no primeiro confirmado):
    primeiro a aba de músicas do YouTube Music, depois "Official Audio" na busca comum"""
    q = f"{clean_artist(meta['artist'])} {clean_title(meta['title'])}"
    searches = (lambda: _ytdlp("--flat-playlist", "--playlist-end", "5", "--print", "%(id)s",
                               f"https://music.youtube.com/search?q={urllib.parse.quote(q)}#songs"),
                lambda: _ytdlp("--flat-playlist", "--print", "%(id)s", f"ytsearch5:{q} official audio"))
    seen = set()
    for search in searches:
        for vid in (line.split()[0] for line in search()):
            if vid in seen:
                continue
            seen.add(vid)
            info = _ytdlp("--skip-download", "--print", "%(.{id,title,track,channel,artists,duration,album})j", f"https://music.youtube.com/watch?v={vid}")
            if not info:
                continue
            d = json.loads(info[-1])
            name = d.get("track") or d.get("title") or ""
            if any(m in f" {name.lower()} " for m in MV) or is_other_version(name, meta["title"]):
                continue
            if abs((d.get("duration") or 0) - meta["duration"]) > 10:
                continue
            yield {**d, "name": name}


def name_rule(meta: dict, d: dict) -> bool:
    """a regra conservadora da 1.16: artista, nome e duração (±2 s) batendo"""
    name = d.get("name") or d.get("track") or d.get("title") or ""
    same = key(clean_title(name)) == key(clean_title(meta["title"])) or key(clean_title(meta["title"])) in key(name)
    artist_ok = same_artist(meta["artist"], [d.get("channel") or "", *(d.get("artists") or [])])
    return same and artist_ok and abs((d.get("duration") or 0) - meta["duration"]) <= 2


def download_audio(video_id: str, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    _ytdlp("-f", "140/bestaudio[ext=m4a]", "-o", str(path), f"https://music.youtube.com/watch?v={video_id}")
    return path


def choose(meta: dict, folder: Path, check=fingerprint.check, download=download_audio) -> tuple[dict | None, list[str]]:
    """o áudio oficial: o primeiro candidato que o som confirma; sem dados no AcoustID, a regra dos nomes"""
    log, fallback = [], None
    work = folder / "candidatos"
    for d in candidates(meta):
        path = download(d["id"], work / f"{d['id']}.m4a")
        try:
            status, detail = check(path, meta["title"], meta["artist"], meta["duration"])
        except Exception as e:  # AcoustID fora do ar: sem dados
            status, detail = "sem dados", f"AcoustID indisponível ({e})"
        log.append(f"{d['id']} ({d.get('channel')}, {d.get('duration')}s): {status} — {detail}")
        if status == "confirmada":
            chosen = {**d, "identidade": "som"}
            break
        if status == "sem dados" and fallback is None and name_rule(meta, d):
            fallback = {**d, "identidade": "nomes"}
    else:
        chosen = fallback
    if chosen:
        shutil.copy(work / f"{chosen['id']}.m4a", folder / "audio.m4a")
        _ytdlp("--skip-download", "--write-thumbnail", "--convert-thumbnails", "jpg", "-o", str(folder / "capa"),
               f"https://music.youtube.com/watch?v={chosen['id']}")
    shutil.rmtree(work, ignore_errors=True)
    return chosen, log
