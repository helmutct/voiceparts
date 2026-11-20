"""20/11/2026: o render na nuvem, em pedaços: a divisão dos quadros e a junção (sem recodificar), com o áudio da música."""
import subprocess
import sys

from app import media_check, render


def test_pedacos_cobrem_todos_os_quadros_sem_buraco_nem_sobreposicao():
    for total in (1, 299, 1200, 1201, 1500, 4728, 7077):
        faixas = render.pedacos(total)
        assert faixas[0][0] == 0 and faixas[-1][1] == total - 1
        for (a, b), (c, _) in zip(faixas, faixas[1:]):
            assert c == b + 1, (total, faixas)
        assert all(b >= a for a, b in faixas)
        assert len(faixas) == max(1, -(-total // render.QUADROS_POR_PEDACO)) or len(faixas) == -(-total // render.QUADROS_POR_PEDACO) - 1


def test_ultimo_pedaco_pequeno_vai_junto_do_anterior():
    por = render.QUADROS_POR_PEDACO
    assert len(render.pedacos(por + por // 8)) == 1   # um oitavo de pedaço sobrando não vira um contêiner só dele
    assert len(render.pedacos(por + por // 2)) == 2


def _ffmpeg(*a):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *a], check=True, capture_output=True)


def test_juntar_da_a_duracao_e_o_audio_da_musica(tmp_path):
    partes = []
    for k, cor in enumerate(("red", "green", "blue")):
        p = tmp_path / f"p{k}.mp4"
        _ffmpeg("-f", "lavfi", "-i", f"color=c={cor}:s=72x128:r=30:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", str(p))
        partes.append(p)
    certo, errado = tmp_path / "certo.m4a", tmp_path / "errado.m4a"
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=330:d=6", "-af", "volume='if(lt(mod(t,1),0.5),1,0.1)':eval=frame", "-c:a", "aac", str(certo))
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=550:d=6", "-af", "volume='if(lt(mod(t,0.7),0.2),1,0.1)':eval=frame", "-c:a", "aac", str(errado))
    out = tmp_path / "video.mp4"
    render.juntar(partes, certo, out)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)],
                               capture_output=True, text=True).stdout)
    assert abs(dur - 6) < 0.1
    quadros = int(subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
                                  "stream=nb_read_frames", "-of", "csv=p=0", str(out)], capture_output=True, text=True).stdout)
    assert quadros == 180
    ok, why = media_check.same_audio(out, certo, errado)
    assert ok, why
    assert media_check.mp4_ok(out)[0], "o índice no começo e a cor marcada continuam"


def test_linha_do_render_so_usa_o_shell_no_windows(monkeypatch):
    monkeypatch.setattr(sys, "platform", "linux")
    args, shell = render.comando(render.config.TMP / "x.mp4", {"folder": "musicas/x", "audio": "instrumental"})
    assert shell is False and args[:3] == ["npx", "remotion", "render"]
    monkeypatch.setattr(sys, "platform", "win32")
    assert render.comando(render.config.TMP / "x.mp4", {})[1] is True
