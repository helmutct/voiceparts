"""1.1: o song.json só é lido e gravado por app/song.py, que confere o formato."""
import json

import pytest

from app import song


def _song(**extra):
    return {"artist": "aespa", "title": "Supernova", "duration": 179.0, "lines": [
        {"start": 10.0, "end": 13.0, "sungEnd": 12.5, "text": "재미 좀 볼", "rom": "jaemi jom bol", "hasHangul": True,
         "words": [[10.0, 10.6], [10.7, 11.2, 11.9], None], "romWords": ["jaemi", "jom", "bol"]},
        {"start": 14.0, "end": 16.0, "text": "Look at me", "rom": "Look at me", "hasHangul": False,
         "words": [None, None, None], "duvidosa": True},
    ], **extra}


def test_formato_certo_passa():
    assert song.problems(_song(lyrics_offset=0.5)) == []


@pytest.mark.parametrize("bad, why", [
    (lambda s: s["lines"][0]["words"].pop(), "palavras"),
    (lambda s: s["lines"][0].update(end=9.0), "termina antes de começar"),
    (lambda s: s["lines"][1].update(start=200.0, end=201.0), "fora do áudio"),
    (lambda s: s["lines"][0]["words"].__setitem__(0, [11.0, 10.0]), "palavra"),
    (lambda s: s.update(lyrics_offset=45), "lyrics_offset"),
    (lambda s: s["lines"][0].update(romWords=["jaemi", "jom"]), "romWords"),
    (lambda s: s["lines"][0].update(en=["Let's have fun"]), "en precisa"),
    (lambda s: s["lines"][0].update(en=" "), "en precisa"),
    (lambda s: s.pop("title"), "title"),
    (lambda s: s["lines"][1].update(text="[00:13.84] Look at me"), "tempo escrito"),
])
def test_formato_errado_e_recusado(bad, why):
    s = _song(); bad(s)
    assert any(why in p for p in song.problems(s)), song.problems(s)


def test_gravar_e_ler_de_volta(tmp_path):
    f = tmp_path / "song.json"
    song.save(f, _song())
    assert song.load(f) == _song()


def test_ler_um_arquivo_errado_avisa(tmp_path):
    f = tmp_path / "song.json"; s = _song(); s["lines"][0]["words"].pop()
    f.write_text(json.dumps(s), encoding="utf-8")
    with pytest.raises(ValueError, match="palavras"):
        song.load(f)


def test_gravar_guarda_a_versao_anterior_so_quando_muda(tmp_path):
    f = tmp_path / "song.json"
    song.save(f, _song())
    song.save(f, _song())                       # igual: nada a guardar
    assert not (tmp_path / "history").exists()
    s = _song(); s["lines"][0]["start"] = 10.2
    song.save(f, s)
    old = list((tmp_path / "history").glob("*.json"))
    assert len(old) == 1 and json.loads(old[0].read_text(encoding="utf-8")) == _song()
