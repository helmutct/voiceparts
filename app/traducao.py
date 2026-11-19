"""A tradução em inglês de cada frase (`lines[i].en`), pelo bloco "Translation" do post do colorcodedlyrics que
confirmou a letra. O post quebra as linhas de outro jeito que a LRCLIB: uma frase da música pode ser uma linha do post,
parte de uma linha ou duas/três linhas seguidas; os ad-libs entre parênteses mudam ("(뭐지?)") e os refrões se repetem.
As linhas do bloco Hangul e do Translation andam juntas (o mesmo número de linhas), então casar o Hangul dá a tradução.

  uv run python -m app.traducao <pasta> [<pasta>…]   (ou --todas): põe `en` num song.json já pronto
"""
import json
import re
import shutil
import sys
import time

from rapidfuzz import fuzz

from . import ccl, config
from .identity import key, nfc
from .song import load as load_song, save as save_song

MAX_JUNTAS = 3         # uma frase da música = até 3 linhas seguidas do post
NOTA_INTEIRA = 80      # semelhança mínima da frase com o trecho inteiro
NOTA_PARTE = 90        # semelhança mínima da frase com um pedaço do trecho (partial_ratio é mais generoso)
FOLGA = 3              # notas a até 3 pontos da melhor contam como empate: vale a ordem da música
MIN_PARTE = 4          # parte com menos de 4 letras casa com qualquer coisa
USO_MIN = 0.2          # uma linha do post entra na parte se o pedaço casado cobre 20% dela

_UNIDADES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
_DEZENAS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def _numero(m) -> str:
    """"19" → "nineteen": a LRCLIB escreve o número, o post às vezes por extenso ("19's kitsch")"""
    n = int(m.group(0))
    if n < 20:
        return _UNIDADES[n]
    return _DEZENAS[n // 10] + ("" if n % 10 == 0 else _UNIDADES[n % 10]) if n < 100 else m.group(0)


def _variantes(s: str) -> set[str]:
    """o texto só com letras e números, com e sem os ad-libs entre parênteses; "U" = "you" e números por extenso"""
    t = re.sub(r"\d+", _numero, nfc(s))
    t = re.sub(r"\b[Uu]\b", "you", t)
    return {v for v in (key(t), key(re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", t))) if v}


def _juntas(partes: list[set[str]]) -> list[tuple[str, list[int]]]:
    """as combinações das variantes de linhas seguidas: (texto junto, onde cada linha termina nele)"""
    out = [("", [])]
    for opts in partes:
        out = [(t + o, ends + [len(t + o)]) for t, ends in out for o in (opts or {""})]
    return out


def _nota(frase: set[str], juntas, j: int) -> tuple[float, int, int, bool] | None:
    """a melhor forma de a frase casar com o trecho que começa na linha j do post: (nota, primeira linha, linha depois
    da última, termina no meio da última). Inteira: a frase é o trecho todo. Parte: a frase é um pedaço do trecho, e
    valem só as linhas que o pedaço casado cobre (a tradução de uma linha que a frase nem toca não entra)."""
    best = None
    for a in frase:
        for b, ends in juntas:
            r = fuzz.ratio(a, b)
            if r >= NOTA_INTEIRA and (best is None or r > best[0]):
                best = (r, j, j + len(ends), False)
            if MIN_PARTE <= len(a) < len(b):
                al = fuzz.partial_ratio_alignment(a, b)
                if al.score < NOTA_PARTE:
                    continue
                usadas, inicio = [], 0
                for n, fim in enumerate(ends):
                    cobre = min(fim, al.dest_end) - max(inicio, al.dest_start)
                    if fim > inicio and cobre >= max(2, USO_MIN * (fim - inicio)):
                        usadas.append((n, cobre < fim - inicio and al.dest_end < fim))
                    inicio = fim
                # o pedaço casado toca todas as linhas do trecho (senão, o trecho menor é que vale); numa linha só, a
                # frase precisa ser ao menos 1/4 dela ("좀" casa dentro de qualquer coisa)
                if not usadas or usadas[0][0] != 0 or len(usadas) != len(ends):
                    continue
                if len(ends) == 1 and len(a) < 0.25 * len(b):
                    continue
                nota = al.score - 1   # a parte vale um pouco menos que um inteiro de mesma nota (desempate)
                if best is None or nota > best[0]:
                    best = (nota, j, j + len(ends), usadas[-1][1])
    return best


def alinhar(lines: list[dict], hangul: list[str], translation: list[str]) -> dict[int, str]:
    """índice da frase da música → tradução (as de linhas juntas do post, unidas por espaço). Só frases com Hangul.
    Segue a ordem da música com um cursor (onde terminou o último trecho usado): entre as notas quase iguais à melhor,
    vale a que começa no cursor ou logo depois; se nenhuma vem depois, a mais perto antes (refrão repetido, post que não
    repete). Duas frases seguidas que são metades da mesma linha do post recebem as duas a tradução inteira da linha:
    embaixo de cada metade aparece o sentido da linha toda, em vez de uma metade sem nada."""
    if len(hangul) != len(translation):
        raise ValueError(f"o post tem {len(hangul)} linhas em Hangul e {len(translation)} na tradução")
    var = [_variantes(h) for h in hangul]
    trechos = [(j, _juntas(var[j:j + k])) for j in range(len(hangul)) for k in range(1, MAX_JUNTAS + 1) if j + k <= len(hangul)]
    out, cursor = {}, 0
    for i, l in enumerate(lines):
        if not l.get("hasHangul"):
            continue
        frase = _variantes(l["text"])
        notas = {}
        for j, juntas in trechos:
            x = _nota(frase, juntas, j)
            if x and x[0] > notas.get((x[1], x[2]), (0,))[0]:
                notas[(x[1], x[2])] = x
        tr = lambda x: " ".join(t.strip() for t in translation[x[1]:x[2]] if t.strip())
        notas = [x for x in notas.values() if tr(x)]
        if not notas:
            continue
        top = max(x[0] for x in notas)
        perto = [x for x in notas if x[0] >= top - FOLGA]
        depois = [x for x in perto if x[1] >= cursor]
        # depois do cursor: o mais perto dele; entre iguais, o de nota maior e menos linhas. Antes: o mais perto do cursor
        x = (min(depois, key=lambda x: (x[1] - cursor, -x[0], x[2])) if depois
             else min(perto, key=lambda x: (cursor - x[1], -x[0], x[2])))
        out[i] = tr(x)
        # terminou no meio de uma linha: a próxima frase pode ser o resto dela
        cursor = x[2] - 1 if x[3] else x[2]
    return out


def aplicar(lines: list[dict], blocks: dict) -> dict:
    """põe `en` nas frases (tirando o de antes) e diz quantas das frases com Hangul ganharam tradução"""
    got = alinhar(lines, blocks.get("Hangul") or [], blocks.get("Translation") or [])
    for i, l in enumerate(lines):
        l.pop("en", None)
        if i in got:
            l["en"] = got[i]
    n = sum(1 for l in lines if l.get("hasHangul"))
    return {"frases": n, "traduzidas": len(got), "cobertura": round(len(got) / n, 3) if n else None}


def post_da_pasta(folder) -> int | None:
    """o post que a música usou: o do relatório, o dos membros ou o citado no detalhe da letra"""
    rel = folder / "relatorio.json"
    if rel.exists():
        r = json.loads(rel.read_text(encoding="utf-8"))
        if (r.get("fontes") or {}).get("colorcodedlyrics_post"):
            return int(r["fontes"]["colorcodedlyrics_post"])
    mem = folder / "membros.json"
    if mem.exists() and json.loads(mem.read_text(encoding="utf-8")).get("post"):
        return int(json.loads(mem.read_text(encoding="utf-8"))["post"])
    if rel.exists():
        m = re.search(r"colorcodedlyrics post (\d+)", rel.read_text(encoding="utf-8"))
        if m:
            return int(m.group(1))
    return None


def traduzir_pasta(slug: str) -> str:
    """põe `en` no song.json da pasta e na cópia que o vídeo lê (video/public/musicas), como o pipeline faz"""
    folder = config.SONGS / slug
    song = load_song(folder / "song.json")
    if not any(l.get("hasHangul") for l in song["lines"]):
        return "sem Hangul: nada a traduzir"
    pid = post_da_pasta(folder)
    if not pid:
        return "sem post do colorcodedlyrics"
    if (song.get("letra") or {}).get("colorcodedlyrics") != "confirma":
        return f"post {pid} não confirmou a letra"
    r = aplicar(song["lines"], ccl.blocks(pid))
    save_song(folder / "song.json", song)
    pub = config.VIDEO / "public" / "musicas" / slug
    if pub.is_dir():
        shutil.copy(folder / "song.json", pub / "song.json")
    return f"post {pid}, {r['traduzidas']}/{r['frases']} frases com Hangul ({r['cobertura']:.0%})"


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit("uso: python -m app.traducao <pasta> [<pasta>…] | --todas")
    slugs = (sorted(p.name for p in config.SONGS.iterdir() if (p / "song.json").exists() and not p.name.startswith("_"))
             if args == ["--todas"] else args)
    for n, slug in enumerate(slugs):
        try:
            print(f"{slug}: {traduzir_pasta(slug)}", flush=True)
        except (ccl.Unavailable, OSError, ValueError) as e:
            print(f"{slug}: falhou ({type(e).__name__}: {e})", flush=True)
        if n + 1 < len(slugs):
            time.sleep(1)   # um pedido por segundo ao site


if __name__ == "__main__":
    main()
