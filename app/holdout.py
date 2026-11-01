"""Teste com músicas nunca vistas e regras congeladas (0.26).

uso: uv run python -m app.holdout
Nenhuma destas músicas foi usada para desenvolver ou ajustar o pipeline.
"""
import json
import time
from collections import Counter

from . import config, pipeline

# congelada em 01/11/2026, no commit 784d153, antes de rodar qualquer uma
HOLDOUT = [
    ("balada", "TAEYEON Fine"), ("balada", "Red Velvet Psycho"), ("balada", "Paul Kim Me After You"), ("balada", "AKMU Love Lee"),
    ("rap", "BLACKPINK Shut Down"), ("rap", "ATEEZ WONDERLAND"), ("rap", "ENHYPEN Bite Me"),
    ("b-side", "NewJeans Cookie"), ("b-side", "IVE Kitsch"), ("b-side", "aespa Spicy"), ("b-side", "TXT Sugar Rush Ride"),
    ("antiga", "TWICE FANCY"), ("antiga", "SEVENTEEN Very Nice"), ("antiga", "EXO Love Shot"), ("antiga", "SHINee Ring Ding Dong"),
    ("k-pop em inglês", "LE SSERAFIM Perfect Night"),
    ("fora do k-pop", "Taylor Swift Shake It Off"), ("fora do k-pop", "Ed Sheeran Perfect"),
    ("fora do k-pop", "YOASOBI Idol"), ("fora do k-pop", "Marília Mendonça Supera"),
]


def main():
    out = []
    for kind, q in HOLDOUT:
        t = time.time()
        try:
            rep = pipeline.run(q, video=False)
        except Exception as e:  # um erro de programa também é resultado do teste
            rep = {"situacao": "erro", "parou_em": f"{type(e).__name__}: {e}"[:120], "verificacoes": {}}
        failed = [k for k, v in rep.get("verificacoes", {}).items() if not v["passou"]]
        row = {"tipo": kind, "musica": q, "situacao": rep.get("situacao"), "parou_em": rep.get("parou_em"), "falhou": failed,
               "slug": rep.get("slug"), "s": round(time.time() - t)}
        out.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    (config.DATA / "holdout.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    c = Counter(r["situacao"] for r in out)
    print(json.dumps({"total": len(out), **c, "falhas_por_verificacao": Counter(f for r in out for f in r["falhou"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
