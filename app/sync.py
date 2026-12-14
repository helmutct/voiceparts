"""Sincronia de cada frase e de cada palavra (0.20, 4.3), com as medidas das verificações."""
import re

import numpy as np

from . import audit


def _voice_on(voice: np.ndarray) -> np.ndarray:
    """a voz isolada está soando? (quadros de 10 ms)"""
    hop = 160
    db = 20 * np.log10(np.sqrt(np.convolve(voice ** 2, np.ones(hop) / hop, "same")[::hop]) + 1e-9)
    return db > np.percentile(db, 95) - 25


def _db(voice: np.ndarray) -> np.ndarray:
    """o volume da voz isolada, em dB (quadros de 10 ms, os mesmos do `_voice_on`)"""
    return 20 * np.log10(np.sqrt(np.convolve(voice ** 2, np.ones(160) / 160, "same")[::160]) + 1e-9)


# a última palavra esticada ("kukiiii"): o alinhador marca o fim onde a consoante acaba, e a vogal continua (12/11/2026, o
# papai na Cookie: a frase sumia no meio do "kuki" de 2,7 s). Depois do fim marcado, o canto continua enquanto a voz
# soa sem pausa de 0,1 s, só se ela para antes da próxima frase (senão é canto emendado, não sustentação) e sem nenhuma
# voz nova no meio (um salto de 6 dB: ad-lib ou vocal de fundo, não a mesma vogal). Medido em 3.953 frases de 107
# músicas: 361 (9%) se estendem, mediana 0,66 s
SUSTENTA_MIN_S, SUSTENTA_SALTO_DB, SUSTENTA_FOLGA_S = 0.3, 6, 0.15


def sustained_end(on: np.ndarray, db: np.ndarray, end: float, limit: float) -> float:
    """o fim do canto com a última vogal esticada, ou o mesmo `end`"""
    a0, stop = int(end * 100), int((limit - SUSTENTA_FOLGA_S) * 100)
    t = fim = a0
    while t < stop and on[t:t + 10].any():
        t += 1
        if on[t]:
            fim = t
    if t >= stop or (fim - a0) / 100 < SUSTENTA_MIN_S:
        return end
    if any(db[k + 5] - db[k - 10:k].max() > SUSTENTA_SALTO_DB for k in range(max(a0, 10), fim - 5)):
        return end
    return round(fim / 100, 3)


def time_problems(lines: list[dict], duration: float) -> list[str]:
    """contrato dos tempos (1.22): frases em ordem, com fim depois do início, dentro do áudio"""
    out = []
    for i, l in enumerate(lines):
        end = l.get("sungEnd", l["end"])
        if re.search(r"\[\d+:\d+|<\d+:\d+", f"{l.get('text', '')} {l.get('rom') or ''}"):
            out.append(f"frase {i}: tem um tempo escrito na letra")
        if not (0 <= l["start"] < end <= duration + 0.5):
            out.append(f"frase {i}: {l['start']:.2f}-{end:.2f}s fora do áudio ou sem duração")
        if i and l["start"] < lines[i - 1]["start"] - 0.05:
            out.append(f"frase {i} começa antes da anterior")
        for w in l.get("words") or []:
            if w and not (l["start"] - 0.5 <= w[0] <= w[1] <= end + 1.5):
                out.append(f"frase {i}: palavra {w[0]:.2f}-{w[1]:.2f}s fora da frase")
                break
    return out


def degradations(lines: list[dict], counts: list[int]) -> dict:
    """cada plano B contado (1.20)"""
    words = [w for l in lines for w in l.get("words") or []]
    return {
        "palavras_sem_medida_pct": round(100 * sum(w is None for w in words) / max(1, len(words)), 1),
        "frases_sem_fim_medido_pct": round(100 * sum("sungEnd" not in l for l in lines) / max(1, len(lines)), 1),
        "frases_com_menos_de_3_versoes": sum(1 for c in counts if c < 3),
        "palavras_com_sustentacao": sum(1 for w in words if w and len(w) > 2),
    }


# o erro de início que se nota numa frase (percepção, não tirado de amostra)
TOLERANCE_S = 0.25
# o mínimo na tela para dar tempo de ler: o padrão de legendas profissionais (1.46)
MIN_ON_SCREEN_S = 5 / 6


def agrees(aligned: float | None, human: float, offset: float) -> bool:
    """o alinhamento da música inteira e o tempo das pessoas caem no mesmo lugar, descontado o
    desvio geral da própria música (as pessoas marcam um pouco antes da voz)"""
    return aligned is not None and abs(aligned - human - offset) <= TOLERANCE_S


def humans_agree(count: int, spread: float | None) -> bool:
    """duas pessoas independentes marcaram a frase no mesmo lugar: já são duas provas"""
    return count >= 2 and spread is not None and spread <= TOLERANCE_S


def on_screen(lines: list[dict], i: int) -> float:
    """quanto tempo a frase fica na tela até a próxima entrar: as mesmas contas de `showTime` em
    video/src/timing.ts (o teste da tela confere o resultado com o código do vídeo)"""
    def show(k):
        prev = lines[k - 1].get("sungEnd", lines[k - 1]["end"]) if k else float("-inf")
        return min(max(prev, lines[k]["start"] - 0.9), lines[k]["start"] - 0.18)
    return show(i + 1) - show(i)


def join_short(lines: list[dict]) -> list[dict]:
    """a frase curta demais para ler aparece junto com a seguinte, que é quem a encurta (1.46): a ordem
    de leitura não muda e cada palavra continua enchendo no seu tempo; o texto continua o das pessoas"""
    out = [dict(l) for l in lines]
    i = 0
    while i < len(out) - 1:
        if on_screen(out, i) >= MIN_ON_SCREEN_S:
            i += 1; continue
        a, b = out[i], out[i + 1]
        joined = {**b, "start": a["start"], "text": f"{a['text']} {b['text']}", "rom": f"{a['rom']} {b['rom']}",
                  **({"romWords": a["romWords"] + b["romWords"]} if "romWords" in a and "romWords" in b else {}),
                  "hasHangul": a["hasHangul"] or b["hasHangul"], "words": (a.get("words") or []) + (b.get("words") or [])}
        if a.get("duvidosa") or b.get("duvidosa"):
            # uma parte sem prova: a frase inteira no plano seguro
            joined["duvidosa"] = True; joined.pop("sungEnd", None)
            joined["words"] = [None] * len(joined["words"])
        out[i:i + 2] = [joined]
        if i:  # a frase anterior pode ficar curta com a nova entrada
            i -= 1
    return out


def split_line(lines: list[dict], i: int) -> list[dict]:
    """a frase que não cabe na tela nem com a fonte menor vira duas, no intervalo entre palavras mais
    perto do meio (1.45): cada parte fica no tempo medido, e o texto continua o das pessoas"""
    l = lines[i]
    text, rom = l["text"].split(), l.get("romWords") or l["rom"].split()
    if len(text) < 2:
        return lines
    half = len(l["text"]) / 2
    pos = [sum(len(w) + 1 for w in text[:k]) for k in range(1, len(text))]
    k = 1 + min(range(len(pos)), key=lambda j: abs(pos[j] - half))
    # a romanização pode ter outro número de palavras: corta na mesma proporção
    r = k if len(rom) == len(text) else max(1, min(len(rom) - 1, round(len(rom) * k / len(text))))
    words = l.get("words") or [None] * len(text)
    end = l.get("sungEnd", l["end"])
    at = words[k][0] if len(words) == len(text) and words[k] else round(l["start"] + (end - l["start"]) * pos[k - 1] / len(l["text"]), 3)
    a = {**l, "text": " ".join(text[:k]), "rom": " ".join(rom[:r]), "end": at, "words": words[:k],
         **({"romWords": rom[:r]} if "romWords" in l else {}),
         "hasHangul": any("가" <= c <= "힣" for c in "".join(text[:k]))}
    if "sungEnd" in l:
        a["sungEnd"] = at
    b = {**l, "start": at, "text": " ".join(text[k:]), "rom": " ".join(rom[r:]), "words": words[k:],
         **({"romWords": rom[r:]} if "romWords" in l else {}),
         "hasHangul": any("가" <= c <= "힣" for c in "".join(text[k:]))}
    return lines[:i] + [a, b] + lines[i + 1:]


# 2.17: o outro tempo de uma frase duvidosa só vira pergunta se for diferente o bastante para se ouvir
ALTERNATIVE_MIN_S = 0.3


def simplify(lines: list[dict], doubts: list[int], people: list[float], duration: float = float("inf"), machine: list | None = None) -> None:
    """a frase duvidosa sai no plano seguro (1.44): no tempo das pessoas, se couber entre as vizinhas,
    e sem medida por palavra nem fim medido, que não têm prova; o vídeo a acende inteira. O tempo que o
    alinhamento achou, se for outro e couber, fica em `alternativas`: é o "B" do "Me ajuda a conferir?" (2.17)"""
    for i in doubts:
        l = lines[i]
        before = lines[i - 1]["start"] if i else 0.0
        after = lines[i + 1]["start"] if i + 1 < len(lines) else duration
        if before <= people[i] <= after:
            l["start"] = round(people[i], 3)
        m = machine[i] if machine else None
        if m is not None and before <= m < after and abs(m - l["start"]) >= ALTERNATIVE_MIN_S:
            l["alternativas"] = [round(m, 3)]
        l["end"] = round(min(after, l["start"] + 6), 3)
        l.pop("sungEnd", None)
        l["words"] = [None] * len(l["words"])
        l["duvidosa"] = True
        if i:
            lines[i - 1]["end"] = round(min(l["start"], lines[i - 1]["start"] + 6), 3)


def rom_list(text: str, rom: list[str]) -> list[str]:
    """uma romanização por palavra do texto (1.7): sem espaço dentro (cada uma é uma palavra na tela), e a
    palavra original onde a romanização vier vazia"""
    words = text.split()
    if len(rom) != len(words):
        raise ValueError(f"romanização com {len(rom)} palavras para {len(words)}: {text!r}")
    return [r.replace(" ", "") or w for r, w in zip(rom, words)]


def plain_consensus(texts: list[str], al, ref_id, duration: float) -> dict:
    """4.4: uma letra sem tempo vira o mesmo "consenso" de uma sincronizada, com os tempos do alinhamento da música
    inteira na voz isolada. Só máquina: nenhuma frase fica confirmada sem o Whisper (`so_maquina`)"""
    glob = al.lines(texts)
    starts = [g for g, _ in glob]
    # frase que o alinhador não achou: entre as vizinhas, por igual
    known = [i for i, x in enumerate(starts) if x is not None]
    for i, x in enumerate(starts):
        if x is None:
            prev = max((k for k in known if k < i), default=None); nxt = min((k for k in known if k > i), default=None)
            a_t = starts[prev] if prev is not None else 0.0; b_t = starts[nxt] if nxt is not None else duration
            a_i = prev if prev is not None else -1; b_i = nxt if nxt is not None else len(starts)
            starts[i] = a_t + (b_t - a_t) * (i - a_i) / (b_i - a_i)
    return {"ref_id": ref_id, "ref": [(t, x) for t, x in zip(starts, texts)], "cons": starts, "spread": [None] * len(texts),
            "count": [0] * len(texts), "same_text": 100.0, "versions_kept": 0, "versions_total": 0, "copies": 0, "so_maquina": True}


def build(cons: dict, voice: np.ndarray, duration: float, rom_words: list[list[str]], heard, al=None) -> tuple[list[dict], dict]:
    ref, cs = cons["ref"], cons["cons"]
    texts = [t for _, t in ref]
    # TODO(milestone 2): `al` is the forced aligner, supplied by the caller.
    # It is None until a model-free judge exists (see app/audit.py boundary).
    glob = al.lines(texts)

    version = float(np.median([g - c for (g, _), c in zip(glob, cs) if g is not None]))
    # as pessoas sincronizaram outro envio (Lee Hi: 6,4 s de introdução): a letra inteira anda junto (1.43)
    human = cs
    if abs(version) > TOLERANCE_S:
        cs = [max(0.0, c + version) for c in cs]  # cantada logo no início: não pode começar antes do áudio
    # 1) início: o consenso, com ajuste fino pelo alinhamento quando os dois ficam a até 0,5 s
    starts = [g if g is not None and abs(g - c) <= 0.5 else c for (g, _), c in zip(glob, cs)]

    on, vol = _voice_on(voice), _db(voice)
    lines, doubts, line_conf = [], [], []
    for i, txt in enumerate(texts):
        nxt = starts[i + 1] if i + 1 < len(starts) else duration
        g0, g1 = glob[i]
        # 2) fim do canto, medido quando o alinhamento é confiável nessa frase
        trusted = g0 is not None and g1 is not None and abs(g0 - starts[i]) <= 0.5 and starts[i] < g1 <= nxt + 0.5
        rw = rom_list(txt, rom_words[i])
        line = {"start": round(starts[i], 3), "end": round(min(nxt, starts[i] + 6), 3), "text": txt,
                "rom": " ".join(rw), "romWords": rw, "hasHangul": any("가" <= ch <= "힣" for ch in txt)}
        if trusted:
            line["sungEnd"] = round(g1, 3)
        # 3) cada palavra, só dentro da janela da frase
        words = al.words(txt, starts[i], line.get("sungEnd", line["end"]))
        wc = [c for c in al.last_conf if c is not None]
        line_conf.append(float(np.mean(wc)) if wc else None)
        if "sungEnd" in line:   # a última vogal esticada; a sustentação abaixo a põe na última palavra
            line["sungEnd"] = sustained_end(on, vol, line["sungEnd"], nxt)
        # 4) sustentação: a voz continua depois do fim marcado da palavra
        for k, wt in enumerate(words):
            if not wt:
                continue
            nw = next((x for x in words[k + 1:] if x), None)
            stop = nw[0] if nw else line.get("sungEnd", line["end"])
            if stop - wt[1] >= 0.3 and on[int(wt[1] * 100):int(stop * 100)].mean() >= 0.7:
                end = int(stop * 100)
                for t in range(int(wt[1] * 100), int(stop * 100)):
                    if not on[t:t + 10].any():
                        end = t; break
                words[k] = [wt[0], wt[1], round(max(wt[1], min(end / 100, stop)), 3)]  # nunca antes do fim da palavra
        line["words"] = words
        lines.append(line)
        # 5) frase duvidosa
        why = []
        if cons["count"][i] < 3:
            why.append(f"só {cons['count'][i]} entradas")
        elif cons["spread"][i] is not None and cons["spread"][i] > 0.25:
            why.append(f"entradas discordam ({cons['spread'][i]:.2f}s)")
        if why:
            doubts.append((i, why))
    human_weak = doubts; doubts = []

    # 6) palavras: o Whisper como juiz, comparando o medido com o preenchimento uniforme
    err_m, err_u, machine_ok, first_ok = [], [], set(), set()
    for i, l in enumerate(lines):
        line_diffs = []
        ws = l["text"].split(); end = l.get("sungEnd", l["end"])
        lens = [max(1, len(w)) for w in ws]; acc = 0; uni = []
        for n in lens:
            uni.append(l["start"] + (end - l["start"]) * acc / sum(lens)); acc += n
        used = set()
        for k, w in enumerate(ws):
            if not audit.marked(w) or not l["words"][k]:
                continue
            ts = audit.find(heard, w, uni[k], l["start"] - 0.5, end + 0.5, used)
            if ts is None:
                continue
            err_m.append(abs(l["words"][k][0] - ts)); err_u.append(abs(uni[k] - ts))
            # o voto da frase: a primeira palavra conferida, onde um início errado aparece
            if not line_diffs and abs(l["words"][k][0] - ts) <= TOLERANCE_S:
                first_ok.add(i)
            # diferença até a repetição mais próxima da palavra na frase
            same = [x for x, y in zip(l["words"], ws) if x and audit.key(y) == audit.key(w)]
            line_diffs.append(min(abs(x[0] - ts) for x in same))
        # as duas máquinas concordam: as palavras medidas na janela da frase e o que o
        # Whisper ouviu ficam a até 0,25 s
        if line_diffs and float(np.median(line_diffs)) <= 0.25:
            machine_ok.add(i)
    # pessoas discordam ou são poucas: a frase só fica resolvida se as duas máquinas concordam,
    # e aí o início dela passa a ser o início medido da primeira palavra
    resolved = [i for i, _ in human_weak if i in machine_ok]
    for i in resolved:
        first = next((w for w in lines[i]["words"] if w), None)
        if first:
            lines[i]["start"] = round(first[0], 3)
    # 7) situação de cada frase (1.43): confirmada com duas provas independentes concordando: duas
    # pessoas entre si; pessoas e alinhamento da música inteira; ou a primeira palavra medida e o Whisper
    doubts = []
    for i, (g, _) in enumerate(glob):
        people = humans_agree(cons["count"][i], cons["spread"][i])
        # 4.4: letra sem tempo: o alinhamento não confere a si mesmo; só o Whisper confirma a frase
        machine = not cons.get("so_maquina") and agrees(g, human[i], version)
        if not people and not machine and i not in first_ok:
            doubts.append((i, [f"{cons['count'][i]} sincronização(ões); alinhamento e Whisper não confirmam"]))
    simplify(lines, [i for i, _ in doubts], cs, duration, [g for g, _ in glob])
    lines = join_short(lines)
    em, eu = np.array(err_m or [9.0]), np.array(err_u or [9.0])
    # precisão do próprio juiz nesta música (1.31): o Whisper contra os inícios de frase em que
    # pessoas independentes concordam (3+ versões, espalhamento ≤ 0,1 s), pela primeira palavra
    judge = []
    for i, (t0, txt) in enumerate(ref):
        first = txt.split()[0] if txt.split() else ""
        sp = cons["spread"][i]
        if cons["count"][i] >= 3 and sp is not None and sp <= 0.1 and audit.marked(first):
            ts = audit.find(heard, first, cs[i], cs[i] - 1.5, cs[i] + 1.5, set())
            if ts is not None:
                judge.append(abs(ts - cs[i]))
    metrics = {
        "versao_s": round(version, 2),
        "frases": len(lines), "frases_duvidosas": len(doubts), "pct_duvidosas": round(100 * len(doubts) / max(len(lines), 1), 1),
        "pessoas_discordam": len(human_weak), "resolvidas_pelas_maquinas": len(resolved),
        # o alinhador concorda com o texto? (1.18) letra certa ~0,14–0,19, letra errada ~0,02–0,03
        # degradações (1.20): cada plano B contado
        "degradacoes": degradations(lines, cons["count"]),
        "confianca_alinhador": round(float(np.median([c for c in line_conf if c is not None] or [0.0])), 3),
        "fim_medido": sum("sungEnd" in l for l in lines),
        "palavras_conferidas": len(err_m),
        "palavras_le_025s": round(float(np.mean(em <= 0.25)) * 100, 1),
        "palavras_uniforme_le_025s": round(float(np.mean(eu <= 0.25)) * 100, 1),
        "palavras_erro_mediano_s": round(float(np.median(em)), 3),
        "juiz_frases_referencia": len(judge),
        "juiz_le_025s": round(float(np.mean(np.array(judge) <= 0.25)) * 100, 1) if judge else None,
        "duvidas": [{"frase": i, "texto": texts[i], "por que": w} for i, w in doubts],
    }
    return lines, metrics
