"""O `song.json` de cada música (1.1): o pipeline grava, o vídeo lê (`video/src/timing.ts`), e os ajustes do
celular vão gravar na nuvem (2.20). Só este módulo lê e grava, e confere o formato nas duas pontas.

Formato (tempos em segundos):
  artist, title (texto), duration (> 0), lines (lista); opcionais: lyrics_offset (−30 a 30 s, 2.8), versao (texto),
    confirmar_letra (a letra só passou por regras em teste: "É essa a letra?", 2.17), ajustada_em (2.20),
    fundo ("mv": o vídeo usa o `fundo.mp4`, o MV desfocado; sem ele, a capa, 5.1) e mv_offset (onde a música começa no MV),
    members (a escalação, 3.7: id, name, color e, opcional, photo, o arquivo ao lado do song.json), fundo_letra (o fundo
    medido atrás da letra, "#rrggbb": as cores dos membros são clareadas contra ele, 3.8)
  cada linha: start, end, text, rom (a romanização da frase), hasHangul; opcionais: sungEnd (fim do canto medido),
    duvidosa (acende a frase inteira, 1.44), alternativas (outros inícios da frase duvidosa, o "B" do "Me ajuda a
    conferir?", 2.17), romWords (uma romanização por palavra, 1.7), por_ela (ajustada no celular, 2.26), aprendida
    (resolvida pelo que ela respondeu nas outras frases, 2.25), marcada (ela marcou na "Letra errada" do player e ainda
    não conferiu: vira pergunta no "Me ajuda a conferir?", 12/11/2026), dance_break (depois dela vem uma pausa de 8 s ou mais
    em que ninguém canta: o vídeo mostra "DANCE BREAK", 5.5), singers (quem canta, os ids do perfil do grupo na ordem em
    que cantam, ou ["all"] para todos, 3.6), wordSingers (quando troca no meio da frase: uma lista de ids por palavra), quem_por_ela (quem canta foi escolhido por ela
    nos Ajustes, 3.11: o pipeline não recalcula), en (a tradução em inglês da frase, do post do colorcodedlyrics que confirmou a
    letra; só nas frases com Hangul); words: um item por palavra de `text`, cada um null (sem medida) ou [início, fim] ou
    [início, fim, fim da sustentação]
  as frases seguem o contrato de tempos da `sync.time_problems` (em ordem, dentro do áudio, sem tempo na letra)
"""
import json
import os
import re
from datetime import datetime
from pathlib import Path

from . import sync

MAX_OFFSET_S = 30  # mais que isso é letra de outra versão (2.8)
ROUNDING_S = 0.01  # os tempos são arredondados em ms ou em quadros de 10 ms; abaixo disso não é erro


def _num(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def problems(song: dict) -> list[str]:
    out = []
    for k in ("artist", "title"):
        if not isinstance(song.get(k), str) or not song[k]:
            out.append(f"falta {k}")
    if not _num(song.get("duration")) or song["duration"] <= 0:
        out.append("duration inválida")
    if "lyrics_offset" in song and not (_num(song["lyrics_offset"]) and abs(song["lyrics_offset"]) <= MAX_OFFSET_S):
        out.append(f"lyrics_offset fora de ±{MAX_OFFSET_S} s")
    if song.get("fundo", "capa") not in ("mv", "capa") or ("mv_offset" in song and not _num(song["mv_offset"])):
        out.append("fundo deve ser mv ou capa, com mv_offset em segundos")
    if "fundo_letra" in song and not (isinstance(song["fundo_letra"], str) and re.fullmatch(r"#[0-9a-f]{6}", song["fundo_letra"])):
        out.append("fundo_letra precisa ser #rrggbb")
    if "members" in song and not (isinstance(song["members"], list) and song["members"] and all(
            isinstance(m, dict) and all(isinstance(m.get(k), str) and m[k] for k in ("id", "name", "color"))
            and isinstance(m.get("photo", ""), str) for m in song["members"])):
        out.append("members precisa de id, name e color em cada membro")
    lines = song.get("lines")
    if not isinstance(lines, list) or not lines:
        return out + ["sem frases"]
    shaped = True
    for i, l in enumerate(lines):
        if not (_num(l.get("start")) and _num(l.get("end")) and isinstance(l.get("text"), str) and l["text"].strip()
                and isinstance(l.get("rom"), str) and isinstance(l.get("hasHangul"), bool)):
            out.append(f"frase {i}: faltam start, end, text, rom ou hasHangul"); shaped = False; continue
        if l["end"] <= l["start"]:
            out.append(f"frase {i}: termina antes de começar")
        n = len(l["text"].split())
        words = l.get("words")
        if not isinstance(words, list) or len(words) != n:
            out.append(f"frase {i}: {len(words) if isinstance(words, list) else 'sem'} tempos de palavras para {n} palavras")
        else:
            for w in words:
                if w is not None and not (isinstance(w, list) and len(w) in (2, 3) and all(map(_num, w))
                                          and all(b >= a - ROUNDING_S for a, b in zip(w, w[1:]))):
                    out.append(f"frase {i}: palavra com tempo inválido {w}"); break
        if "romWords" in l and not (isinstance(l["romWords"], list) and len(l["romWords"]) == n and all(isinstance(r, str) and r for r in l["romWords"])):
            out.append(f"frase {i}: romWords precisa de uma romanização por palavra ({n})")
        ids = lambda x: isinstance(x, list) and x and all(isinstance(y, str) and y for y in x)
        if "singers" in l and not ids(l["singers"]):
            out.append(f"frase {i}: singers precisa ser uma lista de ids")
        if "wordSingers" in l and not (isinstance(l["wordSingers"], list) and len(l["wordSingers"]) == n and all(map(ids, l["wordSingers"]))):
            out.append(f"frase {i}: wordSingers precisa de uma lista de ids por palavra ({n})")
        if "en" in l and not (isinstance(l["en"], str) and l["en"].strip()):
            out.append(f"frase {i}: en precisa ser um texto")
        if "sungEnd" in l and not _num(l["sungEnd"]):
            out.append(f"frase {i}: sungEnd inválido")
        if "alternativas" in l and not (isinstance(l["alternativas"], list) and all(map(_num, l["alternativas"]))):
            out.append(f"frase {i}: alternativas inválidas")
    if shaped and _num(song.get("duration")):
        out += sync.time_problems(lines, song["duration"])
    return out


def load(path) -> dict:
    song = json.loads(Path(path).read_text(encoding="utf-8"))
    bad = problems(song)
    if bad:
        raise ValueError(f"{path}: " + "; ".join(bad[:5]))
    return song


def save(path, song: dict) -> None:
    """grava conferindo o formato; a versão anterior, se mudou, vai para history/ na mesma pasta (o "Desfazer")"""
    bad = problems(song)
    if bad:
        raise ValueError(f"{path}: " + "; ".join(bad[:5]))
    path = Path(path)
    text = json.dumps(song, ensure_ascii=False, indent=1)
    if path.exists():
        old = path.read_text(encoding="utf-8")
        if json.loads(old) == song:
            return
        (path.parent / "history").mkdir(exist_ok=True)
        (path.parent / "history" / f"{datetime.now():%Y%m%d-%H%M%S-%f}.json").write_text(old, encoding="utf-8")
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)   # nunca um song.json pela metade
