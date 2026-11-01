from app.identity import same_artist


def test_mesmo_artista():
    assert same_artist("aespa", ["aespa"])
    assert same_artist("LE SSERAFIM & Nile Rodgers", ["LE SSERAFIM", "LE SSERAFIM, Nile Rodgers"])
    assert same_artist("STAYC", ["STAYC", "STAYC, B.E.P, Rado"])
    assert same_artist("Stray Kids", ["Stray Kids - Topic"])


def test_cover_de_outro_artista_e_recusado():
    # mesmo nome e mesma duração não bastam: o artista tem que bater
    assert not same_artist("aespa", ["Kpop Cover Band"])
    assert not same_artist("NewJeans", ["Super Shy Covers", "Piano Dreamers"])
    assert not same_artist("STAYC", [])


def test_sosia_cirilico_vira_latino():
    from app.identity import latinize
    assert latinize("Hеllo") == "Hello"          # "е" cirílico
    assert latinize("재미 좀 볼") == "재미 좀 볼"  # Hangul não muda


def test_grupo_com_x_no_nome_nao_e_colaboracao():
    from app.identity import artist_parts, same_artist
    from app.pipeline import primary_artist
    assert primary_artist("TOMORROW X TOGETHER") == "TOMORROW X TOGETHER"
    assert artist_parts("TOMORROW X TOGETHER") == ["tomorrowxtogether"]
    assert same_artist("TOMORROW X TOGETHER", ["TOMORROW X TOGETHER"])


def test_versoes_ao_vivo_em_outras_linguas():
    from app.identity import is_other_version
    for name in ["Supera - Ao Vivo", "Supera (Ao Vivo)", "Canción (En Vivo)", "Música (Acústico)", "Song (Versão Estendida)"]:
        assert is_other_version(name, "Supera"), name
    assert not is_other_version("Supera", "Supera")
    assert not is_other_version("Live My Life", "Live My Life")   # "live" no título pedido


def test_pasta_sem_acento():
    from app.pipeline import slugify
    assert slugify("Marília Mendonça-Supera") == "marilia-mendonca-supera"
