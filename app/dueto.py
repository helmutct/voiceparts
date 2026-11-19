"""You & Me (17/11/2026): a música de um grupo vira um dueto entre duas pessoas. Ela escolhe o membro que vai ser
(VOICEPARTS) e outro para a parceira (YOU); cada um dos outros membros vai inteiro para um lado (a mesma "voz" do original
fica sempre com a mesma pessoa), na divisão que deixa os dois lados com os segundos cantados mais parecidos; ou na que
ela escolher (`com_voiceparts`: os outros membros que ela quis do lado dela). Uma frase, ou palavra, com cantores dos dois
lados, ou de "todos", é JUNTAS.

18/11/2026: um pedacinho de um lado (menos de CURTA_S) no meio do outro lado, colado dos dois lados, também vira JUNTAS:
a troca rápida de vez, às vezes no meio da frase, não dava para duas pessoas acompanharem.

A mesma conta existe em video/src/divisao.ts (o celular mostra a divisão antes de pedir, e o vídeo a desenha);
video/check/divisao.mjs confere que as duas dão o mesmo em todas as músicas.

As duas cantam tudo, então o áudio é o instrumental inteiro: o vídeo do dueto é só um render, sem corte de voz.

uso: uv run python -m app.dueto <pasta da música> <membro VOICEPARTS> <membro YOU> [--com-voiceparts a,b] [--video]
     uv run python -m app.dueto <pasta da música> --todas    (a divisão de todas as duplas, para a conferência)
"""
import itertools
import json
import sys
from pathlib import Path

import numpy as np

from . import config

VOICEPARTS, YOU, JUNTAS = "voiceparts", "you", "juntas"
JUNTA_S = 0.3          # palavras do mesmo lado separadas por menos que isso viram uma parte só
CURTA_S = 1.5          # um pedaço de um lado mais curto que isso, no meio do outro lado, vira JUNTAS
VIZINHO_S = 1.0        # ... quando está colado (menos que isso) ao outro lado, antes e depois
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


def segundos(song: dict) -> dict[str, float]:
    """os segundos que cada membro canta sozinho (palavra com tempo; sem tempo, a frase inteira dividida pelas palavras)"""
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
    """o lado de cada palavra de cada frase, já com as trocas rápidas viradas em JUNTAS"""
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
    vezes: list[list] = []   # [começo, fim, lado, palavras]
    for a, b, lado, ps in unidades:
        if vezes and vezes[-1][2] == lado and a - vezes[-1][1] < JUNTA_S:
            vezes[-1][1] = max(vezes[-1][1], b); vezes[-1][3] += ps
        else:
            vezes.append([a, b, lado, list(ps)])
    out = [list(x) for x in base]
    for j in range(1, len(vezes) - 1):
        a, b, lado, ps = vezes[j]
        antes, depois = vezes[j - 1], vezes[j + 1]
        if (lado in (VOICEPARTS, YOU) and b - a < CURTA_S and antes[2] == depois[2] and antes[2] in (VOICEPARTS, YOU) and antes[2] != lado
                and a - antes[1] < VIZINHO_S and depois[0] - b < VIZINHO_S):
            for i, k in ps:
                out[i][k] = JUNTAS
    return out


def segundos_lados(song: dict, ls: dict[str, str]) -> dict[str, float]:
    """quanto cada lado canta (as palavras de cada um, e as juntas), em segundos"""
    out = {VOICEPARTS: 0.0, YOU: 0.0, JUNTAS: 0.0}
    for l, pl in zip(song["lines"], palavras(song, ls)):
        for w, lado in zip(_tempos(l), pl):
            if lado in out:
                out[lado] += (w[1] - w[0]) if w else (_fim(l) - l["start"]) / max(1, len(pl))
    return {k: round(v, 2) for k, v in out.items()}


def partes(song: dict, ls: dict[str, str], lado: str) -> list[tuple[float, float]]:
    """os trechos (no tempo do áudio) em que só aquele lado canta, juntos quando seguidos"""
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
    import subprocess

    out = folder.resolve() / f"video-dueto-{voiceparts}_{you}.mp4"   # o render roda dentro de video/
    p = json.dumps(props(folder, voiceparts, you, ls))
    subprocess.run(["npx", "remotion", "render", "src/index.ts", "KaraokeCelular", str(out), "--codec=h264", "--hardware-acceleration=if-possible",
                    "--color-space=bt709", f"--props={p}"], cwd=config.VIDEO, check=True, capture_output=True, shell=True)   # o npx é um .cmd
    out.with_suffix(".json").write_text(json.dumps({"voiceparts": voiceparts, "you": you, "lados": ls}, ensure_ascii=False), encoding="utf-8")
    com_voz(folder, out)
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    folder = Path(sys.argv[1])
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    if "--todas" in sys.argv:
        ids = [m["id"] for m in song.get("members") or []]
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
