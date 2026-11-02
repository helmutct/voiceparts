"""Sincronia de cada frase e de cada palavra (0.20, 4.3), com as medidas das verificações."""
import numpy as np

from . import audit
from .align import Aligner


def _voice_on(voice: np.ndarray) -> np.ndarray:
    """a voz isolada está soando? (quadros de 10 ms)"""
    hop = 160
    db = 20 * np.log10(np.sqrt(np.convolve(voice ** 2, np.ones(hop) / hop, "same")[::hop]) + 1e-9)
    return db > np.percentile(db, 95) - 25


def time_problems(lines: list[dict], duration: float) -> list[str]:
    """contrato dos tempos (1.22): frases em ordem, com fim depois do início, dentro do áudio"""
    out = []
    for i, l in enumerate(lines):
        end = l.get("sungEnd", l["end"])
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


def degraded(d: dict) -> bool:
    """plano B demais para a música passar"""
    return d["palavras_sem_medida_pct"] > 20


def build(cons: dict, voice: np.ndarray, duration: float, rom_words: list[list[str]], heard, al=None) -> tuple[list[dict], dict]:
    ref, cs = cons["ref"], cons["cons"]
    texts = [t for _, t in ref]
    al = al or Aligner(voice)
    glob = al.lines(texts)

    # 1) início: o consenso, com ajuste fino pelo alinhamento quando os dois ficam a até 0,5 s
    starts = [g if g is not None and abs(g - c) <= 0.5 else c for (g, _), c in zip(glob, cs)]
    version = float(np.median([g - c for (g, _), c in zip(glob, cs) if g is not None]))

    on = _voice_on(voice)
    lines, doubts, line_conf = [], [], []
    for i, txt in enumerate(texts):
        nxt = starts[i + 1] if i + 1 < len(starts) else duration
        g0, g1 = glob[i]
        # 2) fim do canto, medido quando o alinhamento é confiável nessa frase
        trusted = g0 is not None and g1 is not None and abs(g0 - starts[i]) <= 0.5 and starts[i] < g1 <= nxt + 0.5
        line = {"start": round(starts[i], 3), "end": round(min(nxt, starts[i] + 6), 3), "text": txt,
                "rom": " ".join(rom_words[i]), "hasHangul": any("가" <= ch <= "힣" for ch in txt)}
        if trusted:
            line["sungEnd"] = round(g1, 3)
        # 3) cada palavra, só dentro da janela da frase
        words = al.words(txt, starts[i], line.get("sungEnd", line["end"]))
        wc = [c for c in al.last_conf if c is not None]
        line_conf.append(float(np.mean(wc)) if wc else None)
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
                words[k] = [wt[0], wt[1], round(min(end / 100, stop), 3)]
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
    err_m, err_u, line_far, machine_ok = [], [], set(), set()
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
            # diferença até a repetição mais próxima da palavra na frase
            same = [x for x, y in zip(l["words"], ws) if x and audit.key(y) == audit.key(w)]
            line_diffs.append(min(abs(x[0] - ts) for x in same))
        # o Whisper também erra: a frase só fica duvidosa se a maioria das palavras
        # conferidas nela discorda (mediana acima de 0,5 s), não por uma palavra só
        if line_diffs and float(np.median(line_diffs)) > 0.5:
            line_far.add(i)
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
    doubts = [(i, w + ["as máquinas não confirmam"]) for i, w in human_weak if i not in machine_ok]
    for i in sorted(line_far):
        if i not in [d[0] for d in doubts]:
            doubts.append((i, ["o Whisper ouviu a palavra em outro tempo"]))
    doubts.sort()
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
