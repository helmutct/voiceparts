import subprocess

import numpy as np
import soundfile as sf

from app import cover
from tests.test_mv import SR, _music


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
