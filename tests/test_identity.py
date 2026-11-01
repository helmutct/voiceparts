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
