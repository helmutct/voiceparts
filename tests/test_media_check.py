"""1.34: o áudio do vídeo é o mesmo que foi medido — mesmo som, sem atraso, não trocado pelo outro."""
import wave

import numpy as np

from app import media_check

SR = 8000


def _wav(path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 20000).astype(np.int16).tobytes())
    return path


def _song(seed, n=20):
    """rajadas de ruído com volumes e durações sorteados: um "envelope" próprio de cada música"""
    rng = np.random.default_rng(seed)
    parts = [rng.normal(0, rng.uniform(0.02, 0.5), int(SR * rng.uniform(0.1, 0.6))) for _ in range(n)]
    return np.concatenate(parts)


def test_mesmo_audio_passa(tmp_path):
    a = _song(1)
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", a * 0.7), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", _song(2)))
    assert ok, d


def test_audio_atrasado_reprova(tmp_path):
    a = _song(1)
    late = np.concatenate([np.zeros(int(SR * 0.3)), a])[: len(a)]
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", late), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", _song(2)))
    assert not ok and "+300 ms" in d


def test_audio_trocado_reprova(tmp_path):
    a, b = _song(1), _song(2)
    ok, _ = media_check.same_audio(_wav(tmp_path / "g.wav", b), _wav(tmp_path / "r.wav", a), _wav(tmp_path / "w.wav", b))
    assert not ok


def test_outra_musica_que_nao_e_nenhuma_das_duas_reprova(tmp_path):
    # 1.42: no arquivo trocado do ASAP, 0,07 × 0,04 "ganhava" da outra faixa; o deslocado reprova
    a, b, c = _song(1), _song(2), _song(3)
    n = min(len(a), len(b), len(c))
    ok, d = media_check.same_audio(_wav(tmp_path / "g.wav", c[:n]), _wav(tmp_path / "r.wav", a[:n]), _wav(tmp_path / "w.wav", b[:n]))
    assert not ok and "não vence" in d


def _loud_wav(path, x, sr=48000):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
    return path


def _music(seconds=12, sr=48000):
    """notas com volumes diferentes, como uma música: o volume integrado e o pico não coincidem"""
    rng = np.random.default_rng(3); t = np.arange(int(sr * 0.25)) / sr
    return np.concatenate([np.sin(2 * np.pi * rng.uniform(150, 900) * t) * rng.uniform(0.1, 1.0) for _ in range(seconds * 4)])


def test_volume_alto_demais_e_pico_estourado_reprovam(tmp_path):
    # 1.8: a AKMU saiu com pico de +1,1 dB depois do loudnorm de uma passada
    i, peak = media_check.loudness(_loud_wav(tmp_path / "alto.wav", _music() * 1.6))
    assert not media_check.loudness_ok(i, peak)


def test_duas_passadas_deixam_no_volume_e_com_folga_no_pico(tmp_path):
    src = _loud_wav(tmp_path / "alto.wav", _music() * 1.6)
    media_check.normalize(src, tmp_path / "ok.m4a")
    i, peak = media_check.loudness(tmp_path / "ok.m4a")
    assert media_check.loudness_ok(i, peak), (i, peak)


def _mp4(path, *extra):
    import subprocess
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", *extra, str(path)],
                   check=True)
    return path


def test_mp4_sem_indice_no_comeco_ou_sem_bt709_reprova(tmp_path):
    # 1.11: o celular só começa a tocar antes de baixar tudo com o índice (moov) no começo; cor BT.709 no vídeo
    plain = media_check.mp4_ok(_mp4(tmp_path / "a.mp4"))
    good = media_check.mp4_ok(_mp4(tmp_path / "b.mp4", "-movflags", "+faststart", "-colorspace", "bt709", "-color_primaries", "bt709",
                                   "-color_trc", "bt709", "-color_range", "tv"))
    assert plain[0] is False and good[0] is True, (plain, good)


def _dense(seconds=12, sr=48000):
    """como uma mixagem de K-pop: ruído largo, comprimido até quase o máximo o tempo todo"""
    rng = np.random.default_rng(5)
    x = rng.normal(0, 0.5, seconds * sr)
    return np.tanh(3 * x) * 0.35   # ~ −8 LUFS, como os masters de K-pop


def test_mixagem_muito_comprimida_tambem_fica_com_folga_no_pico(tmp_path):
    # 1.8: com a AKMU, as duas passadas deixavam o pico em +0,7 dB depois da compressão AAC
    src = _loud_wav(tmp_path / "denso.wav", _dense())
    media_check.normalize(src, tmp_path / "ok.m4a")
    i, peak = media_check.loudness(tmp_path / "ok.m4a")
    assert media_check.loudness_ok(i, peak), (i, peak)


def test_pico_que_passa_fica_com_o_teto_mais_alto_que_segura(tmp_path, monkeypatch):
    # o pico depois do AAC não cai em ordem com o teto (EASY: −3,5 dB estourava, −3,75 segurava com −14,2 LUFS, e
    # −4,0 segurava mas caía para −15,2): fica a versão mais alta entre as que seguram o pico
    import math
    chains = []
    monkeypatch.setattr(media_check, "_encode", lambda src, dst, chain: chains.append(chain))
    def measured(path):
        c = round(20 * math.log10(float(chains[-1].split("limit=")[1].split(":")[0])), 2)
        return {-2.0: (-14.0, 0.7), -3.5: (-14.0, -0.5), -3.75: (-14.2, -1.6), -4.0: (-15.2, -3.1)}.get(c, (-16.0, -3.0))
    monkeypatch.setattr(media_check, "loudness", measured)
    media_check.normalize(_loud_wav(tmp_path / "a.wav", _music()), tmp_path / "b.m4a")
    last = round(20 * math.log10(float(chains[-1].split("limit=")[1].split(":")[0])), 2)
    assert last == -3.75


def test_voz_guia_tem_um_quinto_da_voz_e_o_karaoke_nenhuma(tmp_path):
    # 2.9: a mistura pronta (normalizada e comprimida em AAC, com o atraso que isso traz) é medida: ~0,2 de voz
    inst, voz = _song(3, 60) * 0.5, _song(4, 60) * 0.5
    n = min(len(inst), len(voz)); inst, voz = inst[:n], voz[:n]
    fi, fv = _wav(tmp_path / "inst.wav", inst), _wav(tmp_path / "voz.wav", voz)
    media_check.guide_mix(fi, fv, tmp_path / "guia.m4a")
    media_check.normalize(fi, tmp_path / "karaoke.m4a")
    media_check.normalize(_wav(tmp_path / "orig.wav", inst + voz), tmp_path / "original.m4a")
    guia = media_check.voice_ratio(tmp_path / "guia.m4a", fi, fv, seconds=8)
    assert media_check.GUIDE_RANGE[0] <= guia <= media_check.GUIDE_RANGE[1] and abs(guia - media_check.GUIDE_VOICE) < 0.05, guia
    assert abs(media_check.voice_ratio(tmp_path / "karaoke.m4a", fi, fv, seconds=8)) < media_check.NO_VOICE_MAX
    assert media_check.voice_ratio(tmp_path / "original.m4a", fi, fv, seconds=8) > 0.8


def test_dance_break_only_where_nobody_sings(tmp_path):
    """5.5: pausa de 8 s sem voz é dance break; com voz (letra faltando) não é; pausa curta não é"""
    import soundfile as sf
    sr = 8000
    voice = lambda s: 0.3 * np.sin(2 * np.pi * 220 * np.arange(int(s * sr)) / sr)
    quiet = lambda s: np.zeros(int(s * sr))
    # 0–5 canta | 5–15 pausa sem voz | 15–20 canta | 20–30 pausa com voz | 30–35 canta | 35–40 pausa curta | 40–45 canta
    sf.write(tmp_path / "v.flac", np.concatenate([voice(5), quiet(10), voice(5), voice(10), voice(5), quiet(5), voice(5)]), sr)
    lines = [{"start": a, "end": a + 5} for a in (0, 15, 30, 40)]
    assert media_check.dance_breaks(lines, tmp_path / "v.flac") == [0]
    assert media_check.dance_breaks(lines[:1], tmp_path / "v.flac") == []


def test_retrato_do_video_e_o_da_medida_do_fundo():
    """3.9: a medida do fundo atrás da letra usa a mesma opacidade e o mesmo brilho do retrato do vídeo"""
    import re
    from app import config
    src = (config.VIDEO / "src" / "Karaoke.tsx").read_text(encoding="utf-8")
    assert float(re.search(r"RETRATO_ALFA = ([\d.]+)", src)[1]) == media_check.RETRATO_ALFA
    assert float(re.search(r"RETRATO_BRILHO = ([\d.]+)", src)[1]) == media_check.RETRATO_BRILHO


def test_fundo_atras_da_letra_com_mv_usa_os_quadros(tmp_path):
    """com o MV, o fundo medido é o dos quadros (o 95% mais claro), igual ao de uma imagem do mesmo quadro"""
    import subprocess
    from PIL import Image
    from app import tema
    mp4, jpg = tmp_path / "f.mp4", tmp_path / "f.png"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=540x960:d=7", "-pix_fmt", "yuv420p", str(mp4)], check=True)
    Image.new("RGB", (1080, 1920), (128, 128, 128)).save(jpg)
    cor, a = tema.veil("classico", mv=True)
    assert a == 0.6 and tema.veil("classico")[1] == 0.72
    mv, img = media_check.lyric_background_mv(mp4, cor, a, retrato=True), media_check.lyric_background(jpg, cor, a, retrato=True)
    assert abs(int(mv[1:3], 16) - int(img[1:3], 16)) <= 2
    # o retrato clareia o fundo
    assert media_check.lyric_background_mv(mp4, cor, a) < mv
