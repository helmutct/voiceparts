"""Regressão automática (1.24): roda o pipeline nas músicas do placar e compara com a
última versão aprovada; qualquer piora aparece antes de publicar.

uso: uv run python -m app.regression            (compara; sai com erro se algo piorou)
     uv run python -m app.regression --aceitar  (aprova o resultado atual como referência)
"""
import argparse
import json
import shutil
import sys

import numpy as np

from . import config, pipeline

# as músicas do placar: o conjunto de regressão que cada mudança precisa manter
PLACAR = ["aespa Supernova", "LE SSERAFIM UNFORGIVEN", "Stray Kids MANIAC", "NewJeans Super Shy", "STAYC ASAP"]
REF = config.DATA / "regressao"
RANK = {"pronta": 0, "quase pronta": 1, "não dá": 2}


def compare(old_song: dict, new_song: dict, old_rep: dict, new_rep: dict) -> tuple[list[str], dict]:
    """pioras (lista vazia = nada piorou) e as medidas da comparação"""
    worse = []
    if RANK.get(new_rep.get("situacao"), 2) > RANK.get(old_rep.get("situacao"), 2):
        worse.append(f"situação: {old_rep.get('situacao')} → {new_rep.get('situacao')}")
    for name, v in new_rep.get("verificacoes", {}).items():
        before = old_rep.get("verificacoes", {}).get(name)
        if before and before["passou"] and not v["passou"]:
            worse.append(f"{name} passava e agora falha: {v['detalhe'][:80]}")
    ds, dw = [], []
    old_lines = {(l["text"], k): l for k, l in enumerate(old_song.get("lines", []))}
    for k, l in enumerate(new_song.get("lines", [])):
        o = old_lines.get((l["text"], k))
        if not o:
            continue
        ds.append(abs(l["start"] - o["start"]))
        for a, b in zip(l.get("words") or [], o.get("words") or []):
            if a and b:
                dw.append(abs(a[0] - b[0]))
    same = len(ds) == len(new_song.get("lines", [])) == len(old_song.get("lines", []))
    if not same:
        worse.append(f"a letra mudou: {len(old_song.get('lines', []))} → {len(new_song.get('lines', []))} frases, {len(ds)} iguais")
    m = {"frases_iguais": len(ds),
         "inicio_mediana_s": round(float(np.median(ds)), 3) if ds else None, "inicio_max_s": round(float(max(ds)), 3) if ds else None,
         "palavra_mediana_s": round(float(np.median(dw)), 3) if dw else None, "palavra_max_s": round(float(max(dw)), 3) if dw else None}
    # mudanças de tempo grandes demais para passar sem alguém olhar
    if ds and (m["inicio_mediana_s"] > 0.1 or m["inicio_max_s"] > 1.0):
        worse.append(f"tempos das frases mudaram (mediana {m['inicio_mediana_s']}s, máx {m['inicio_max_s']}s)")
    if dw and m["palavra_mediana_s"] > 0.1:
        worse.append(f"tempos das palavras mudaram (mediana {m['palavra_mediana_s']}s)")
    return worse, m


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--aceitar", action="store_true"); a = ap.parse_args()
    any_worse = False
    for q in PLACAR:
        rep = pipeline.run(q, video=False)
        if rep["situacao"] in ("tentar depois", "erro"):
            # serviço fora do ar ou defeito do programa: não deu para conferir; nem compara nem vira referência (1.32)
            any_worse = True
            print(f"⏳ {q:24} não deu para conferir: {rep.get('indisponivel') or rep['erro']['tipo']}")
            continue
        slug = rep.get("slug"); folder = config.SONGS / slug
        ref = REF / slug
        new_song = json.loads((folder / "song.json").read_text(encoding="utf-8")) if (folder / "song.json").exists() else {}
        if a.aceitar or not (ref / "song.json").exists():
            ref.mkdir(parents=True, exist_ok=True)
            shutil.copy(folder / "song.json", ref / "song.json"); shutil.copy(folder / "relatorio.json", ref / "relatorio.json")
            print(f"✔ {q:24} {rep['situacao']:13} referência {'aprovada' if a.aceitar else 'criada'}")
            continue
        old_song = json.loads((ref / "song.json").read_text(encoding="utf-8"))
        old_rep = json.loads((ref / "relatorio.json").read_text(encoding="utf-8"))
        worse, m = compare(old_song, new_song, old_rep, rep)
        any_worse |= bool(worse)
        print(f"{'❌' if worse else '✅'} {q:24} {rep['situacao']:13} frases Δ mediana {m['inicio_mediana_s']}s / máx {m['inicio_max_s']}s; palavras Δ mediana {m['palavra_mediana_s']}s")
        for w in worse:
            print("     piorou: " + w)
    sys.exit(1 if any_worse else 0)


if __name__ == "__main__":
    main()
