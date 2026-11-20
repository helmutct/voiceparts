"""Letras sincronizadas do banco local da LRCLIB (0.27) e o consenso de cada frase (0.20)."""
import re
import sqlite3
import unicodedata

import numpy as np
import requests
from rapidfuzz import fuzz

from . import config, net
from .identity import HANGUL, KANA, is_other_version, key, latinize, nfc, same_song_name


TAG = r"\[(\d+):(\d+)(?:[.:,](\d+))?\]"  # [00:13.84], e também [00:13:84], [00:13,84] e [00:13]
INLINE = re.compile(r"<\d+:\d+(?:[.:,]\d+)?>")  # tempo por palavra, no meio do texto
BOM = "\ufeff"  # marca invisível no início do arquivo
SYMBOLS = re.compile(r"[\u2669-\u266c]")  # ♩♪♫♬: marcam trecho instrumental; a fonte do vídeo não tem


def _head(raw: str):
    return re.match(rf"\s*((?:{TAG}\s*)+)(.*)", raw)


def timed(lrc: str) -> list[tuple[float, str]]:
    """(tempo, texto) de cada frase, em ordem e na escrita original. Uma linha pode ter vários tempos:
    "[00:20.00][01:20.00] refrão" é o mesmo refrão duas vezes. Antes, só o primeiro era lido e o outro
    aparecia na letra (1.58)."""
    out = []
    for raw in (lrc or "").replace(BOM, "").splitlines():
        head = _head(raw)
        if not head:
            continue
        text = SYMBOLS.sub("", INLINE.sub("", head.group(head.lastindex))).strip()
        times = {int(a) * 60 + float(f"{b}.{c or 0}") for a, b, c in re.findall(TAG, head.group(1))}
        # "♪", "..." ou "-" sozinhos não têm o que cantar
        if any(ch.isalnum() for ch in text):
            out += [(t, text) for t in times]
    return sorted(out, key=lambda x: x[0])


def parse(lrc: str) -> list[tuple[float, str]]:
    return [(t, latinize(x)) for t, x in timed(lrc)]


def lost_lines(lrc: str) -> list[str]:
    """linhas que parecem frase e ficam de fora por não terem tempo; "[ar: artista]" e "[Refrão]" não são frases"""
    lines = (lrc or "").replace(BOM, "").splitlines()
    return [x.strip() for x in lines if x.strip() and not _head(x) and not re.fullmatch(r"\s*\[[^\]]*\]\s*", x)]


def searchable(s: str) -> str:
    """o nome como o dump guarda em `*_lower`: sem acento, sem apóstrofo, sem pontuação ("I'm" = "im",
    "Nàng Thơ Xứ Huế" = "nang tho xu hue"). O Hangul não pode ser decomposto"""
    t = unicodedata.normalize("NFKD", nfc(s).lower())
    t = unicodedata.normalize("NFC", "".join(c for c in t if not "\u0300" <= c <= "\u036f")).replace("đ", "d")
    return " ".join(re.sub(r"\W+", " ", re.sub(r"['’`´]", "", t)).replace("_", " ").split())


API = "https://lrclib.net/api/search"
# na nuvem não há o banco grande: as letras da música vêm da API, de três buscas (grupo e nome, os dois juntos como
# texto livre, só o nome), e vão para um banco na memória com a mesma estrutura do dump. As consultas são as mesmas
# nos dois lugares, então o filtro (grupo e nome pela busca de texto) também
ONLINE_SCHEMA = """create table tracks (id integer primary key, name text, artist_name text, album_name text, duration float);
create table lyrics (id integer primary key, track_id integer, synced_lyrics text, plain_lyrics text,
                     has_synced_lyrics integer, has_plain_lyrics integer, duration float);
create virtual table tracks_fts using fts5(name_lower, album_name_lower, artist_name_lower);"""
_online: dict = {}   # (grupo, nome) -> respostas da API: uma vez por música em cada processo
_session = None


def session() -> requests.Session:
    """uma conexão só com a LRCLIB para os pedidos seguidos (um de cada vez, como ela pede)"""
    global _session
    if _session is None:
        _session = requests.Session()
    return _session


def api_search(params: dict) -> list[dict]:
    """uma busca na API; com a LRCLIB fora, `net.Unavailable` (a música volta para a fila)"""
    body, _ = net.get_json("lrclib", API, params=params, session=session())
    return body if isinstance(body, list) else []


def online(artist: str, title: str) -> list[dict]:
    """as respostas das três buscas, sem letra repetida (a mesma letra vem em mais de uma busca)"""
    k = (artist, title)
    if k not in _online:
        got, seen = [], set()
        for params in ({"artist_name": artist, "track_name": title}, {"q": f"{artist} {title}"}, {"track_name": title}):
            for r in api_search(params):
                text = r.get("syncedLyrics") or r.get("plainLyrics")
                if r.get("id") and text and text not in seen:
                    seen.add(text); got.append(r)
        _online[k] = got
    return _online[k]


def _online_db(artist: str, title: str) -> sqlite3.Connection:
    """o banco na memória com as letras da API desta música; ids negativos, como os da atualização diária (2.13)"""
    db = sqlite3.connect(":memory:")
    db.executescript(ONLINE_SCHEMA)
    for r in online(artist, title):
        i = -int(r["id"])
        synced, plain = r.get("syncedLyrics"), r.get("plainLyrics")
        db.execute("insert or ignore into tracks values (?, ?, ?, ?, ?)", (i, r.get("trackName"), r.get("artistName"), r.get("albumName"), r.get("duration")))
        db.execute("insert into tracks_fts (rowid, name_lower, album_name_lower, artist_name_lower) values (?, ?, ?, ?)",
                   (i, searchable(r.get("trackName") or ""), searchable(r.get("albumName") or ""), searchable(r.get("artistName") or "")))
        db.execute("insert or ignore into lyrics values (?, ?, ?, ?, ?, ?, ?)", (i, i, synced, plain, int(bool(synced)), int(bool(plain)), r.get("duration")))
    return db


def _connections(artist: str, title: str, paths: list) -> list:
    """os bancos a consultar: na nuvem, o da API; no computador, os arquivos (abertos só para leitura)"""
    if config.preparo() == "nuvem":
        return [lambda: _online_db(artist, title)]
    return [lambda p=p: sqlite3.connect(f"file:{p}?mode=ro", uri=True) for p in paths]


def rows(artist: str, title: str) -> list[tuple[int, str, str]]:
    """(id, nome, letra) das letras sincronizadas com este grupo e nome: o banco base e as letras novas da
    atualização diária (2.13). As cópias do banco base ficam como sempre (1.23 guarda os ids); das novas, só
    as que o banco base não tem"""
    fts = f'artist_name_lower:"{searchable(artist)}" AND name_lower:"{searchable(title)}"'
    out = []
    paths = [p for p in (config.LRCLIB_DB, config.LRCLIB_DB.with_name("novas.sqlite3")) if p.exists()]
    for connect in _connections(artist, title, paths):
        db = connect()
        try:
            found = db.execute("""select l.id, t.name, l.synced_lyrics from tracks_fts f join tracks t on t.id = f.rowid
                                  join lyrics l on l.track_id = t.id where tracks_fts match ? and l.has_synced_lyrics""", (fts,)).fetchall()
        finally:
            db.close()
        known = {r[2] for r in out}
        out += [r for r in found if r[2] not in known] if out else found
    return out


def entries(artist: str, title: str, duration: float, only_ids: list[int] | None = None) -> tuple[list, dict]:
    """todas as letras sincronizadas da gravação, já sem versões erradas; com `only_ids`,
    só as letras usadas antes (1.23)"""
    got = rows(artist, title)
    korean = None
    out, ended_early, why = [], [], {"versão": 0, "kana": 0, "fim fora do áudio": 0}
    lost = {}
    if only_ids is not None:
        keep = set(only_ids); got = [r for r in got if r[0] in keep]
    for lid, name, lrc in got:
        if is_other_version(name, title) or not same_song_name(name, title):
            why["versão"] += 1; continue
        if KANA.search(lrc):
            why["kana"] += 1; continue
        lines = parse(nfc(lrc))
        if found := lost_lines(lrc):
            lost[lid] = found
        if lines and lines[-1][0] < duration - 30:
            ended_early.append((lid, lines))  # pode ser só um solo longo no fim da música
        if not lines or not (duration - 30 <= lines[-1][0] <= duration):
            why["fim fora do áudio"] += 1; continue
        out.append((lid, lines))
    # nenhuma letra chega perto do fim (Children of Bodom, 1.45): valem as que terminam antes dele; a
    # letra ainda tem que vencer as outras no áudio. Com alguma que chega, as curtas podem estar cortadas
    used_early = not out and bool(ended_early)
    if used_early:
        out = ended_early; why["fim fora do áudio"] -= len(ended_early)
    # se a maioria tem Hangul, a letra é em coreano: descartar as sem Hangul
    with_h = [e for e in out if any(HANGUL.search(t) for _, t in e[1])]
    if len(with_h) >= len(out) / 2 and with_h:
        why["sem hangul"] = len(out) - len(with_h); out = with_h
    return out, {"encontradas": len(got), "aproveitadas": len(out), "descartadas": why, "terminam_antes_do_fim": used_early, "linhas_sem_tempo": lost}


def independent(ents: list) -> list[tuple[list, list]]:
    """junta as cópias: entradas com os mesmos tempos (todas as frases a até 0,02 s) são uma
    sincronização só, reenviada (1.17). Devolve (ids do grupo, frases do representante)."""
    groups = []
    for lid, lines in ents:
        sig = [t for t, _ in lines]
        for g in groups:
            if len(g[2]) == len(sig) and max(abs(x - y) for x, y in zip(g[2], sig)) <= 0.02:
                g[0].append(lid); break
        else:
            groups.append([[lid], lines, sig])
    return [(ids, lines) for ids, lines, _ in groups]


SAME_TEXT = 85  # duas letras com o texto a pelo menos 85% iguais são a mesma letra
# 4.4: uma letra sem tempo não tem a duração do áudio dentro dela; a da faixa na LRCLIB tem que bater com o áudio
PLAIN_DURATION_S = 10
SECTION = re.compile(r"^\s*[\[(][^\])]*[\])]\s*$")   # "[Chorus]", "(Verse 2)": marca de parte, não é frase


def plain_entries(artist: str, title: str, duration: float) -> list[tuple[int, list[str]]]:
    """4.4: as letras sem tempo da gravação (só quando não há nenhuma sincronizada): (id, frases), da faixa com a
    duração do áudio, sem versões erradas"""
    fts = f'artist_name_lower:"{searchable(artist)}" AND name_lower:"{searchable(title)}"'
    db = _connections(artist, title, [config.LRCLIB_DB])[0]()
    try:
        rows = db.execute("""select l.id, t.name, t.duration, l.plain_lyrics from tracks_fts f join tracks t on t.id = f.rowid
                             join lyrics l on l.track_id = t.id where tracks_fts match ? and l.has_plain_lyrics""", (fts,)).fetchall()
    finally:
        db.close()
    out = []
    for lid, name, dur, plain in rows:
        if is_other_version(name, title) or not same_song_name(name, title) or dur is None or abs(dur - duration) > PLAIN_DURATION_S:
            continue
        if KANA.search(plain or ""):
            continue
        lines = [nfc(x).strip() for x in (plain or "").splitlines() if x.strip() and not SECTION.match(x)]
        if lines:
            out.append((lid, lines))
    return out



def other_texts(ents: list, ref_id, n: int = 2) -> list[dict]:
    """4.2: as outras letras candidatas, de texto diferente da referência: o consenso de cada grupo de letras com o
    mesmo texto, do grupo com mais sincronizações para o com menos. Só são usadas quando a referência é recusada"""
    text = {lid: key(" ".join(t for _, t in lines)) for lid, lines in ents}
    ref = text.get(ref_id)
    clusters = []
    for lid, _ in ents:
        if ref is not None and fuzz.ratio(text[lid], ref) >= SAME_TEXT:
            continue
        for c in clusters:
            if fuzz.ratio(text[lid], text[c[0]]) >= SAME_TEXT:
                c.append(lid); break
        else:
            clusters.append([lid])
    # do texto com mais sincronizações independentes para o com menos (cópias contam uma vez)
    clusters.sort(key=lambda c: len(independent([e for e in ents if e[0] in c])), reverse=True)
    return [consensus([e for e in ents if e[0] in c]) for c in clusters[:n]]


def consensus(ents: list) -> dict:
    """referência (o texto mais comum) e, para cada frase, a mediana dos tempos das versões
    independentes da mesma gravação: um voto por sincronização, não por cópia (1.17)"""
    groups = independent(ents)
    copies = len(ents) - len(groups)
    ents = [(ids[0], lines) for ids, lines in groups]
    texts = [key(" ".join(t for _, t in e[1])) for e in ents]
    sim = np.array([[fuzz.ratio(a, b) for b in texts] for a in texts])
    ref_i = int(sim.mean(1).argmax()); ref = ents[ref_i][1]

    def match(lines):
        out = []
        for t, txt in ref:
            k = key(txt)
            c = [(abs(u - t), u) for u, x in lines if abs(u - t) <= 4 and fuzz.ratio(key(x), k) >= 85]
            out.append(min(c)[1] if c else None)
        return out

    M, offs = [], []
    for _, lines in ents:
        m = match(lines)
        d = [u - t for u, (t, _) in zip(m, ref) if u is not None]
        if len(d) >= 0.6 * len(ref):
            M.append(m); offs.append(float(np.median(d)))
    center = float(np.median(offs))
    kept = [m for m, o in zip(M, offs) if abs(o - center) <= 0.6]
    cons, spread, count = [], [], []
    for i in range(len(ref)):
        ts = np.array([m[i] for m in kept if m[i] is not None])
        cons.append(float(np.median(ts)) if len(ts) else ref[i][0])
        spread.append(float(np.median(abs(ts - np.median(ts)))) if len(ts) else None)
        count.append(int(len(ts)))
    return {"ref_id": ents[ref_i][0], "ref": ref, "cons": cons, "spread": spread, "count": count,
            "same_text": float(sim[ref_i].mean()), "versions_kept": len(kept), "versions_total": len(M), "copies": copies}
