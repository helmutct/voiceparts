"""Os ajustes dela nunca se perdem (2.20). A nuvem é a dona do `song.json`: um ajuste feito no celular é gravado lá,
e o PC guarda a versão da nuvem em `ajustes.json`, na pasta da música. Cada vez que o pipeline refaz a música, o
que ela ajustou vai por cima do que ele calculou de novo: o atraso da letra, as frases marcadas `por_ela` e as frases
que ela marcou na "Letra errada" (`marcada`, a pergunta do "Me ajuda a conferir?"). Uma
frase dela entra no lugar da frase nova que mais se sobrepõe no tempo; se a mistura não fechar o formato (1.1), vale
a versão dela inteira.
"""
import json

from . import song as song_contract

FILE = "ajustes.json"
SONG_KEYS = ("lyrics_offset", "ajustada_em")


def _overlap(a: dict, b: dict) -> float:
    inter = min(a["end"], b["end"]) - max(a["start"], b["start"])
    return inter / max(a["end"] - a["start"], b["end"] - b["start"], 1e-6)


def merge(new: dict, hers: dict) -> tuple[dict, dict]:
    """(a música com os ajustes dela por cima, o que foi feito)"""
    out = {**new, "lines": [dict(l) for l in new["lines"]]}
    for k in SONG_KEYS:
        if k in hers:
            out[k] = hers[k]
    used, kept, lost = set(), 0, 0
    for line in (l for l in hers.get("lines", []) if l.get("por_ela")):
        best = max(((i, _overlap(line, l)) for i, l in enumerate(out["lines"]) if i not in used), key=lambda t: t[1], default=(None, 0))
        if best[0] is not None and best[1] >= 0.5:
            out["lines"][best[0]] = dict(line); used.add(best[0]); kept += 1
        else:
            lost += 1
    # 3.11: quem canta, escolhido por ela numa frase: vai para a frase nova do mesmo tempo (o resto da frase é do PC)
    for line in (l for l in hers.get("lines", []) if l.get("quem_por_ela") and not l.get("por_ela")):
        best = max(((i, _overlap(line, l)) for i, l in enumerate(out["lines"])), key=lambda t: t[1], default=(None, 0))
        if best[0] is not None and best[1] >= 0.5:
            o = out["lines"][best[0]]
            o["singers"], o["quem_por_ela"] = list(line["singers"]), True
            o.pop("wordSingers", None)
        else:
            lost += 1
    # 12/11/2026: a frase que ela marcou na "Letra errada" (e ainda não conferiu) continua marcada na versão nova: é a
    # pergunta do "Me ajuda a conferir?"; sem isso, qualquer ajuste refeito apagava a pergunta
    for line in (l for l in hers.get("lines", []) if l.get("marcada")):
        best = max(((i, _overlap(line, l)) for i, l in enumerate(out["lines"])), key=lambda t: t[1], default=(None, 0))
        if best[0] is not None and best[1] >= 0.5:
            out["lines"][best[0]]["marcada"] = True
    # "É essa a letra?" respondido (2.17): a confirmação dela vale também na versão nova
    if "ajustada_em" in hers and not hers.get("confirmar_letra"):
        out.pop("confirmar_letra", None)
    if lost or song_contract.problems(out):
        # a frase dela não tem par na versão nova, ou a mistura não fecha: vale a versão dela inteira
        return {**hers}, {"frases_dela": kept + lost, "inteira": True}
    return out, {"frases_dela": kept, "inteira": False}


def apply(folder, new: dict) -> tuple[dict, dict | None]:
    """os ajustes guardados nesta pasta por cima da música nova; sem ajustes, a música nova como veio"""
    f = folder / FILE
    if not f.exists():
        return new, None
    return merge(new, json.loads(f.read_text(encoding="utf-8")))
