import subprocess

import numpy as np
import soundfile as sf

from app import cover

SR = 11025


def _music(seconds: float, seed: int) -> np.ndarray:
    """uma "música" sem repetição: notas aleatórias de 0,25 s com harmônicos"""
    rng = np.random.default_rng(seed)
    t = np.arange(int(SR * 0.25)) / SR
    notes = [sum(np.sin(2 * np.pi * f * k * t) / k for k in (1, 2, 3)) * np.hanning(len(t))
             for f in 110 * 2 ** (rng.integers(0, 36, int(seconds / 0.25)) / 12)]
    return (np.concatenate(notes) * 0.2).astype(np.float32)


def test_recording_shifted_on_purpose_is_found(tmp_path):
    """a gravação começa 7,3 s dentro da música, com 0,4 s de silêncio antes (o atraso do microfone): achar 6,9 s"""
    song = _music(40, 5)
    sf.write(tmp_path / "musica.wav", song, SR)
    rec = np.concatenate([np.zeros(int(0.4 * SR), np.float32), song[int(7.3 * SR): int(27.3 * SR)] * 0.6])
    sf.write(tmp_path / "gravacao.wav", rec, SR)
    at, c = cover.offset(tmp_path / "gravacao.wav", tmp_path / "musica.wav")
    assert abs(at - 6.9) < 0.02 and c > 0.5
    # com fone, o app diz onde o karaokê estava (7,3 s): a procura fica em volta e acha o mesmo
    at, _ = cover.offset(tmp_path / "gravacao.wav", tmp_path / "musica.wav", guess=7.3)
    assert abs(at - 6.9) < 0.02


def test_voice_lands_where_it_was_found(tmp_path):
    """a montagem põe a voz no ponto achado: estalos da gravação aparecem no cover `at` s depois, ±2 ms"""
    sr = 48000
    folder, pub = tmp_path / "musica", tmp_path / "pub"
    folder.mkdir(); pub.mkdir()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "20", "-c:a", "aac", str(pub / "instrumental.m4a")], check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=180x320:r=30:d=20", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                    "-t", "20", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(folder / "video-karaoke.mp4")], check=True)
    x = np.zeros(sr * 6, np.float32)
    for k in range(1, 5):
        x[k * sr: k * sr + 48] = 0.9
    sf.write(tmp_path / "estalos.wav", x, sr)
    work = tmp_path / "t"; work.mkdir()
    cover._mix(pub, folder, tmp_path / "estalos.wav", None, 3.25, 1.0, 0.0, tmp_path / "cover.mp4", work)
    c = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / "cover.mp4"), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                                     capture_output=True, check=True).stdout, np.float32)
    d = np.abs(np.diff(c))
    for k in range(1, 5):
        t = 3.25 + k
        a = int((t - 0.05) * sr)
        assert abs((a + int(np.argmax(d[a: a + int(0.1 * sr)]))) / sr - t) < 0.002


def test_no_dueto_a_voz_dela_some_nas_partes_da_you(tmp_path):
    """You & Me: um tom contínuo como "voz"; no cover, ele fica nas partes dela e nas juntas, e some nas da YOU"""
    import json

    sr = 48000
    folder, pub = tmp_path / "musica", tmp_path / "pub"
    folder.mkdir(); pub.mkdir()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "12", "-c:a", "aac", str(pub / "instrumental.m4a")], check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=180x320:r=30:d=12", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                    "-t", "12", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(folder / "video-dueto-a_b.mp4")], check=True)
    l = lambda s, e, q: {"start": s, "end": e, "text": "la", "singers": q, "words": [[s, e]]}
    (folder / "song.json").write_text(json.dumps({"members": [{"id": "a"}, {"id": "b"}, {"id": "c"}], "lines": [
        l(1.0, 3.0, ["a"]), l(4.0, 6.0, ["b"]), l(7.0, 9.0, ["all"]), l(9.5, 11.0, ["c"])]}), encoding="utf-8")
    t = np.arange(sr * 12) / sr
    sf.write(tmp_path / "voz.wav", (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32), sr)
    work = tmp_path / "t"; work.mkdir()
    song = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    from app import dueto
    ls = dueto.lados(song, "a", "b")
    cover._mix(pub, folder, tmp_path / "voz.wav", None, 0.0, 1.0, 0.0, tmp_path / "cover.mp4", work,
               folder / "video-dueto-a_b.mp4", dueto.partes(song, ls, dueto.YOU))
    c = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / "cover.mp4"), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                                     capture_output=True, check=True).stdout, np.float32)
    db = lambda a, b: 10 * np.log10(np.mean(c[int(a * sr): int(b * sr)] ** 2) + 1e-20)
    assert db(4.1, 5.9) < -60                  # a parte da YOU: só a música
    assert db(1.1, 2.9) > -25 and db(7.1, 8.9) > -25   # a dela e a das duas: a voz fica
    c_lado = ls["c"]                           # c foi para um lado: some se for da YOU, fica se for dela
    assert (db(9.6, 10.9) < -60) == (c_lado == dueto.YOU)
