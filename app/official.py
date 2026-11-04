"""Achar a gravação oficial (1.2, 0.15, 1.16, 1.16b): os nomes buscam candidatos, o som decide."""
import json
import re
import shutil
import urllib.parse
from pathlib import Path

from . import fingerprint, net
from .identity import BRACKETS, clean_artist, clean_title, is_other_version, key, nfc, same_artist, same_title, scripts, title_in, words

MV = ("m/v", " mv", "music video", "performance", "dance practice", "teaser", "making", "reaction")


def _meta(x: dict) -> dict:
    return {"title": x["trackName"], "artist": x["artistName"], "album": x.get("collectionName", ""), "itunes_id": x.get("trackId"),
            "year": x.get("releaseDate", "")[:4], "duration": x["trackTimeMillis"] / 1000, "artwork": x.get("artworkUrl100", "")}


def asked_for(x: dict, query: str) -> bool:
    return match_level(x, query) > 0


def match_level(x: dict, query: str) -> int:
    """o resultado é a música pedida ("artista música")? 2 = os dois nomes estão no pedido; 1 = um deles
    pode estar traduzido; 0 = não é. O primeiro resultado da busca pode ser outra
    música do artista ("Neverita" para "Bad Bunny Tití Me Preguntó") ou a versão de outro artista
    (canção de ninar, tributo). Os dois nomes têm que estar no pedido; um deles pode estar traduzido,
    o que só se aceita em outra escrita ("TAEYEON 만약에" é "If"; "다비치 거북이" é do DAVICHI, 1.45)."""
    title, artist = x.get("trackName", ""), x.get("artistName", "")
    query = re.sub(r"[()\[\]]", " ", nfc(query))  # "Knock(널 찾아가)": parêntese colado não é parte da palavra
    title_ok = title_in(title, query) or title_in(re.sub(BRACKETS, " ", title), query)
    q, qk = words(query), key(query)
    names = [nfc(p) for p in re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*", nfc(artist), flags=re.I) if key(p)]
    # "TOMORROW X TOGETHER" pedido como "TXT"; "LEEHI" pedido como "Lee Hi"
    acronym = lambda n: "".join(w[0] for w in re.findall(r"[A-Za-z0-9]+", n)).lower()
    found = [n for n in names if words(n) in q or (len(key(n)) >= 4 and key(n) in qk) or (len(acronym(n)) >= 2 and f" {acronym(n)} " in q)]
    if title_ok and found:
        return 2
    without = lambda name: re.sub(re.escape(name), " ", query, flags=re.I)
    if found:
        rest = scripts(without(found[0]))
        return int(bool(rest) and not rest & scripts(title))
    if title_ok:
        rest = scripts(without(re.sub(BRACKETS, " ", title).strip()))
        # "다비치" pode ser o DAVICHI; letras latinas no pedido não viram um artista em katakana (a loja
        # do Japão traduz os nomes: "Bad Bunny…" pegava "BAD!" e "Nine Inch Nails Closer", os Chainsmokers)
        return int(bool(rest) and "LATIN" not in rest and not rest & scripts(artist))
    return 0


def itunes(query: str) -> dict | None:
    """nome, artista, álbum, ano e duração oficial da gravação; None se nenhum resultado for a música pedida.
    Nome exato em qualquer loja vem antes de uma possível tradução: "Nine Inch Nails Closer" não é o
    "Closer" da loja do Japão, com o artista em katakana (1.45)"""
    translated = None
    # a loja da Coreia não responde; a dos EUA tem o K-pop, e BR/JP ficam de reserva
    for country in ("US", "BR", "JP"):
        body, _ = net.get_json("iTunes", "https://itunes.apple.com/search", {"term": query, "entity": "song", "limit": 25, "country": country})
        items = [x for x in body.get("results", []) if not is_other_version(x.get("trackName", ""), query)]
        exact = [x for x in items if match_level(x, query) == 2]
        if exact:
            return _meta(exact[0])
        translated = translated or next((x for x in items if match_level(x, query) == 1), None)
    return _meta(translated) if translated else None


def itunes_track(track_id: int) -> dict | None:
    """a faixa exata que ela escolheu no card "É essa?" (1.16b)"""
    for country in ("US", "BR", "JP"):
        body, _ = net.get_json("iTunes", "https://itunes.apple.com/lookup", {"id": track_id, "country": country})
        res = [x for x in body.get("results", []) if x.get("kind") == "song"]
        if res:
            return _meta(res[0])
    return None


def _ytdlp(*args: str) -> list[str]:
    """yt-dlp com novas tentativas; YouTube fora do ar vira `net.Unavailable`, nunca "nenhum resultado" (1.32)"""
    out = net.run("YouTube", ["yt-dlp", "--no-warnings", *args])
    return [line for line in out.stdout.splitlines() if line.strip()]


def _ytdlp_item(*args: str) -> list[str]:
    """dados de UM vídeo: se ele estiver indisponível (privado, removido), só pula o candidato"""
    try:
        return _ytdlp(*args)
    except net.Unavailable:
        return []


def looks_other(name: str, wanted: str) -> bool:
    return any(m in f" {name.lower()} " for m in MV) or is_other_version(name, wanted)


def candidates(meta: dict):
    """áudios oficiais possíveis, um de cada vez (quem usa para no primeiro confirmado):
    primeiro a aba de músicas do YouTube Music, depois "Official Audio" na busca comum; por último
    os que parecem clipe ou outra versão pelo nome (a lista de palavras não cobre toda língua, então
    só ordena; quem decide é o som, 1.42)"""
    q = f"{clean_artist(meta['artist'])} {clean_title(meta['title'])}"
    searches = (lambda: _ytdlp("--flat-playlist", "--playlist-end", "5", "--print", "%(id)s",
                               f"https://music.youtube.com/search?q={urllib.parse.quote(q)}#songs"),
                lambda: _ytdlp("--flat-playlist", "--print", "%(id)s", f"ytsearch5:{q} official audio"))
    seen, later = set(), []
    for search in searches:
        for vid in (line.split()[0] for line in search()):
            if vid in seen:
                continue
            seen.add(vid)
            info = _ytdlp_item("--skip-download", "--print", "%(.{id,title,track,channel,artists,duration,album})j", f"https://music.youtube.com/watch?v={vid}")
            if not info:
                continue
            d = json.loads(info[-1])
            name = d.get("track") or d.get("title") or ""
            # só para não baixar à toa: um vídeo muito mais longo ou mais curto não é esta gravação
            if abs((d.get("duration") or 0) - meta["duration"]) > 10:
                continue
            if looks_other(name, meta["title"]):
                later.append({**d, "name": name})
            else:
                yield {**d, "name": name}
    yield from later


def name_rule(meta: dict, d: dict) -> bool:
    """a regra conservadora da 1.16: artista, nome e duração (±2 s) batendo"""
    name = d.get("name") or d.get("track") or d.get("title") or ""
    same = same_title(name, meta["title"]) or title_in(meta["title"], name)
    artist_ok = same_artist(meta["artist"], [d.get("channel") or "", *(d.get("artists") or [])])
    return same and artist_ok and not looks_other(name, meta["title"]) and abs((d.get("duration") or 0) - meta["duration"]) <= fingerprint.SAME_RECORDING_S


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
        except net.Unavailable as e:  # AcoustID fora do ar: não decide pelo som; vale a regra dos nomes, registrada
            status, detail = "sem dados", str(e)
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
