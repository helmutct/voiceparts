"""Atualização diária da LRCLIB (2.13, era a 0.27). O banco base é o retrato de 30/10/2026; as letras enviadas
depois só existem online. Uma vez por dia, para as músicas que importam (as da biblioteca e as da fila), um
pedido de cada vez, o que vier de novo vai para um banco pequeno ao lado do grande, que nunca é alterado.

uso: uv run python -m app.lrclib_diario   (roda agora, mesmo que já tenha rodado hoje)
"""
import datetime
import sqlite3
import time

import requests

from . import config
from .lrclib import searchable

API = "https://lrclib.net/api/search"
# a LRCLIB pede um pedido de cada vez; uma pausa curta entre eles não custa nada para poucas músicas
PAUSE_S = 1.0
SCHEMA = """create table if not exists tracks (id integer primary key, name text, artist_name text, album_name text, duration float);
create table if not exists lyrics (id integer primary key, track_id integer, synced_lyrics text, has_synced_lyrics integer, gravada_em text);
create virtual table if not exists tracks_fts using fts5(name_lower, album_name_lower, artist_name_lower);
create table if not exists dia (k text primary key, v text);"""


def path():
    # ao lado do banco base: os testes que trocam o banco base trocam este junto
    return config.LRCLIB_DB.with_name("novas.sqlite3")


def _open() -> sqlite3.Connection:
    db = sqlite3.connect(path())
    db.executescript(SCHEMA)
    return db


def last_day() -> str | None:
    if not path().exists():
        return None
    with _open() as db:
        row = db.execute("select v from dia where k = 'ultima'").fetchone()
    return row[0] if row else None


def due(today: str | None = None) -> bool:
    return last_day() != (today or datetime.date.today().isoformat())


def _known(artist: str, title: str) -> set[str]:
    """as letras que já temos desta música, no banco base e no novo"""
    from .lrclib import rows
    return {lrc for _, _, lrc in rows(artist, title)}


def save(artist: str, title: str, found: list[dict]) -> int:
    """grava as letras sincronizadas que ainda não temos; os ids ficam negativos para nunca cruzar com os do banco base"""
    known = _known(artist, title)
    new = 0
    with _open() as db:
        for r in found:
            lrc = r.get("syncedLyrics")
            if not lrc or lrc in known or not r.get("id"):
                continue
            i = -int(r["id"])
            if db.execute("select 1 from tracks where id = ?", (i,)).fetchone():
                continue
            db.execute("insert into tracks values (?, ?, ?, ?, ?)", (i, r.get("trackName"), r.get("artistName"), r.get("albumName"), r.get("duration")))
            db.execute("insert into tracks_fts (rowid, name_lower, album_name_lower, artist_name_lower) values (?, ?, ?, ?)",
                       (i, searchable(r.get("trackName") or ""), searchable(r.get("albumName") or ""), searchable(r.get("artistName") or "")))
            db.execute("insert into lyrics values (?, ?, ?, 1, ?)", (i, i, lrc, datetime.datetime.now().isoformat(timespec="seconds")))
            known.add(lrc)
            new += 1
    return new


def search(artist: str, title: str) -> list[dict]:
    r = requests.get(API, params={"artist_name": artist, "track_name": title}, headers={"User-Agent": config.USER_AGENT}, timeout=30)
    r.raise_for_status()
    return r.json()


def run(songs: list[tuple[str, str]], today: str | None = None) -> dict:
    """uma passada pelas músicas; só marca o dia quando todas foram consultadas (com a LRCLIB fora, tenta mais tarde)"""
    out = {"musicas": 0, "novas": 0}
    for k, (artist, title) in enumerate(dict.fromkeys(songs)):
        if k:
            time.sleep(PAUSE_S)
        out["novas"] += save(artist, title, search(artist, title))
        out["musicas"] += 1
    with _open() as db:
        db.execute("insert or replace into dia values ('ultima', ?)", (today or datetime.date.today().isoformat(),))
    return out


def main():
    from .preparador import songs_that_matter
    print(run(songs_that_matter()))


if __name__ == "__main__":
    main()
