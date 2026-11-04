"""1.33: comparações por nome com nomes difíceis; e o artista pelo MBID quando o nome não bate."""
import pytest

from app import fingerprint
from app.identity import clean_title, key, same_artist, same_title, title_in
from app.official import name_rule


@pytest.mark.parametrize("a,b", [("Pokémon", "Pokemon"), ("ＯＭＧ", "OMG"), ("Hype Boy (feat. X)", "Hype Boy"),
                                 ("아주 NICE", "아주 nice"), ("夜に駆ける", "夜に駆ける"), ("Ditto [Official MV]", "Ditto")])
def test_mesmo_titulo(a, b):
    assert same_title(a, b)


@pytest.mark.parametrize("a,b", [("夜に駆ける", "群青"), ("…", "!!"), ("Love (Without You)", "Love"), ("がける", "かける")])
def test_titulos_diferentes(a, b):
    assert not same_title(a, b)


@pytest.mark.parametrize("t,want", [("I Don't Know (It's Okay)", "I Don't Know (It's Okay)"), ("Rock 'n' Roll", "Rock 'n' Roll"),
                                    ("aespa 'Supernova' MV", "Supernova"), ("NewJeans (뉴진스) ‘Super Shy’ Official MV", "Super Shy"),
                                    ('IVE "I AM" Official MV', "I AM"), ("Song (with Nile Rodgers)", "Song")])
def test_limpa_titulo(t, want):
    assert clean_title(t) == want


def test_nome_dentro_e_palavra_inteira():
    assert title_in("Supernova", "aespa - Supernova (Official Audio)")
    assert not title_in("ETA", "Beta")
    assert not title_in("…", "qualquer coisa")


@pytest.mark.parametrize("itunes,youtube,ok", [
    ("LE SSERAFIM & Nile Rodgers", ["LE SSERAFIM"], True), ("TOMORROW X TOGETHER", ["TOMORROW X TOGETHER"], True),
    ("TOMORROW X TOGETHER", ["TOMORROW"], False), ("BIBI x Jackson Wang", ["BIBI x Jackson Wang"], True),
    ("Beyoncé", ["Beyonce"], True), ("NewJeans", ["NewJeans - Topic"], True), ("IU", ["아이유"], False)])
def test_mesmo_artista_pelo_nome(itunes, youtube, ok):
    assert same_artist(itunes, youtube) is ok


def test_regra_dos_nomes_nao_aceita_titulo_japones_qualquer():
    assert not name_rule({"title": "夜に駆ける", "artist": "YOASOBI", "duration": 200}, {"name": "群青", "channel": "YOASOBI", "duration": 200})


def _rec(title, artists, ids, dur=280.0, score=1.0):
    return {"score": score, "title": title, "artists": artists, "artist_ids": ids, "duration": dur}


def test_artista_em_hangul_confirma_pelo_mbid(monkeypatch):
    # o caso Paul Kim: o AcoustID credita "폴킴"; o MusicBrainz sabe que é o mesmo artista
    monkeypatch.setattr(fingerprint, "lookup", lambda p: [_rec("너를 만나", ["폴킴"], ["8968d1ad"])])
    monkeypatch.setattr(fingerprint, "artist_names", lambda m: ["Paul Kim", "김태형", "폴킴"])
    status, _ = fingerprint.check("x", "Me After You", "Paul Kim", 280)
    assert status == "confirmada"


def test_outro_artista_continua_outra_gravacao(monkeypatch):
    monkeypatch.setattr(fingerprint, "lookup", lambda p: [_rec("Ditto", ["뉴진스"], ["abc"])])
    monkeypatch.setattr(fingerprint, "artist_names", lambda m: ["NewJeans", "뉴진스"])
    status, _ = fingerprint.check("x", "Me After You", "Paul Kim", 280)
    assert status == "outra gravação"


def test_nomes_do_artista_ficam_guardados(monkeypatch, tmp_path):
    from app import net
    calls = []
    monkeypatch.setattr(fingerprint, "ALIASES", tmp_path / "a.json")
    monkeypatch.setattr(fingerprint.time, "sleep", lambda s: None)
    monkeypatch.setattr(net, "get_json", lambda *a, **k: (calls.append(a), ({"name": "Paul Kim", "aliases": [{"name": "폴킴"}]}, {}))[1])
    assert fingerprint.artist_names("m1") == ["Paul Kim", "폴킴"] == fingerprint.artist_names("m1")
    assert len(calls) == 1


@pytest.mark.parametrize("name,ok", [("01. aespa - Supernova", True), ("UNFORGIVEN ft. Nile Rodgers", True), ("UNFORGIVEN (feat", True),
                                     ("IDOL 「アイドル」", True), ("アイドル - Idol", True), ("C | Cookie", True), ("Fine", True),
                                     ("Feel So Fine", False), ("날개 (Feel So Fine)", False), ("Perfect Duet (With Beyoncé)", False)])
def test_nome_da_letra_na_lrclib(name, ok):
    from app.identity import same_song_name
    title = {"01. aespa - Supernova": "Supernova", "IDOL 「アイドル」": "Idol", "アイドル - Idol": "Idol", "C | Cookie": "Cookie"}.get(name)
    title = title or ("UNFORGIVEN" if "UNFORGIVEN" in name else "Perfect" if "Perfect" in name else "Fine")
    assert same_song_name(name, title) is ok


@pytest.mark.parametrize("name,title", [("3D", "3D"), ("2002", "2002"), ("7 rings", "7 rings"), ("01 - 7 rings", "7 rings")])
def test_titulo_que_comeca_com_numero(name, title):
    from app.identity import same_song_name
    assert same_song_name(name, title)


@pytest.mark.parametrize("query,result,ok", [
    ("Bad Bunny Tití Me Preguntó", {"trackName": "Neverita", "artistName": "Bad Bunny"}, False),
    ("Bad Bunny Tití Me Preguntó", {"trackName": "Tití Me Preguntó", "artistName": "Rockabye Baby!"}, False),
    ("TXT Sugar Rush Ride", {"trackName": "Sugar Rush Ride", "artistName": "TOMORROW X TOGETHER"}, True),
    ("Lee Hi Breathe", {"trackName": "BREATHE", "artistName": "LEEHI"}, True),
    ("LE SSERAFIM UNFORGIVEN", {"trackName": "UNFORGIVEN (feat. Nile Rodgers)", "artistName": "LE SSERAFIM & Nile Rodgers"}, True),
    ("Paul Kim Me After You", {"trackName": "Me After You", "artistName": "Paul Kim"}, True),
    ("IU Love wins all", {"trackName": "Love wins all", "artistName": "IU"}, True),
    # 1.45: um dos nomes traduzido, em outra escrita
    ("ASTRO Knock(널 찾아가)", {"trackName": "Knock", "artistName": "ASTRO"}, True),
    ("TAEYEON 만약에", {"trackName": "If", "artistName": "TAEYEON"}, True),
    ("다비치 거북이", {"trackName": "거북이", "artistName": "DAVICHI"}, True),
    ("TAEYEON 만약에", {"trackName": "If (Piano Version)", "artistName": "Mew Piano"}, False),
    ("다비치 거북이", {"trackName": "거북이", "artistName": "다른 가수"}, False),
    ("Bad Bunny Neverita", {"trackName": "Otro Atardecer", "artistName": "Bad Bunny"}, False),
    ("Bad Bunny Tití Me Preguntó", {"trackName": "BAD!", "artistName": "エックスエックスエックステンタシオン"}, False),
    ("Nine Inch Nails Closer", {"trackName": "Closer (feat. Halsey)", "artistName": "ザ・チェインスモーカーズ"}, False),
])
def test_resultado_do_itunes_e_a_musica_pedida(query, result, ok):
    # 1.38: a busca devolvia o primeiro resultado, mesmo que fosse outra música
    from app.official import asked_for
    assert asked_for(result, query) is ok
