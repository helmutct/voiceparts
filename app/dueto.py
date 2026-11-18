"""You & Me (17/11/2026): a música de um grupo vira um dueto entre duas pessoas. Ela escolhe o membro que vai ser
(VOICEPARTS) e outro para a parceira (YOU); cada um dos outros membros vai inteiro para um lado (a mesma "voz" do original
fica sempre com a mesma pessoa), na divisão que deixa os dois lados com os segundos cantados mais parecidos. Uma frase, ou palavra, com cantores dos dois lados, ou de "todos", é JUNTAS.

As duas cantam tudo, então o áudio é o instrumental inteiro: o vídeo do dueto é só um render, sem corte de voz.

uso: uv run python -m app.dueto <pasta da música> <membro VOICEPARTS> <membro YOU> [--video]
"""
import json
import sys
from pathlib import Path

import numpy as np

from . import config

VOICEPARTS, YOU, JUNTAS = "voiceparts", "you", "juntas"
JUNTA_S = 0.3          # palavras do mesmo lado separadas por menos que isso viram uma parte só
FADE_S = 0.02


def _quem(l: dict) -> list[list[str]]:
    """quem canta cada palavra da frase"""
    ws = l["text"].split()
    return [(l.get("wordSingers") or [None] * len(ws))[k] or l.get("singers") or [] for k in range(len(ws))]


def _tempos(l: dict) -> list:
    n = len(l["text"].split())
    w = l.get("words") or []
    return [w[k] if k < len(w) else None for k in range(n)]


def segundos(song: dict) -> dict[str, float]:
    """os segundos que cada membro canta sozinho (palavra com tempo; sem tempo, a frase inteira dividida pelas palavras)"""
    out: dict[str, float] = {m["id"]: 0.0 for m in song.get("members") or []}
    for l in song["lines"]:
        quem, tempos = _quem(l), _tempos(l)
        fim = l.get("sungEnd") or l["end"]
        for q, w in zip(quem, tempos):
            if len(q) == 1 and q[0] in out:
                out[q[0]] += (w[1] - w[0]) if w else (fim - l["start"]) / max(1, len(quem))
    return out


def lados(song: dict, voiceparts: str, you: str) -> dict[str, str]:
    """cada membro da música para um lado: os dois escolhidos, e os outros pelo lado com menos segundos até ali"""
    ids = [m["id"] for m in song.get("members") or []]
    if voiceparts not in ids or you not in ids or voiceparts == you:
        raise ValueError(f"precisa de dois membros diferentes da música: {voiceparts!r}, {you!r}")
    seg = segundos(song)
    resto = sorted((i for i in ids if i not in (voiceparts, you)), key=lambda i: (-seg[i], ids.index(i)))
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


def lado_de(quem: list[str], ls: dict[str, str]) -> str | None:
    """o lado de quem canta: VOICEPARTS, YOU, JUNTAS ou None (ninguém que a música conheça)"""
    if "all" in quem:
        return JUNTAS
    s = {ls[q] for q in quem if q in ls}
    return JUNTAS if len(s) > 1 else (s.pop() if s else None)


def partes(song: dict, ls: dict[str, str], lado: str) -> list[tuple[float, float]]:
    """os trechos (no tempo do áudio) em que só aquele lado canta, juntos quando seguidos"""
    off = song.get("lyrics_offset", 0) or 0
    out = []
    for l in song["lines"]:
        quem, tempos = _quem(l), _tempos(l)
        so = [lado_de(q, ls) == lado for q in quem]
        if not any(so):
            continue
        if all(so) and not any(tempos):
            out.append((l["start"], l.get("sungEnd") or l["end"]))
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


def props(folder: Path, song: dict, voiceparts: str, you: str) -> dict:
    from . import tema

    return {"folder": f"musicas/{folder.name}", "audio": "instrumental", "tema": tema.current(),
            "dueto": {"voiceparts": voiceparts, "you": you, "lados": lados(song, voiceparts, you)}}


def render(folder: Path, song: dict, voiceparts: str, you: str) -> Path:
    """o vídeo do dueto (video-dueto-<voiceparts>_<you>.mp4: os ids têm hífen, não sublinhado), com o instrumental inteiro"""
    import subprocess

    out = folder.resolve() / f"video-dueto-{voiceparts}_{you}.mp4"   # o render roda dentro de video/
    p = json.dumps(props(folder, song, voiceparts, you))
    subprocess.run(["npx", "remotion", "render", "src/index.ts", "KaraokeCelular", str(out), "--codec=h264", "--hardware-acceleration=if-possible",
                    "--color-space=bt709", f"--props={p}"], cwd=config.VIDEO, check=True, capture_output=True, shell=True)   # o npx é um .cmd
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    folder, voiceparts, you = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    ls = lados(song, voiceparts, you)
    seg = segundos(song)
    tot = {lado: round(sum(seg[m] for m, x in ls.items() if x == lado), 1) for lado in (VOICEPARTS, YOU)}
    print(json.dumps({"lados": ls, "segundos": tot}, ensure_ascii=False), flush=True)
    if "--video" in sys.argv:
        print(json.dumps({"video": str(render(folder, song, voiceparts, you))}, ensure_ascii=False))


if __name__ == "__main__":
    main()
