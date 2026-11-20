"""You & Me: cada membro vai inteiro para um lado, os lados ficam equilibrados, e "todos" ou cantores dos dois lados é
JUNTAS."""
import json
from pathlib import Path

import numpy as np
import pytest

from app import dueto

REAL = Path(__file__).resolve().parents[1] / "data" / "songs"


def _l(start, end, text, singers, words=None, ws=None):
    l = {"start": start, "end": end, "text": text, "singers": singers}
    if words:
        l["words"] = words
    if ws:
        l["wordSingers"] = ws
    return l


def _song(segs: dict[str, float], todos: float = 0):
    """uma frase por membro, com a duração pedida, e uma de todos"""
    t, lines = 0.0, []
    for m, s in segs.items():
        lines.append(_l(t, t + s, "la", [m], [[t, t + s]])); t += s + 1
    if todos:
        lines.append(_l(t, t + todos, "la", ["all"], [[t, t + todos]]))
    return {"members": [{"id": m} for m in segs], "lines": lines}


# a divisão de "Kitsch" (IVE): segundos que cada uma canta sozinha
IVE = {"gaeul": 22.2, "yujin": 26.0, "rei": 22.8, "wonyoung": 19.8, "liz": 8.5, "leeseo": 24.1}


def test_cada_membro_num_lado_e_os_escolhidos_no_lado_certo():
    ls = dueto.lados(_song(IVE), "wonyoung", "yujin")
    assert set(ls) == set(IVE) and set(ls.values()) == {dueto.VOICEPARTS, dueto.YOU}
    assert ls["wonyoung"] == dueto.VOICEPARTS and ls["yujin"] == dueto.YOU


def test_os_lados_ficam_equilibrados():
    for a, b in [("wonyoung", "yujin"), ("liz", "leeseo"), ("gaeul", "rei")]:
        ls = dueto.lados(_song(IVE), a, b)
        tot = {x: sum(IVE[m] for m in ls if ls[m] == x) for x in (dueto.VOICEPARTS, dueto.YOU)}
        resto = max(IVE[m] for m in IVE if m not in (a, b))
        assert abs(tot[dueto.VOICEPARTS] - tot[dueto.YOU]) <= resto, (a, b, tot)


def test_a_divisao_mais_equilibrada_nao_a_gulosa():
    # "Magnetic" (ILLIT): indo do que mais canta para o lado com menos, sobra 20 s de diferença; a melhor dá 3,5
    segs = {"minju": 29.3, "wonhee": 39.5, "iroha": 26.0, "moka": 22.3, "yunah": 17.4}
    ls = dueto.lados(_song(segs), "minju", "wonhee")
    tot = {x: sum(segs[m] for m in ls if ls[m] == x) for x in (dueto.VOICEPARTS, dueto.YOU)}
    assert abs(tot[dueto.VOICEPARTS] - tot[dueto.YOU]) < 4, tot


def test_dupla_fica_como_e():
    assert dueto.lados(_song({"chanhyuk": 55, "suhyun": 43.5}, 47), "suhyun", "chanhyuk") == {"suhyun": "voiceparts", "chanhyuk": "you"}


def test_escolha_errada_nao_passa():
    for a, b in [("wonyoung", "wonyoung"), ("wonyoung", "karina")]:
        with pytest.raises(ValueError):
            dueto.lados(_song(IVE), a, b)


def test_juntas_todos_e_dois_lados():
    ls = {"a": dueto.VOICEPARTS, "c": dueto.VOICEPARTS, "b": dueto.YOU}
    assert dueto.lado_de(["all"], ls) == dueto.JUNTAS
    assert dueto.lado_de(["a", "b"], ls) == dueto.JUNTAS
    assert dueto.lado_de(["a", "c"], ls) == dueto.VOICEPARTS       # dois membros do mesmo lado: é dela
    assert dueto.lado_de(["b"], ls) == dueto.YOU
    assert dueto.lado_de(["?"], ls) is None and dueto.lado_de([], ls) is None


def test_partes_de_um_lado_por_palavra_e_com_o_atraso_da_letra():
    ls = {"a": dueto.VOICEPARTS, "b": dueto.YOU}
    song = {"lyrics_offset": 0.5, "members": [{"id": "a"}, {"id": "b"}], "lines": [
        _l(1.0, 2.0, "x y", ["a"], [[1.0, 1.4], [1.5, 1.9]]),                       # dela: juntas numa parte
        _l(3.0, 4.0, "x y", ["a", "b"], [[3.0, 3.4], [3.5, 3.9]], [["a"], ["b"]]),  # troca no meio
        _l(5.0, 6.0, "x", ["all"], [[5.0, 5.9]]),                                   # todos: de ninguém sozinho
        _l(7.0, 8.0, "x y", ["b"]),                                                 # sem tempo por palavra: a frase
    ]}
    assert dueto.partes(song, ls, dueto.VOICEPARTS) == [(1.5, 2.4), (3.5, 3.9)]
    assert dueto.partes(song, ls, dueto.YOU) == [(4.0, 4.4), (7.5, 8.5)]
    assert dueto.partes(song, ls, dueto.JUNTAS) == [(5.5, 6.4)]


def test_ganho_zero_dentro_e_fade_por_fora():
    g = dueto.ganho(3000, 1000, [(1.0, 2.0)], 0.02)
    assert g[1000:2001].max() == 0 and 0 < g[990] < 1 and g[2025] == 1
    assert g[:970].min() == 1 and g[2030:].min() == 1
    assert np.all(dueto.ganho(100, 1000, [], 0.02) == 1)


@pytest.mark.parametrize("slug,a,b", [("ive-kitsch", "wonyoung", "yujin"), ("akmu-love-lee", "suhyun", "chanhyuk"),
                                      ("illit-magnetic", "minju", "wonhee")])
def test_musicas_de_verdade(slug, a, b):
    f = REAL / slug / "song.json"
    if not f.exists():
        pytest.skip("só no computador do papai")
    song = json.loads(f.read_text(encoding="utf-8"))
    ls = dueto.lados(song, a, b)
    seg = dueto.segundos(song)
    tot = {x: sum(seg[m] for m in ls if ls[m] == x) for x in (dueto.VOICEPARTS, dueto.YOU)}
    resto = max([seg[m] for m in seg if m not in (a, b)] or [0])
    assert abs(tot[dueto.VOICEPARTS] - tot[dueto.YOU]) <= max(resto, abs(seg[a] - seg[b]))
    # toda frase com cantor conhecido tem um lado
    for l in song["lines"]:
        if l.get("singers"):
            assert dueto.lado_de(l["singers"], ls), l["text"]


# 18/11/2026: a troca rápida de vez vira JUNTAS; e a divisão que ela escolheu
def _palavras_song(*frases):
    """frases de palavras com tempo: [(começo, fim, quem), ...] por frase"""
    lines = []
    for ws in frases:
        lines.append({"start": ws[0][0], "end": ws[-1][1], "text": " ".join("la" for _ in ws), "singers": sorted({q for *_, q in ws}),
                      "wordSingers": [[q] for *_, q in ws], "words": [[a, b] for a, b, _ in ws]})
    return {"members": [{"id": "a"}, {"id": "b"}, {"id": "c"}], "lines": lines}


def test_um_pedacinho_do_outro_lado_no_meio_fica_com_o_lado_das_vizinhas():
    ls = {"a": dueto.VOICEPARTS, "b": dueto.YOU, "c": dueto.VOICEPARTS}
    # a canta, b entra 0,8 s colado, a volta: (20/11/2026: a vez mínima) o pedaço de b fica com quem canta em volta
    song = _palavras_song([(0, 1, "a"), (1.1, 2, "a"), (2.2, 3.0, "b"), (3.2, 4, "c"), (4.1, 5, "a")])
    assert dueto.palavras(song, ls) == [["voiceparts"] * 5]
    # e as partes da YOU (o que o cover silencia da voz dela) não têm mais esse pedaço
    assert dueto.partes(song, ls, dueto.YOU) == []


def test_troca_longa_ou_solta_fica_como_e():
    ls = {"a": dueto.VOICEPARTS, "b": dueto.YOU, "c": dueto.VOICEPARTS}
    longa = _palavras_song([(0, 1, "a"), (1.1, 3.0, "b"), (3.1, 5.5, "b"), (5.6, 7, "a")])     # 4,4 s de b: é a vez dela
    assert dueto.palavras(longa, ls) == [["voiceparts", "you", "you", "voiceparts"]]
    curta = _palavras_song([(0, 1, "a"), (1.1, 2.0, "b"), (2.1, 3.0, "b"), (3.1, 4, "a")])     # 1,9 s colada: não dá para trocar
    assert dueto.palavras(curta, ls) == [["voiceparts"] * 4]
    solta = _palavras_song([(0, 1, "a"), (2.5, 3.0, "b"), (3.1, 4, "a")])                        # b depois de uma pausa
    assert dueto.palavras(solta, ls) == [["voiceparts", "you", "voiceparts"]]
    fim = _palavras_song([(0, 1, "a"), (1.1, 1.6, "b")])                                         # b no fim: nada depois
    assert dueto.palavras(fim, ls) == [["voiceparts", "you"]]


def test_a_divisao_que_ela_escolheu():
    s = _song(IVE)
    ls = dueto.lados(s, "wonyoung", "yujin", ["liz", "rei"])
    assert ls == {"wonyoung": "voiceparts", "yujin": "you", "liz": "voiceparts", "rei": "voiceparts", "gaeul": "you", "leeseo": "you"}
    assert set(dueto.lados(s, "wonyoung", "yujin", []).values()) == {"voiceparts", "you"}   # ninguém mais com ela
    with pytest.raises(ValueError):
        dueto.lados(s, "wonyoung", "yujin", ["yujin"])                                  # a dupla não vai para o lado dela


def test_segundos_de_cada_lado():
    ls = {"a": dueto.VOICEPARTS, "b": dueto.YOU, "c": dueto.VOICEPARTS}
    song = _palavras_song([(0, 1, "a"), (1.1, 2, "a"), (2.2, 3.0, "b"), (3.2, 4, "c")], [(10, 12, "b")])
    assert dueto.segundos_lados(song, ls) == {"voiceparts": 3.5, "you": 2.0, "juntas": 0.0}   # (os 0,8 s de b colados ficam com a)


def test_o_cover_usa_a_divisao_com_que_o_video_foi_feito(tmp_path):
    """com o arquivo ao lado do vídeo, a divisão dele (a que ela escolheu); sem o arquivo (vídeo de antes), a equilibrada"""
    s = _song(IVE)
    escolhida = dueto.lados(s, "wonyoung", "yujin", ["liz"])
    assert dueto.lados_do_video(tmp_path, s, "wonyoung", "yujin") == dueto.lados(s, "wonyoung", "yujin")
    (tmp_path / "video-dueto-wonyoung_yujin.json").write_text(json.dumps({"voiceparts": "wonyoung", "you": "yujin", "lados": escolhida}), encoding="utf-8")
    assert dueto.lados_do_video(tmp_path, s, "wonyoung", "yujin") == escolhida != dueto.lados(s, "wonyoung", "yujin")


def test_a_divisao_recomendada():
    """a bias do lado dela; a mais equilibrada; as fotos são quem mais canta de cada lado"""
    s = _song(IVE)
    a, y, ls = dueto.divisao_padrao(s, "liz")
    assert a == "liz" and ls["liz"] == "voiceparts" and ls[y] == "you"
    tot = {x: sum(IVE[m] for m in ls if ls[m] == x) for x in ("voiceparts", "you")}
    import itertools
    outros = [m for m in IVE if m != "liz"]
    melhor = min(abs(IVE["liz"] + sum(IVE[m] for m in c) - sum(IVE[m] for m in outros if m not in c))
                 for r in range(len(outros)) for c in itertools.combinations(outros, r))
    assert abs(abs(tot["voiceparts"] - tot["you"]) - melhor) < 1e-6, (tot, melhor)   # a mais equilibrada de todas
    assert y == max((m for m in ls if ls[m] == "you"), key=lambda m: IVE[m])
    a2, _, ls2 = dueto.divisao_padrao(s)                       # sem bias: quem mais canta fica do lado dela
    assert a2 == "yujin" and ls2["yujin"] == "voiceparts"
    assert dueto.divisao_padrao(_song({"chanhyuk": 55, "suhyun": 43.5}), "suhyun")[:2] == ("suhyun", "chanhyuk")


def test_voz_guia_do_dueto_e_o_mesmo_video_com_o_audio_guia(tmp_path, monkeypatch):
    """19/11/2026: a voz guia do You & Me: o vídeo do dueto copiado (sem render de novo) com o áudio guia no lugar do
    instrumental, com o mesmo tamanho; o nome não começa com "video-dueto-" (a lista dos prontos não o vê como dupla)"""
    import subprocess

    from app import config, media_check
    pub = tmp_path / "video" / "public" / "musicas" / "x"
    pub.mkdir(parents=True)
    monkeypatch.setattr(config, "VIDEO", tmp_path / "video")
    folder = tmp_path / "songs" / "x"
    folder.mkdir(parents=True)
    run = lambda *a: subprocess.run(["ffmpeg", "-v", "error", "-y", *a], check=True)
    video = folder / "video-dueto-a_b.mp4"
    run("-f", "lavfi", "-i", "color=c=red:s=64x64:d=3", "-f", "lavfi", "-i", "sine=f=220:d=3", "-c:v", "libx264", "-c:a", "aac", "-shortest", str(video))
    run("-f", "lavfi", "-i", "sine=f=880:d=3", "-c:a", "aac", str(pub / "guia.m4a"))
    out = dueto.com_voz(folder, video)
    assert out == folder / "video-comvoz-dueto-a_b.mp4" and out.exists()
    sondar = lambda f, s: subprocess.run(["ffprobe", "-v", "error", "-select_streams", s, "-show_entries", "stream=codec_name,duration", "-of", "csv=p=0", str(f)],
                                         capture_output=True, text=True).stdout.strip()
    assert sondar(out, "v") == sondar(video, "v")            # o vídeo copiado, igual
    assert abs(float(sondar(out, "a").split(",")[1]) - 3) < 0.1
    _, como = media_check.mp4_ok(out)
    assert "índice no começo" in como                        # o celular toca antes de baixar tudo
    # o áudio é o guia (880 Hz), não o do dueto (220 Hz)
    pcm = media_check.pcm(out, 16000)
    freq = np.argmax(np.abs(np.fft.rfft(pcm[:16000]))) * 16000 / len(pcm[:16000])
    assert abs(freq - 880) < 20


def test_sem_audio_guia_nao_faz_a_voz_guia(tmp_path, monkeypatch):
    from app import config
    monkeypatch.setattr(config, "VIDEO", tmp_path / "video")
    (tmp_path / "s").mkdir()
    assert dueto.com_voz(tmp_path / "s", tmp_path / "s" / "video-dueto-a_b.mp4") is None
