import pytest

from app import pipeline, preparador, tema


@pytest.fixture(autouse=True)
def theme_file(tmp_path, monkeypatch):
    monkeypatch.setattr(tema, "FILE", tmp_path / "tema.json")
    return tmp_path / "tema.json"


def test_the_three_themes_of_the_video():
    assert tema.themes() == ["classico", "neon", "pastel"]


def test_default_unknown_and_broken_file_are_classic(theme_file):
    assert tema.current() == "classico"
    theme_file.write_text("{quebrado", encoding="utf-8")
    assert tema.current() == "classico"
    assert not tema.save("rosa") and tema.current() == "classico"


def test_saved_theme_is_used_and_changes_the_video_key(tmp_path):
    assert tema.save("neon") and not tema.save("neon") and tema.current() == "neon"
    pub = tmp_path / "pub"; pub.mkdir()
    (pub / "song.json").write_text("{}", encoding="utf-8"); (pub / "instrumental.m4a").write_bytes(b"a")
    assert pipeline.render_key(pub, "instrumental", "neon") != pipeline.render_key(pub, "instrumental", "classico")


def test_preparer_brings_the_theme_from_the_cloud(monkeypatch):
    answers = iter(["pastel", "pastel", "inexistente"])

    class R:
        def raise_for_status(self): pass
        def json(self): return {"tema": next(answers)}

    monkeypatch.setattr(preparador.requests, "get", lambda *a, **k: R())
    assert preparador.bring_theme() == "pastel" and tema.current() == "pastel"
    preparador.bring_theme()
    preparador.bring_theme()   # um tema que o vídeo não conhece não muda nada
    assert tema.current() == "pastel"
