"""Gabarito de palavras (1.59): letras marcadas palavra a palavra por pessoas, no dump da LRCLIB, e o
erro por palavra de qualquer versão do pipeline contra elas.

uso: uv run python -m app.gabarito montar          (lê o dump: data/gabarito_palavras.json)
     uv run python -m app.gabarito sortear [N]     (escolhe N músicas e a faixa no iTunes: data/gabarito_lote.json)
     uv run python -m app.gabarito medir           (compara as músicas já feitas com o gabarito)

As músicas do lote são divididas em duas partes, fixas: "medir" só serve para medir; "desenvolver" pode
ser olhada à vontade. Uma correção só vale se melhorar as duas.
"""
import difflib
import hashlib
import json
import random
import sqlite3
import statistics
import subprocess
import sys
import time

import yaml

from . import config, lyric_check, net, official
from .identity import is_other_version, key
from .song import load as load_song

GABARITO = config.DATA / "gabarito_palavras.json"
LOTE = config.DATA / "gabarito_lote.json"
MEDIDAS = config.DATA / "gabarito_medidas.json"
TOLERANCE_S = 0.25  # a mesma de sync: o que se percebe
SAME_DURATION_S = 2


def words_of(lyricsfile: str) -> list[dict]:
    """as frases com as palavras e seus tempos (s), do formato `lyricsfile` da LRCLIB"""
    d = yaml.safe_load(lyricsfile) or {}
    out = []
    for line in d.get("lines") or []:
        ws = [(str(w["text"]).strip(), w["start_ms"] / 1000) for w in line.get("words") or [] if str(w.get("text", "")).strip()]
        if ws:
            out.append({"start": line.get("start_ms", ws[0][1] * 1000) / 1000, "words": ws})
    return out


def interpolated(lines: list[dict]) -> bool:
    """palavras igualmente espaçadas na maioria das frases: tempo dividido por máquina, não marcado"""
    even = 0
    for line in lines:
        gaps = [b[1] - a[1] for a, b in zip(line["words"], line["words"][1:])]
        even += len(gaps) >= 3 and max(gaps) - min(gaps) <= 0.02
    return even > len(lines) / 2


def build() -> list[dict]:
    db = sqlite3.connect(f"file:{config.LRCLIB_DB}?mode=ro", uri=True)
    rows = db.execute("""select l.id, l.lyricsfile, t.name, t.artist_name, t.duration from lyrics l
                         join tracks t on t.id = l.track_id where l.has_word_sync = TRUE order by l.id""").fetchall()
    songs, why = {}, {"ilegível": 0, "menos de 40 palavras": 0, "tempo dividido por máquina": 0}
    for lid, lf, name, artist, duration in rows:
        try:
            lines = words_of(lf)
        except (yaml.YAMLError, KeyError, TypeError, AttributeError):
            why["ilegível"] += 1; continue
        if sum(len(x["words"]) for x in lines) < 40:
            why["menos de 40 palavras"] += 1; continue
        if interpolated(lines):
            why["tempo dividido por máquina"] += 1; continue
        # a mesma música marcada de novo: fica a última versão
        songs[(key(artist), key(name), round(duration or 0))] = {"lrclib_id": lid, "artist": artist, "title": name, "duration": duration, "lines": lines}
    out = list(songs.values())
    GABARITO.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"{len(rows)} letras com tempo por palavra; {len(out)} músicas no gabarito; descartadas: {why}")
    return out


def part(lrclib_id: int) -> str:
    return "medir" if int(hashlib.sha1(str(lrclib_id).encode()).hexdigest(), 16) % 2 else "desenvolver"


def pick(n: int, seed: int = 20261106) -> list[dict]:
    """n músicas sorteadas, uma por artista, com a faixa do iTunes da mesma duração (o card do app)"""
    gab = json.loads(GABARITO.read_text(encoding="utf-8"))
    rng = random.Random(seed); rng.shuffle(gab)
    out, artists = [], set()
    for g in gab:
        if len(out) == n:
            break
        if key(g["artist"]) in artists or not g.get("duration"):
            continue
        # só escritas que o alinhador lê; japonês e as outras dariam "não dá", sem palavra para medir
        if lyric_check.script([w for line in g["lines"] for w, _ in line["words"]]) not in ("LATIN", "HANGUL"):
            continue
        q = f"{g['artist']} {g['title']}"
        body, _ = net.get_json("iTunes", "https://itunes.apple.com/search", {"term": q, "entity": "song", "limit": 25, "country": "US"})
        time.sleep(3)  # o iTunes limita a uns 20 pedidos por minuto
        # a mesma regra da busca do app: ao vivo e remix só se pedidos. O gabarito pode ser de uma gravação ao
        # vivo com o nome simples ("Alive", 373 s): só a mesma duração numa faixa sem "ao vivo" serve
        hit = next((x for x in body.get("results", []) if official.asked_for(x, q) and not is_other_version(x.get("trackName", ""), q)
                    and abs(x.get("trackTimeMillis", 0) / 1000 - g["duration"]) <= SAME_DURATION_S), None)
        if hit:
            artists.add(key(g["artist"]))
            out.append({"lrclib_id": g["lrclib_id"], "pedido": q, "itunes_id": hit["trackId"], "parte": part(g["lrclib_id"])})
            print(f"{len(out):2} {out[-1]['parte']:11} {q[:60]}", flush=True)
    LOTE.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


def compare(gab_lines: list[dict], song_lines: list[dict]) -> list[tuple[float, float, bool]]:
    """(tempo no gabarito, tempo no pipeline, é a primeira palavra da frase do gabarito) de cada palavra igual,
    na ordem; palavras diferentes ou sem tempo ficam de fora"""
    g = [(key(w), t, i == 0) for line in gab_lines for i, (w, t) in enumerate(line["words"])]
    s = []
    for line in song_lines:
        for w, t in zip(line["text"].split(), line.get("words") or []):
            s.append((key(w), t[0] if t else None))
    g = [x for x in g if x[0]]; s = [x for x in s if x[0]]
    sm = difflib.SequenceMatcher(None, [x[0] for x in g], [x[0] for x in s], autojunk=False)
    out = []
    for a, b, size in sm.get_matching_blocks():
        for k in range(size):
            if s[b + k][1] is not None:
                out.append((g[a + k][1], s[b + k][1], g[a + k][2]))
    return out


def shifted(pairs: list[tuple[float, float, bool]]) -> tuple[float, list[tuple[float, bool]]]:
    """erro de cada palavra, descontado o desvio geral da música (a letra do gabarito pode vir de um
    arquivo deslocado). O desvio é de cada música: somar músicas antes de descontar inflava o erro"""
    shift = statistics.median(s - g for g, s, _ in pairs)
    return shift, [(abs(s - g - shift), first) for g, s, first in pairs]


def errors(pairs: list[tuple[float, float, bool]] | None = None, e: list[tuple[float, bool]] | None = None) -> dict:
    """a primeira palavra da frase separada das outras, que são as que 1.59–1.61 querem medir"""
    shift = None
    if pairs:
        shift, e = shifted(pairs)
    if not e:
        return {}
    pct = lambda xs: round(100 * sum(x <= TOLERANCE_S for x in xs) / len(xs), 1) if xs else None
    inner, first = [x for x, f in e if not f], [x for x, f in e if f]
    return {"palavras": len(e), **({"desvio_geral_s": round(shift, 2)} if shift is not None else {}), "ate_025s": pct([x for x, _ in e]),
            "primeira_ate_025s": pct(first), "dentro_ate_025s": pct(inner),
            "dentro_mediana_s": round(statistics.median(inner), 3) if inner else None,
            "dentro_acima_1s": round(100 * sum(x > 1 for x in inner) / len(inner), 1) if inner else None}


def measure() -> dict:
    gab = {g["lrclib_id"]: g for g in json.loads(GABARITO.read_text(encoding="utf-8"))}
    lote = json.loads(LOTE.read_text(encoding="utf-8"))
    by_itunes = {}
    for f in config.SONGS.glob("*/relatorio.json"):
        rep = json.loads(f.read_text(encoding="utf-8"))
        if (f.parent / "song.json").exists():
            by_itunes[(rep.get("musica") or {}).get("itunes_id")] = (f.parent, rep)
    parts = {"medir": [], "desenvolver": []}
    for item in lote:
        folder, rep = by_itunes.get(item["itunes_id"], (None, None))
        if not folder:
            continue
        song = load_song(folder / "song.json")
        pairs = compare(gab[item["lrclib_id"]]["lines"], song["lines"])
        r = errors(pairs)
        print(f"{item['parte']:11} {folder.name[:34]:34} {rep['situacao']:13} {r}")
        if pairs:
            parts[item["parte"]].append(shifted(pairs)[1])
    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=config.ROOT, capture_output=True, text=True).stdout.strip()
    total = {"commit": commit, "quando": time.strftime("%Y-%m-%dT%H:%M:%S")}
    for name, ps in parts.items():
        # cada música pesa igual no total? Não: cada palavra. Música longa pesa mais, e isso é o que ela canta
        total[name] = {"musicas": len(ps), **errors(e=[x for p in ps for x in p])} if ps else {}
        print(f"\n{name}: {total[name]}")
    old = json.loads(MEDIDAS.read_text(encoding="utf-8")) if MEDIDAS.exists() else []
    MEDIDAS.write_text(json.dumps(old + [total], ensure_ascii=False, indent=1), encoding="utf-8")
    return total


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "montar":
        build()
    elif cmd == "sortear":
        pick(int(sys.argv[2]) if len(sys.argv) > 2 else 30)
    elif cmd == "medir":
        measure()
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
