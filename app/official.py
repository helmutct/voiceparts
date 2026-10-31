"""Achar a gravação oficial: dados do iTunes e áudio Topic do YouTube Music (1.2, 0.15)."""
import json
import subprocess
import urllib.parse

import requests

from . import config
from .identity import clean_artist, clean_title, is_other_version, key, same_artist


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
    if not items:
        return None
    x = items[0]
    return {"title": x["trackName"], "artist": x["artistName"], "album": x.get("collectionName", ""),
            "year": x.get("releaseDate", "")[:4], "duration": x["trackTimeMillis"] / 1000, "artwork": x.get("artworkUrl100", "")}


def _ytdlp(*args: str) -> list[str]:
    out = subprocess.run(["yt-dlp", "--no-warnings", *args], capture_output=True, text=True, encoding="utf-8", timeout=300)
    return [line for line in out.stdout.splitlines() if line.strip()]


def topic_audio(meta: dict) -> dict | None:
    """o áudio do canal Topic, conferido pelo artista, pelo nome e pela duração oficial (±2 s) (1.16)"""
    q = f"{clean_artist(meta['artist'])} {clean_title(meta['title'])}"
    url = f"https://music.youtube.com/search?q={urllib.parse.quote(q)}#songs"
    ids = [line.split()[0] for line in _ytdlp("--flat-playlist", "--playlist-end", "5", "--print", "%(id)s", url)]
    for vid in ids:
        info = _ytdlp("--skip-download", "--print", "%(.{id,title,track,channel,artists,duration,album})j", f"https://music.youtube.com/watch?v={vid}")
        if not info:
            continue
        d = json.loads(info[-1])
        name = d.get("track") or d.get("title") or ""
        same = key(clean_title(name)) == key(clean_title(meta["title"])) or key(clean_title(meta["title"])) in key(name)
        # mesmo nome e duração não bastam: um cover de outro artista também teria
        artist_ok = same_artist(meta["artist"], [d.get("channel") or "", *(d.get("artists") or [])])
        if same and artist_ok and not is_other_version(name, meta["title"]) and abs((d.get("duration") or 0) - meta["duration"]) <= 2:
            return {"id": vid, "title": name, "channel": d.get("channel"), "artists": d.get("artists"), "duration": d["duration"], "album": d.get("album")}
    return None


def download_audio(video_id: str, folder) -> str:
    folder.mkdir(parents=True, exist_ok=True)
    _ytdlp("-f", "140/bestaudio[ext=m4a]", "-o", str(folder / "audio.%(ext)s"), f"https://music.youtube.com/watch?v={video_id}")
    _ytdlp("--skip-download", "--write-thumbnail", "--convert-thumbnails", "jpg", "-o", str(folder / "capa"),
           f"https://music.youtube.com/watch?v={video_id}")
    return str(folder / "audio.m4a")
