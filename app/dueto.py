"""You & Me (17/11/2026): a música de um grupo vira um dueto entre duas pessoas. Ela escolhe o membro que vai ser
(VOICEPARTS) e outro para a parceira (YOU); cada um dos outros membros vai inteiro para um lado (a mesma "voz" do original
fica sempre com a mesma pessoa), na divisão que deixa os dois lados com os segundos cantados mais parecidos; ou na que
ela escolher (`com_voiceparts`: os outros membros que ela quis do lado dela). Uma frase, ou palavra, com cantores dos dois
lados, ou de "todos", é JUNTAS.

18/11/2026: um pedacinho de um lado (menos de CURTA_S) no meio do outro lado, colado dos dois lados, também vira JUNTAS:
a troca rápida de vez, às vezes no meio da frase, não dava para duas pessoas acompanharem.

20/11/2026: o You & Me de qualquer música (cantor solo, banda, dupla, grupo) e uma divisão que duas pessoas conseguem
cantar, também numa música rápida:
- `vozes`: uma música sem os membros (solo, banda, ou sem o post do colorcodedlyrics) ganha duas "vozes" pelas partes da
  letra: o refrão (as frases que se repetem) é cantado junto, e as estrofes (os blocos entre as pausas) se alternam,
  cada uma com pelo menos VEZ_MINIMA_S e no máximo ESTROFE_MAXIMA_S. O song.json do karaokê não muda: as vozes só existem
  aqui, no vídeo do You & Me e no cover;
- a vez mínima, para todas: uma vez de um lado mais curta que VEZ_MINIMA_S, colada nas vizinhas (menos de VIZINHO_S
  antes e depois), não é uma vez: fica com o lado das vizinhas, quando elas são do mesmo lado, ou vira JUNTAS. Antes só
  os pedacinhos de menos de 1,5 s viravam JUNTAS, e a aespa "Supernova" tinha 15 vezes de menos de 4 s.

A mesma conta existe em video/src/divisao.ts (o celular mostra a divisão antes de pedir, e o vídeo a desenha);
video/check/divisao.mjs confere que as duas dão o mesmo em todas as músicas.

As duas cantam tudo, então o áudio é o instrumental inteiro: o vídeo do dueto é só um render, sem corte de voz.

uso: uv run python -m app.dueto <pasta da música> <membro VOICEPARTS> <membro YOU> [--com-voiceparts a,b] [--video]
     uv run python -m app.dueto <pasta da música> --todas    (a divisão de todas as duplas, para a conferência)
"""
import itertools
import json
import re
import sys
from collections import Counter
from pathlib import Path

import numpy as np

from . import config

VOICEPARTS, YOU, JUNTAS = "voiceparts", "you", "juntas"
JUNTA_S = 0.3          # palavras do mesmo lado separadas por menos que isso viram uma parte só
VEZ_MINIMA_S = 4.0     # uma vez de um lado mais curta que isso, colada nas vizinhas, não dá para duas pessoas trocarem
VIZINHO_S = 1.0        # ... "colada": menos que isso de pausa antes e depois
ESTROFE_S = 2.0        # vozes: uma pausa assim (ou mais) entre duas frases separa as estrofes
ESTROFE_MAXIMA_S = 24.0  # vozes: uma estrofe mais longa (música sem pausa) é dividida em partes
REFRAO_MAXIMO = 0.6    # vozes: se a música quase toda se repete, não há refrão junto (só as estrofes alternadas)
VOZES = ("parte-a", "parte-b")
FADE_S = 0.02


def _quem(l: dict) -> list[list[str]]:
    """quem canta cada palavra da frase"""
    ws = l["text"].split()
    return [(l.get("wordSingers") or [None] * len(ws))[k] or l.get("singers") or [] for k in range(len(ws))]


def _tempos(l: dict) -> list:
    n = len(l["text"].split())
    w = l.get("words") or []
    return [w[k] if k < len(w) else None for k in range(n)]


def _fim(l: dict) -> float:
    return l.get("sungEnd") or l["end"]


def _chave(texto: str) -> str:
    return " ".join(re.sub(r"[^\w]+", " ", texto.lower()).split())


def tem_membros(song: dict) -> bool:
    return len(song.get("members") or []) >= 2 and any(l.get("singers") or l.get("wordSingers") for l in song["lines"])


def vozes(song: dict) -> dict:
    """a música com duas vozes pelas partes da letra, quando ela não tem os membros (ou tem um só); com os membros, a
    mesma música. As frases repetidas (o refrão) são de todos; as estrofes se alternam entre parte-a e parte-b"""
    if tem_membros(song):
        return song
    lines = song["lines"]
    dur = [_fim(l) - l["start"] for l in lines]
    chaves = [_chave(l["text"]) for l in lines]
    conta = Counter(c for c in chaves if len(c.split()) >= 2)
    refrao = [conta[c] >= 2 for c in chaves]
    if sum(d for d, r in zip(dur, refrao) if r) > REFRAO_MAXIMO * (sum(dur) or 1):
        refrao = [False] * len(lines)
    # as estrofes: frases seguidas (sem refrão no meio) com pausas menores que ESTROFE_S
    blocos: list[list[int]] = []
    for i, l in enumerate(lines):
        if refrao[i]:
            continue
        if blocos and blocos[-1][-1] == i - 1 and l["start"] - _fim(lines[i - 1]) < ESTROFE_S:
            blocos[-1].append(i)
        else:
            blocos.append([i])
    # a estrofe longa demais (música sem pausa) vira partes de ~ESTROFE_MAXIMA_S, pelas frases
    partes_: list[list[int]] = []
    for b in blocos:
        atual: list[int] = []
        for i in b:
            if atual and _fim(lines[i]) - lines[atual[0]]["start"] > ESTROFE_MAXIMA_S:
                partes_.append(atual)
                atual = []
            atual.append(i)
        partes_.append(atual)
    # cada parte para o lado que cantou menos até ali (no empate, o outro: alternando), sem trocar antes de a vez ter
    # VEZ_MINIMA_S; a parte curta fica com o lado da anterior
    voz, cantado, total = 0, 0.0, [0.0, 0.0]
    quem: dict[int, list[str]] = {i: ["all"] for i, r in enumerate(refrao) if r}
    for k, parte in enumerate(partes_):
        d = _fim(lines[parte[-1]]) - lines[parte[0]]["start"]
        if k and cantado >= VEZ_MINIMA_S and d >= VEZ_MINIMA_S and total[1 - voz] <= total[voz]:
            voz, cantado = 1 - voz, 0.0
        cantado += d
        total[voz] += d
        for i in parte:
            quem[i] = [VOZES[voz]]
    novas = []
    for i, l in enumerate(lines):
        n = {k: v for k, v in l.items() if k != "wordSingers"}
        n["singers"] = quem.get(i, [VOZES[0]])
        novas.append(n)
    return {**song, "lines": novas, "members": [{"id": VOZES[0], "name": "Parte A", "color": "#ff5fa8"},
                                                  {"id": VOZES[1], "name": "Parte B", "color": "#43d6ff"}]}


def segundos(song: dict) -> dict[str, float]:
    """os segundos que cada membro canta sozinho (palavra com tempo; sem tempo, a frase inteira dividida pelas palavras)"""
    song = vozes(song)
    out: dict[str, float] = {m["id"]: 0.0 for m in song.get("members") or []}
    for l in song["lines"]:
        quem, tempos = _quem(l), _tempos(l)
        for q, w in zip(quem, tempos):
            if len(q) == 1 and q[0] in out:
                out[q[0]] += (w[1] - w[0]) if w else (_fim(l) - l["start"]) / max(1, len(quem))
    return out


def lados(song: dict, voiceparts: str, you: str, com_voiceparts: list[str] | None = None) -> dict[str, str]:
    """cada membro da música para um lado: os dois escolhidos, e os outros na divisão mais equilibrada (ou, com
    `com_voiceparts`, os que ela escolheu do lado dela, e o resto do lado da YOU)"""
    song = vozes(song)
    ids = [m["id"] for m in song.get("members") or []]
    if voiceparts not in ids or you not in ids or voiceparts == you:
        raise ValueError(f"precisa de dois membros diferentes da música: {voiceparts!r}, {you!r}")
    resto_ids = [i for i in ids if i not in (voiceparts, you)]
    if com_voiceparts is not None:
        if any(m not in resto_ids for m in com_voiceparts):
            raise ValueError(f"membro que não é dos outros: {com_voiceparts!r}")
        return {voiceparts: VOICEPARTS, you: YOU, **{m: VOICEPARTS if m in com_voiceparts else YOU for m in resto_ids}}
    seg = segundos(song)
    resto = sorted(resto_ids, key=lambda i: (-seg[i], ids.index(i)))
    if len(resto) <= 14:
        # a divisão mais equilibrada de todas (até 2^14 jeitos; um grupo de 13 tem 2^11); no empate, a primeira
        best = min(range(2 ** len(resto)), key=lambda k: abs(seg[voiceparts] - seg[you] + sum(
            seg[m] * (1 if k >> j & 1 == 0 else -1) for j, m in enumerate(resto))))
        return {voiceparts: VOICEPARTS, you: YOU, **{m: VOICEPARTS if best >> j & 1 == 0 else YOU for j, m in enumerate(resto)}}
    out, total = {voiceparts: VOICEPARTS, you: YOU}, {VOICEPARTS: seg[voiceparts], YOU: seg[you]}
    for m in resto:   # grupo enorme: o do que mais canta para o que menos, sempre para o lado com menos
        lado = VOICEPARTS if total[VOICEPARTS] <= total[YOU] else YOU
        out[m] = lado
        total[lado] += seg[m]
    return out


def divisao_padrao(song: dict, preferida: str | None = None) -> tuple[str, str, dict[str, str]]:
    """a divisão que a tela recomenda (18/11/2026): a bias (`preferida`) ou quem mais canta do lado dela, e todos os outros
    membros na divisão mais equilibrada; as fotos de cada lado (o pedido traz quais) são quem mais canta em cada lado.
    Devolve (a foto do lado dela, a foto do outro lado, o lado de cada membro)"""
    song = vozes(song)
    ids = [m["id"] for m in song.get("members") or []]
    if len(ids) < 2:
        raise ValueError("precisa de pelo menos dois membros")
    seg = segundos(song)
    topo = sorted(ids, key=lambda i: (-seg[i], ids.index(i)))
    voiceparts = preferida if preferida in ids else topo[0]
    resto = [i for i in topo if i != voiceparts]
    if len(resto) <= 14:
        best = min(range(1, 2 ** len(resto)), key=lambda k: abs(seg[voiceparts] + sum(
            seg[m] * (-1 if k >> j & 1 else 1) for j, m in enumerate(resto))))
        ls = {voiceparts: VOICEPARTS, **{m: YOU if best >> j & 1 else VOICEPARTS for j, m in enumerate(resto)}}
    else:
        ls, total = {voiceparts: VOICEPARTS, resto[0]: YOU}, {VOICEPARTS: seg[voiceparts], YOU: seg[resto[0]]}
        for m in resto[1:]:
            lado = VOICEPARTS if total[VOICEPARTS] <= total[YOU] else YOU
            ls[m] = lado
            total[lado] += seg[m]
    you = next(m for m in resto if ls[m] == YOU)
    return voiceparts, you, {i: ls[i] for i in ids}


def lado_de(quem: list[str], ls: dict[str, str]) -> str | None:
    """o lado de quem canta: VOICEPARTS, YOU, JUNTAS ou None (ninguém que a música conheça)"""
    if "all" in quem:
        return JUNTAS
    s = {ls[q] for q in quem if q in ls}
    return JUNTAS if len(s) > 1 else (s.pop() if s else None)


def palavras(song: dict, ls: dict[str, str]) -> list[list[str | None]]:
    """o lado de cada palavra de cada frase, já sem as vezes curtas demais para duas pessoas trocarem"""
    song = vozes(song)
    base = [[lado_de(q, ls) for q in _quem(l)] for l in song["lines"]]
    # as unidades no tempo: cada palavra com tempo; a frase sem tempo por palavra, inteira (se for de um lado só)
    unidades = []
    for i, l in enumerate(song["lines"]):
        tempos = _tempos(l)
        if any(tempos):
            unidades += [(w[0], w[1], base[i][k], [(i, k)]) for k, w in enumerate(tempos) if w]
        elif tempos and len(set(base[i])) == 1:
            unidades.append((l["start"], _fim(l), base[i][0], [(i, k) for k in range(len(tempos))]))
    unidades.sort(key=lambda u: u[0])
    # as vezes: o mesmo lado seguido, com pausas de menos de VIZINHO_S (quem canta não muda numa respiração)
    vezes: list[list] = []   # [começo, fim, lado, palavras]
    for a, b, lado, ps in unidades:
        if vezes and vezes[-1][2] == lado and a - vezes[-1][1] < VIZINHO_S:
            vezes[-1][1] = max(vezes[-1][1], b); vezes[-1][3] += ps
        else:
            vezes.append([a, b, lado, list(ps)])
    out = [list(x) for x in base]
    # a vez curta e colada nas duas vizinhas: fica com o lado delas (se é o mesmo) ou vira JUNTAS; da esquerda para a
    # direita, juntando com a vizinha quando fica do mesmo lado
    j = 1
    while j < len(vezes) - 1:
        a, b, lado, ps = vezes[j]
        antes, depois = vezes[j - 1], vezes[j + 1]
        if lado in (VOICEPARTS, YOU) and b - a < VEZ_MINIMA_S and a - antes[1] < VIZINHO_S and depois[0] - b < VIZINHO_S:
            novo = antes[2] if antes[2] == depois[2] and antes[2] is not None else JUNTAS
            for i, k in ps:
                out[i][k] = novo
            vezes[j][2] = novo
            if antes[2] == novo:
                antes[1] = max(antes[1], b); antes[3] += ps
                del vezes[j]
                if j < len(vezes) and vezes[j][2] == novo and vezes[j][0] - antes[1] < VIZINHO_S:
                    antes[1] = max(antes[1], vezes[j][1]); antes[3] += vezes[j][3]
                    del vezes[j]
                continue
        j += 1
    return out


def segundos_lados(song: dict, ls: dict[str, str]) -> dict[str, float]:
    """quanto cada lado canta (as palavras de cada um, e as juntas), em segundos"""
    song = vozes(song)
    out = {VOICEPARTS: 0.0, YOU: 0.0, JUNTAS: 0.0}
    for l, pl in zip(song["lines"], palavras(song, ls)):
        for w, lado in zip(_tempos(l), pl):
            if lado in out:
                out[lado] += (w[1] - w[0]) if w else (_fim(l) - l["start"]) / max(1, len(pl))
    return {k: round(v, 2) for k, v in out.items()}


def partes(song: dict, ls: dict[str, str], lado: str) -> list[tuple[float, float]]:
    """os trechos (no tempo do áudio) em que só aquele lado canta, juntos quando seguidos"""
    song = vozes(song)
    off = song.get("lyrics_offset", 0) or 0
    out = []
    for l, pl in zip(song["lines"], palavras(song, ls)):
        tempos = _tempos(l)
        so = [p == lado for p in pl]
        if not any(so):
            continue
        if all(so) and not any(tempos):
            out.append((l["start"], _fim(l)))
            continue
        out += [(w[0], w[1]) for w, s in zip(tempos, so) if s and w]
    out.sort()
    juntas: list[tuple[float, float]] = []
    for a, b in out:
        if juntas and a - juntas[-1][1] < JUNTA_S:
            juntas[-1] = (juntas[-1][0], max(juntas[-1][1], b))
        else:
            juntas.append((a, b))
    return [(a + off, b + off) for a, b in juntas]


def lados_do_video(folder: Path, song: dict, voiceparts: str, you: str) -> dict[str, str]:
    """a divisão com que o vídeo do dueto foi feito (guardada ao lado dele); sem o arquivo, a divisão equilibrada"""
    f = folder / f"video-dueto-{voiceparts}_{you}.json"
    if f.exists():
        return json.loads(f.read_text(encoding="utf-8"))["lados"]
    return lados(song, voiceparts, you)


def ganho(n: int, sr: int, parts, fade: float = FADE_S) -> np.ndarray:
    """o volume em cada amostra: 0 nas partes, subindo de volta em `fade` por fora delas (sem estalo; 3.13)"""
    t = np.arange(n) / sr
    g = np.ones(n, dtype=np.float32)
    for a, b in parts:
        lo, hi = max(0, int((a - fade) * sr)), min(n, int((b + fade) * sr) + 1)
        seg = t[lo:hi]
        d = np.maximum(a - seg, seg - b) if fade > 0 else np.where((seg >= a) & (seg <= b), -1.0, 1.0)
        g[lo:hi] = np.minimum(g[lo:hi], np.clip(d / fade if fade > 0 else d, 0, 1))
    return g


# 19/11/2026: as fotos que ela escolheu para ME e YOU (valem em todos os You & Me; o preparador as traz da nuvem antes do
# render e apaga a daqui quando ela volta à padrão). Sem elas, a foto do membro de cada lado
FOTOS_DUETO = {"voiceparts": config.ROOT / "data" / "dueto" / "me.jpg", "you": config.ROOT / "data" / "dueto" / "you.jpg"}


def fotos_do_dueto(pub: Path) -> dict[str, str]:
    """copia as fotos escolhidas para a pasta do render (dueto-me.jpg, dueto-you.jpg) e diz quais valem"""
    import shutil

    out = {}
    for lado, f in FOTOS_DUETO.items():
        dst = pub / f"dueto-{'me' if lado == VOICEPARTS else 'you'}.jpg"
        if f.exists():
            shutil.copy(f, dst)
            out[lado] = dst.name
        elif dst.exists():
            dst.unlink()
    return out


def props(folder: Path, voiceparts: str, you: str, ls: dict[str, str]) -> dict:
    from . import tema

    d = {"voiceparts": voiceparts, "you": you, "lados": ls}
    fotos = fotos_do_dueto(config.VIDEO / "public" / "musicas" / folder.name)
    if fotos:
        d["fotos"] = fotos
    return {"folder": f"musicas/{folder.name}", "audio": "instrumental", "tema": tema.current(), "dueto": d}


def com_voz(folder: Path, video: Path) -> Path | None:
    """19/11/2026: a voz guia do You & Me: o mesmo vídeo com o áudio guia (o do video-comvoz.mp4) no lugar do instrumental,
    sem render de novo (o vídeo é copiado; segundos). video-comvoz-dueto-<voiceparts>_<you>.mp4: o nome não começa com
    "video-dueto-", para a lista dos You & Me prontos não o confundir com uma dupla"""
    import subprocess

    guia = config.VIDEO / "public" / "musicas" / folder.name / "guia.m4a"
    if not guia.exists():
        return None
    out = video.with_name(video.name.replace("video-dueto-", "video-comvoz-dueto-", 1))
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-i", str(guia), "-map", "0:v", "-map", "1:a", "-c", "copy", "-shortest",
                    "-movflags", "+faststart", str(out)], check=True, capture_output=True)
    return out


def render(folder: Path, voiceparts: str, you: str, ls: dict[str, str]) -> Path:
    """o vídeo do dueto (video-dueto-<voiceparts>_<you>.mp4: os ids têm hífen, não sublinhado), com o instrumental inteiro,
    e a divisão com que ele foi feito ao lado (video-dueto-<voiceparts>_<you>.json: o celular mostra, o cover usa)"""
    from . import render as remotion

    out = folder.resolve() / f"video-dueto-{voiceparts}_{you}.mp4"   # o render roda dentro de video/
    remotion.remotion(out, props(folder, voiceparts, you, ls))   # 20/11/2026: na nuvem, em pedaços
    out.with_suffix(".json").write_text(json.dumps({"voiceparts": voiceparts, "you": you, "lados": ls}, ensure_ascii=False), encoding="utf-8")
    com_voz(folder, out)
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    folder = Path(sys.argv[1])
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    if "--todas" in sys.argv:
        ids = [m["id"] for m in vozes(song).get("members") or []]
        todas = {}
        for a, y in itertools.permutations(ids, 2):
            ls = lados(song, a, y)
            todas[f"{a}_{y}"] = {"lados": ls, "palavras": palavras(song, ls), "segundos": segundos_lados(song, ls)}
        # a divisão recomendada, sem bias e com cada membro como bias
        padrao = {}
        for pref in [None, *ids]:
            a, y, ls = divisao_padrao(song, pref)
            padrao[pref or ""] = {"voiceparts": a, "you": y, "lados": ls, "segundos": segundos_lados(song, ls)}
        print(json.dumps({**todas, "_padrao": padrao}, ensure_ascii=False))
        return
    voiceparts, you = sys.argv[2], sys.argv[3]
    com = sys.argv[sys.argv.index("--com-voiceparts") + 1] if "--com-voiceparts" in sys.argv else None
    ls = lados(song, voiceparts, you, [x for x in com.split(",") if x] if com is not None else None)
    print(json.dumps({"lados": ls, "segundos": segundos_lados(song, ls)}, ensure_ascii=False), flush=True)
    if "--video" in sys.argv:
        print(json.dumps({"video": str(render(folder, voiceparts, you, ls))}, ensure_ascii=False))


if __name__ == "__main__":
    main()
