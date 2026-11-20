"""Baixar só o áudio de uma música, para a nuvem fazer o resto (20/11/2026, PREPARO=nuvem).

O YouTube não deixa a nuvem baixar ("confirme que não é um robô"): com o preparo na nuvem, o PC faz só a etapa áudio do
pipeline (a gravação oficial que o som confirma, a capa) e manda para a nuvem `pedidos/<id>/audio/`; a nuvem põe esses
arquivos na pasta da música, e o pipeline reaproveita a escolha (`pipeline.py`, "escolha guardada").

Uso: python -m app.baixar <itunes_id>   (imprime a linha BAIXADO <slug> <pasta> no fim, ou NAO_DA <motivo>)
"""
import json
import sys

from . import config, official
from .pipeline import clean_title, folder_name, primary_artist, same_song_in_folder

# o que vai para a nuvem: o áudio, a escolha (o vídeo do YouTube, a identidade, a duração) e a capa do YouTube
ARQUIVOS = ("audio.m4a", "escolha.json", "capa.jpg")


def audio(itunes_id: int) -> tuple[str, "config.Path"] | tuple[None, str]:
    """(slug, pasta) com os ARQUIVOS prontos, ou (None, motivo) quando não há gravação oficial confirmada"""
    meta = official.itunes_track(itunes_id)
    if not meta:
        return None, "não achei a música no iTunes"
    artist, title = primary_artist(meta["artist"]), clean_title(meta["title"])
    slug = folder_name(artist, title)
    if not same_song_in_folder(config.SONGS / slug, meta):
        slug = f"{slug}-{meta['itunes_id']}"
    folder = config.SONGS / slug
    folder.mkdir(parents=True, exist_ok=True)
    saved = folder / "escolha.json"
    if not (saved.exists() and (folder / "audio.m4a").exists()):
        chosen, _log = official.choose(meta, folder)
        if not chosen:
            return None, "nenhum áudio oficial confirmado"
        saved.write_text(json.dumps(chosen, ensure_ascii=False), encoding="utf-8")
    return slug, folder


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    slug, pasta = audio(int(sys.argv[1]))
    print(f"BAIXADO {slug} {pasta}" if slug else f"NAO_DA {pasta}", flush=True)


if __name__ == "__main__":
    main()
