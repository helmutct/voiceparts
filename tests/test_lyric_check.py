"""1.40: a letra vale só se vencer, no mesmo áudio, as letras de outras músicas."""
import sqlite3

from app import lyric_check


def test_letra_certa_vence_todas():
    score = lambda texts: 0.2 if texts[0] == "a certa" else 0.03
    r = lyric_check.rank(score, ["a certa", "frase dois"], [["outra um", "outra dois"]] * 99)
    assert r["posicao"] == 1 and r["de"] == 100


def test_empate_conta_contra_a_candidata():
    r = lyric_check.rank(lambda texts: 0.05, ["x"], [["y"]] * 9)
    assert r["posicao"] == 10


def test_letra_errada_nao_fica_em_primeiro():
    score = lambda texts: {"errada": 0.04}.get(texts[0], 0.08 if texts[0] == "certa" else 0.02)
    r = lyric_check.rank(score, ["errada"], [["certa"]] + [["z"]] * 98)
    assert r["posicao"] == 2


def test_encaixe_usa_frase_de_tamanho_parecido():
    assert lyric_check.fit(["abc", "abcdefghij"], ["xy", "xyzwvutsrq", "xyz"]) == ["xyz", "xyzwvutsrq"]


def test_encaixe_nao_reduz_a_outra_letra_a_uma_frase():
    # 1.62: frases de tamanho parecido recebiam todas a mesma frase da outra letra, e a nota dela oscilava
    got = lyric_check.fit(["aaaa", "bbbb", "cccc", "aaaa"], ["wxyz", "klmn", "pqrs", "a"])
    assert got[:3] == ["wxyz", "klmn", "pqrs"]
    assert got[3] == got[0]  # refrão continua refrão


def test_encaixe_recomeca_quando_acabam_as_frases():
    assert lyric_check.fit(["aa", "bb", "cc"], ["xy", "zw"]) == ["xy", "zw", "xy"]


def _db(tmp_path, songs):
    path = tmp_path / "l.sqlite3"
    db = sqlite3.connect(path)
    db.execute("create table lyrics (id integer primary key, synced_lyrics text, has_synced_lyrics int)")
    for i, lines in enumerate(songs, 1):
        db.execute("insert into lyrics values (?, ?, 1)", (i, "\n".join(f"[00:{k:02d}.00] {x}" for k, x in enumerate(lines))))
    db.commit(); db.close()
    return path


def test_alternativas_repetiveis_na_mesma_escrita(tmp_path):
    hangul = [[f"노래 {i} 줄 {k}" for k in range(20)] for i in range(30)]
    latin = [[f"song {i} line {k}" for k in range(20)] for i in range(30)]
    path = _db(tmp_path, hangul + latin)
    cand = [f"우리 노래 {k}" for k in range(10)]
    a = lyric_check.alternatives(cand, 5, path)
    assert a == lyric_check.alternatives(cand, 5, path) and len(a) == 5
    assert all("노래" in s[0] for s in a)


def test_alternativa_em_outra_escrita_fica_de_fora(tmp_path):
    # 1.40: uma letra em russo virava quase nada no alinhador e tirava 0,30 contra drivers license
    russian = [[f"песня {i} строка {k}" for k in range(20)] for i in range(30)]
    latin = [[f"song {i} line {k}" for k in range(20)] for i in range(30)]
    path = _db(tmp_path, russian + latin)
    a = lyric_check.alternatives([f"my song {k}" for k in range(10)], 5, path)
    assert len(a) == 5 and all(s[0].startswith("song") for s in a)
    assert lyric_check.script(["우리 노래"]) == "HANGUL" and lyric_check.script(["песня"]) == "CYRILLIC"


def test_whisper_conta_as_palavras_ouvidas():
    heard = [(1.0, "다가서"), (2.0, "두려움"), (3.0, "supernova")]
    score = lyric_check.heard_score(heard)
    assert score(["다가서 두려움 난"]) == 1.0  # "난" é curta demais para contar
    assert score(["다가서 사랑해"]) == 0.5
    assert score(["전혀 없는 가사들"]) == 0.0


def test_alternativas_sao_lidas_como_as_letras_da_musica(tmp_path):
    # "[tempo] [tempo] frase": a limpeza própria deixava o segundo tempo no texto da alternativa
    path = tmp_path / "l.sqlite3"
    db = sqlite3.connect(path)
    db.execute("create table lyrics (id integer primary key, synced_lyrics text, has_synced_lyrics integer)")
    lrc = "\n".join(f"[00:{i:02}.00] [00:{i:02}.00] frase numero {i} da outra musica" for i in range(20))
    db.execute("insert into lyrics values (1, ?, 1)", (lrc,)); db.commit(); db.close()
    got = lyric_check.alternatives(["uma frase qualquer aqui"], 1, path)
    assert got and not any("[" in x for x in got[0])
