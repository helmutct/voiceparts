"""19/11/2026: o vídeo é branco. O MV de fundo (fundo.mp4, 5.1) e a capa desfocada (fundo.jpg) saíram: nada os faz,
envia, desenha ou confere. O espectro que o cover usa ficou em app/som.py."""
import importlib
import inspect

import pytest

from app import config, cover, pipeline, preparador, som, song


def test_o_modulo_do_mv_saiu():
    with pytest.raises(ModuleNotFoundError):
        importlib.import_module("app.mv")
    assert not hasattr(pipeline, "mv")


def test_o_pipeline_nao_faz_nem_confere_fundo():
    src = inspect.getsource(pipeline)
    for velho in ("mv.prepare", "fundo.mp4", "fundo.jpg", "--fundo", '"Fundo"'):
        assert velho not in src, velho


def test_um_fundo_mp4_velho_nao_muda_o_video(tmp_path):
    pub = tmp_path / "pub"; pub.mkdir()
    (pub / "song.json").write_text("{}", encoding="utf-8"); (pub / "instrumental.m4a").write_bytes(b"a")
    antes = pipeline.render_key(pub, "instrumental")
    (pub / "fundo.mp4").write_bytes(b"mv de antes"); (pub / "fundo.jpg").write_bytes(b"capa desfocada")
    depois = pipeline.render_key(pub, "instrumental")
    assert "fundo" not in depois and depois == antes


def test_a_nuvem_nao_recebe_o_fundo():
    assert "fundo.jpg" not in preparador.EXTRA


def test_o_song_json_nao_fala_mais_de_fundo():
    base = {"artist": "a", "title": "t", "duration": 10, "lines": [{"start": 1, "end": 2, "text": "x", "rom": "x", "hasHangul": False, "words": [[1, 2]]}]}
    # um song.json antigo, com o fundo da 5.1, não é recusado: o campo é só ignorado
    assert not [p for p in song.problems({**base, "fundo": "mv", "mv_offset": 1.8}) if "fundo" in p]
    assert "fundo" not in (song.__doc__ or "")


@pytest.mark.parametrize("arquivo", ["src/Root.tsx", "src/Karaoke.tsx", "src/temas.ts", "player/previa.tsx", "check/visual-page.tsx", "check/visual.mjs"])
def test_o_video_nao_usa_fundo(arquivo):
    src = (config.VIDEO / arquivo).read_text(encoding="utf-8")
    for velho in ("backgroundVideoUrl", "backgroundUrl", "fundo.mp4", "fundo.jpg", '"mv"', "veu", "__BG"):
        assert velho not in src, f"{arquivo}: {velho}"


@pytest.mark.parametrize("pagina", ["ajustes.html", "ajustar.html", "previa.html", "pedir.html"])
def test_as_telas_passam_a_pasta(pagina):
    src = (config.ROOT / "cloud" / "public" / pagina).read_text(encoding="utf-8")
    assert "backgroundUrl" not in src and "fundo.jpg" not in src


def test_o_cover_casa_pelo_som():
    assert cover.som is som and not hasattr(cover, "mv")
    assert "mv." not in inspect.getsource(cover)
