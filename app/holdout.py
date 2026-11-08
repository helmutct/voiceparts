"""Teste com músicas nunca vistas e regras congeladas (0.26).

uso: uv run python -m app.holdout [--lote B|C|D]
Nenhuma destas músicas foi usada para desenvolver ou ajustar o pipeline.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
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
# lote C (1.45): sorteado da LRCLIB com semente fixa (20261103), sem escolha: 15 em coreano e 5 em letras
# latinas, entre as com 5+ letras sincronizadas. Teste de fumaça: acha quebras, não ajusta números.
HOLDOUT_C = [("sorteio coreano", q) for q in (
    "ASTRO Knock(널 찾아가)", "TAEYEON 만약에", "WINNER LUXURY", "SEVENTEEN Pretty U", "TREASURE MMM", "SEVENTEEN Pretty U (예쁘다)", "Whee In D-DAY",
    "Baby V.O.X 야야야", "BIGBANG We Like 2 Party", "NCT 127 Dreams Come True", "Janet Suhh Why", "Girls' Generation-Oh!GG Lil’ Touch", "다비치 거북이",
    "SUPER JUNIOR 폭풍 (Storm)", "BOYNEXTDOOR VIRAL")] + [("sorteio latino", q) for q in (
    "Noizu Summer 91 (Looking Back)", "NBSPLV Downpour", "Nine Inch Nails Closer", "Children of Bodom Shovel Knockout", "Beck Missing")]
# lote D (1.51): sorteado da LRCLIB com semente fixa (20261105), sem escolha: 15 com letra em Hangul e 5 em
# letras latinas, entre as com 5+ letras sincronizadas. Card escolhido antes de rodar, como ela escolheria (o
# normal da música; nunca ao vivo, instrumental ou remix). Só medir: nenhuma correção em cima deste lote.
HOLDOUT_D = [("sorteio coreano", q, t) for q, t in (
    ("TWICE SAY YES", 1555401617), ("PSY 챔피언", 1574482348), ("Def. BoY", 6812259215), ("Dreamcatcher JUSTICE", 1891932158),
    ("Stray Kids Side Effects", 1608249563), ("RAIN 악수", 1698695771), ("SISTAR So Cool", 455907059), ("Gyubin Really Like You", 1725079522),
    ("FIRE BOMBER PLANET DANCE", 1554831402), ("Stray Kids Walkin On Water", 1780412269), ("Kim Kwang Seok 이등병의 편지", 1501119436),
    ("Brown Eyed Girls Abracadabra", 1804699150), ("HENRY RADIO", 1644314930), ("Jaurim Vlad", 1486143563), ("Weeekly After School", 1558430433))] + [
    ("sorteio latino", q, t) for q, t in (
    ("Peter Frampton Baby I Love Your Way", 203805758), ("Adam and the Ants Kings of the Wild Frontier", 187938944),
    ("Marillion Three Boats Down from the Candy", 691334192), ("Roxette It Must Have Been Love", 976541447), ("Dusty Springfield Son of a Preacher Man", 302307353))]
LOTES = {"A": (HOLDOUT, "holdout.json"), "B": (HOLDOUT_B, "holdout_b.json"), "C": (HOLDOUT_C, "holdout_c.json"), "D": (HOLDOUT_D, "holdout_d.json")}


def python_exe() -> tuple[str, int]:
    """o Python para um processo filho, e as opções dele: sem janela (2.13, o preparador roda com pythonw): o filho
    ganha um console escondido, e o ffmpeg e o Remotion usam o dele; com pythonw no filho, cada um abria uma janela preta"""
    exe = sys.executable
    if os.path.basename(exe).lower() == "pythonw.exe":
        return os.path.join(os.path.dirname(exe), "python.exe"), subprocess.CREATE_NO_WINDOW
    return exe, 0


def run_isolated(q: str, itunes_id: int | None = None, video: bool = False, on_line=None, extra: list | None = None) -> dict:
    """uma música por processo: toda a memória (modelos, áudio) volta ao sistema entre elas.
    Com `itunes_id`, a faixa escolhida no card, o mesmo caminho do app (1.49). `on_line` recebe cada linha
    enquanto a música roda (as etapas, 2.4)"""
    exe, flags = python_exe()
    args = [exe, "-m", "app.pipeline", q] + (["--itunes-id", str(itunes_id)] if itunes_id else []) + (["--video"] if video else []) + list(extra or [])
    # os erros vão para um arquivo: as barras de progresso enchem o pipe e travariam a leitura da saída
    with tempfile.TemporaryFile() as err:
        p = subprocess.Popen(args, cwd=config.ROOT, stdout=subprocess.PIPE, stderr=err, text=True, encoding="utf-8",
                             env={**os.environ, "PYTHONIOENCODING": "utf-8"}, creationflags=flags)
        out = []
        for line in p.stdout:
            out.append(line)
            if on_line:
                on_line(line)
        p.wait()
        err.seek(0)
        stderr = err.read().decode("utf-8", "replace")
    last = [line for line in out if line.startswith("{")]
    row = json.loads(last[-1]) if last else {}
    slug = row.get("slug")
    if slug and (config.SONGS / slug / "relatorio.json").exists():
        return json.loads((config.SONGS / slug / "relatorio.json").read_text(encoding="utf-8"))
    if row.get("situacao"):  # parou antes de criar a pasta (não achou a música no iTunes): não é erro
        return {"verificacoes": {}, **row}
    # 2.12: o erro inteiro fica no registro do PC; o pedido leva só a última linha
    log = config.DATA / "logs" / "pipeline" / f"{time.strftime('%Y%m%d-%H%M%S')}-{re.sub(r'\W+', '-', q)[:60].strip('-')}.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    log.write_text(f"{' '.join(args)}\nsaída {p.returncode}\n\n{''.join(out)}\n--- erros ---\n{stderr}", encoding="utf-8")
    return {"situacao": "erro", "parou_em": (stderr.strip().splitlines() or ["sem saída"])[-1][:160], "verificacoes": {}, "registro": str(log)}


def main():
    lote = sys.argv[sys.argv.index("--lote") + 1] if "--lote" in sys.argv else "A"
    songs, result = LOTES[lote]
    out = []
    for kind, q, *track in songs:
        t = time.time()
        rep = run_isolated(q, *track)
        failed = [k for k, v in rep.get("verificacoes", {}).items() if not v["passou"]]
        row = {"tipo": kind, "musica": q, "situacao": rep.get("situacao"), "parou_em": rep.get("parou_em"), "indisponivel": rep.get("indisponivel"), "erro": (rep.get("erro") or {}).get("tipo"), "falhou": failed,
               "slug": rep.get("slug"), "s": round(time.time() - t)}
        out.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    (config.DATA / result).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    c = Counter(r["situacao"] for r in out)
    print(json.dumps({"total": len(out), **c, "falhas_por_verificacao": Counter(f for r in out for f in r["falhou"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
