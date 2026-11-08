import json

import numpy as np
import pytest
import soundfile as sf

from app import mv, song

SR = 11025


def _music(seconds: float, seed: int) -> np.ndarray:
    """uma "música" sem repetição: notas aleatórias de 0,25 s com harmônicos"""
    rng = np.random.default_rng(seed)
    t = np.arange(int(SR * 0.25)) / SR
    notes = [sum(np.sin(2 * np.pi * f * k * t) / k for k in (1, 2, 3)) * np.hanning(len(t))
             for f in 110 * 2 ** (rng.integers(0, 36, int(seconds / 0.25)) / 12)]
    return (np.concatenate(notes) * 0.2).astype(np.float32)


@pytest.fixture
def track(tmp_path):
    x = _music(60, 1)
    sf.write(tmp_path / "audio.wav", x, SR)
    return tmp_path, x


def test_mv_with_intro_matches_whole_song(track):
    folder, x = track
    intro = _music(3, 2) * 0.5
    sf.write(folder / "mv.wav", np.concatenate([intro, x * 0.7, _music(4, 3)]), SR)   # outra mixagem: mais baixo
    r = mv.match(folder / "audio.wav", folder / "mv.wav")
    assert abs(r["offset_s"] - 3) < 0.1 and r["cobertura"] == 1.0


def test_mv_with_scene_inserted_keeps_the_cover(track):
    folder, x = track
    half = len(x) // 2
    sf.write(folder / "mv.wav", np.concatenate([x[:half], _music(8, 4), x[half:]]), SR)
    r = mv.match(folder / "audio.wav", folder / "mv.wav")
    assert r["cobertura"] < mv.MIN_COVER


def test_shorter_mv_keeps_the_cover(track):
    folder, x = track
    sf.write(folder / "mv.wav", x[: len(x) // 2], SR)
    assert mv.match(folder / "audio.wav", folder / "mv.wav")["cobertura"] == 0


def test_mv_titles():
    assert mv._is_mv('TWICE "FANCY" M/V', "FANCY")
    assert mv._is_mv("ILLIT (아일릿) ‘Magnetic’ Official MV", "Magnetic")
    assert not mv._is_mv("TWICE 'FANCY' Dance Practice", "FANCY")
    assert not mv._is_mv("TWICE 'FANCY' MV Teaser", "FANCY")
    assert not mv._is_mv("TWICE 'YES or YES' MV", "FANCY")


def test_prepare_searches_once_and_drops_unused_mv(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(mv, "find", lambda *a: calls.append(a) or {"id": "x", "title": "T MV"})
    def download(vid, folder):
        (folder / "mv.mp4").write_bytes(b"v")
        return folder / "mv.mp4"
    monkeypatch.setattr(mv, "download", download)
    monkeypatch.setattr(mv, "match", lambda *a: {"offset_s": 1.0, "cobertura": 0.6, "janelas": 10})
    pub = tmp_path / "pub"; pub.mkdir()
    (pub / "fundo.mp4").write_bytes(b"velho")
    got = mv.prepare(tmp_path, pub, "A", "T", 60)
    assert not got["usa"] and not (pub / "fundo.mp4").exists() and not (tmp_path / "mv.mp4").exists()
    mv.prepare(tmp_path, pub, "A", "T", 60)
    assert len(calls) == 1 and json.loads((tmp_path / "mv.json").read_text(encoding="utf-8"))["cobertura"] == 0.6


def test_background_follows_offset_and_brightness(tmp_path):
    """o fundo começa onde a música começa no MV, tem a duração da música e 40% do brilho"""
    import subprocess
    src = tmp_path / "mv.mp4"
    # 4 s cinza-claro e depois branco: começando em 4 s, o fundo é todo "branco escurecido"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=320x240:d=4:r=30", "-f", "lavfi",
                    "-i", "color=c=white:s=320x240:d=6:r=30", "-filter_complex", "[0][1]concat=n=2:v=1", "-pix_fmt", "yuv420p", str(src)], check=True)
    mv.background(src, 4.0, 5.0, tmp_path / "fundo.mp4")
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(tmp_path / "fundo.mp4")],
                           capture_output=True, text=True).stdout
    assert abs(float(probe) - 5.0) < 0.1
    y = subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / "fundo.mp4"), "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
                        "-f", "null", "-"], capture_output=True, text=True).stdout
    avg = np.mean([float(l.split("=")[1]) for l in y.splitlines() if "YAVG=" in l])
    assert 0.35 <= (avg - 16) / (235 - 16) <= 0.45


def test_song_contract_fundo():
    base = {"artist": "a", "title": "t", "duration": 10, "lines": [{"start": 1, "end": 2, "text": "x", "rom": "x", "hasHangul": False, "words": [[1, 2]]}]}
    assert not [p for p in song.problems({**base, "fundo": "mv", "mv_offset": 1.8}) if "fundo" in p]
    assert [p for p in song.problems({**base, "fundo": "video"}) if "fundo" in p]
