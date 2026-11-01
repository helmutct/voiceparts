"""Teste com músicas nunca vistas e regras congeladas (0.26).

uso: uv run python -m app.holdout [--lote B]
Nenhuma destas músicas foi usada para desenvolver ou ajustar o pipeline.
"""
import json
import subprocess
import sys
import time
from collections import Counter

from . import config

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

# lote B: congelado em 01/11/2026, no commit 2d3ac41 (depois das correções 1.25–1.34), antes de
# rodar qualquer uma; prova que as correções do lote A não foram ajuste só para ele
HOLDOUT_B = [
    ("balada", "IU Love wins all"), ("balada", "BTS Spring Day"), ("balada", "Lee Hi Breathe"), ("balada", "BOL4 Some"),
    ("rap", "Stray Kids God's Menu"), ("rap", "BIGBANG Fantastic Baby"), ("rap", "(G)I-DLE TOMBOY"), ("rap", "ITZY WANNABE"),
    ("b-side", "NewJeans ETA"), ("b-side", "aespa Drama"), ("b-side", "IVE Off The Record"), ("b-side", "LE SSERAFIM EASY"),
    ("antiga", "Girls' Generation Gee"), ("antiga", "Wonder Girls Tell Me"), ("antiga", "2NE1 I Am The Best"), ("antiga", "BTS DNA"),
    ("k-pop em inglês", "BTS Dynamite"),
    ("fora do k-pop", "Olivia Rodrigo drivers license"), ("fora do k-pop", "Anitta Envolver"), ("fora do k-pop", "Bad Bunny Tití Me Preguntó"),
]
LOTES = {"A": (HOLDOUT, "holdout.json"), "B": (HOLDOUT_B, "holdout_b.json")}


def run_isolated(q: str) -> dict:
    """uma música por processo: toda a memória (modelos, áudio) volta ao sistema entre elas"""
    p = subprocess.run([sys.executable, "-m", "app.pipeline", q], cwd=config.ROOT, capture_output=True, text=True, encoding="utf-8")
    last = [line for line in p.stdout.splitlines() if line.startswith("{")]
    slug = json.loads(last[-1]).get("slug") if last else None
    if slug and (config.SONGS / slug / "relatorio.json").exists():
        return json.loads((config.SONGS / slug / "relatorio.json").read_text(encoding="utf-8"))
    return {"situacao": "erro", "parou_em": (p.stderr.strip().splitlines() or ["sem saída"])[-1][:160], "verificacoes": {}}


def main():
    lote = sys.argv[sys.argv.index("--lote") + 1] if "--lote" in sys.argv else "A"
    songs, result = LOTES[lote]
    out = []
    for kind, q in songs:
        t = time.time()
        rep = run_isolated(q)
        failed = [k for k, v in rep.get("verificacoes", {}).items() if not v["passou"]]
        row = {"tipo": kind, "musica": q, "situacao": rep.get("situacao"), "parou_em": rep.get("parou_em"), "indisponivel": rep.get("indisponivel"), "falhou": failed,
               "slug": rep.get("slug"), "s": round(time.time() - t)}
        out.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    (config.DATA / result).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    c = Counter(r["situacao"] for r in out)
    print(json.dumps({"total": len(out), **c, "falhas_por_verificacao": Counter(f for r in out for f in r["falhou"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
