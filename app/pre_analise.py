"""A pré-análise de um pedido (19/11/2026): em ~1 min, o que o vídeo vai mostrar no alto, para ela escolher as fotos
antes do vídeo, sem esperar a música (8–66 min). O preparador roda à parte da música, num fio só dela.

- o nome da pasta da música (o mesmo do pipeline), pelo iTunes;
- grupo que o PC já conhece: as fotos dele (na hora);
- grupo novo: o post do colorcodedlyrics da música (a legenda diz os membros e as cores), o perfil (grupo.ensure), as
  fotos (fotos.fetch) e o perfil na nuvem (preparador.send_group), como o pipeline faz no meio da música;
- sem membros (cantor solo, banda, ou o site não tem a música): a capa, só desta música.

uso: uv run python -m app.pre_analise "<artista>" "<título>" [--itunes-id N] [--seco]
     (--seco: nada vai para a nuvem, e um perfil novo fica numa pasta à parte, data/tmp/pre-analise-seco; mede o tempo)
"""
import hashlib
import re
import shutil
import sys
import time
import unicodedata

from . import ccl, config, fotos, grupo, membros, official
from .identity import clean_artist, clean_title, key


# (os mesmos de app/pipeline.py, que não dá para importar aqui: ele carrega os modelos de áudio; o teste confere que
# dão o mesmo nome de pasta)
def primary_artist(credit: str) -> str:
    return clean_artist(re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b)\s*", credit, flags=re.I)[0])


def slugify(s: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", plain.lower())).strip("-") or key(s)


def folder_name(artist: str, title: str) -> str:
    slug = slugify(f"{artist}-{title}")
    whole = f"{key(artist)}|{key(title)}"
    return f"{slug}-{hashlib.sha1(whole.encode('utf-8')).hexdigest()[:8]}" if re.search(r"[^a-z0-9|]", whole) else slug


def analisar(p: dict, enviar: bool = True) -> dict:
    """{"modo": "grupo", "grupo": <perfil>, "slug": <pasta>} ou {"modo": "capa", "slug": <pasta>} (ou "nenhum", sem
    a música no iTunes). Falha de rede levanta (o preparador tenta de novo depois)"""
    meta = official.itunes_track(p["itunes_id"]) if p.get("itunes_id") else official.itunes(f"{p['artista']} {p['titulo']}")
    if not meta:
        return {"modo": "nenhum"}
    artist, title = primary_artist(meta["artist"]), clean_title(meta["title"])
    slug = folder_name(artist, title)
    perfil = grupo.load(artist)
    if not perfil:
        post = ccl.find_post(artist, title)
        imp = membros.import_post(post) if post else None
        if imp and imp["legenda"]:
            perfil, _ = grupo.ensure(artist, imp["legenda"])
    if not perfil:
        return {"modo": "capa", "slug": slug}
    try:
        fotos.fetch(artist)   # (com todas as fotos, não pede nada à rede)
    except Exception as e:   # sem foto, o vídeo usa a inicial: o grupo continua
        print(f"pré-análise: fotos de {artist}: {type(e).__name__}: {e}"[:200], flush=True)
    if enviar:
        from .preparador import send_group
        send_group(artist)
    return {"modo": "grupo", "grupo": grupo.slug(artist), "slug": slug}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    seco = "--seco" in args
    itunes = int(args[args.index("--itunes-id") + 1]) if "--itunes-id" in args else None
    artista, titulo = [a for a in args if not a.startswith("--") and a != str(itunes)][:2]
    if seco:
        # o perfil de um grupo novo fica à parte (o de um grupo conhecido é copiado para lá: nada muda nos de verdade)
        pasta = config.DATA / "tmp" / "pre-analise-seco" / "groups"
        shutil.rmtree(pasta.parent, ignore_errors=True); pasta.mkdir(parents=True)
        real = config.DATA / "groups"
        g = grupo.slug(primary_artist(artista))
        if (real / f"{g}.json").exists():
            shutil.copy(real / f"{g}.json", pasta)
            if (real / g).exists():
                shutil.copytree(real / g, pasta / g)
        grupo.folder = lambda: pasta
    t = time.time()
    out = analisar({"artista": artista, "titulo": titulo, "itunes_id": itunes}, enviar=not seco)
    print(f"{out} em {time.time() - t:.1f} s")


if __name__ == "__main__":
    main()
