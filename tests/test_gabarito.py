"""1.59: a régua das palavras dentro da frase."""
from app import gabarito

LYRICSFILE = """version: "1.0"
lines:
  - text: Just a smile
    words:
      - text: "Just "
        start_ms: 6070
      - text: "a "
        start_ms: 6467
      - text: smile
        start_ms: 6797
    start_ms: 6070
  - text: sem palavras
    start_ms: 9000
"""


def test_le_as_palavras_com_tempo():
    assert gabarito.words_of(LYRICSFILE) == [{"start": 6.07, "words": [("Just", 6.07), ("a", 6.467), ("smile", 6.797)]}]


def test_tempo_dividido_por_igual_nao_e_gabarito():
    even = [{"start": 0, "words": [("a", 0.0), ("b", 0.5), ("c", 1.0), ("d", 1.5)]}]
    marked = [{"start": 0, "words": [("a", 0.0), ("b", 0.3), ("c", 1.1), ("d", 1.4)]}]
    assert gabarito.interpolated(even) and not gabarito.interpolated(marked)


def test_compara_so_palavras_iguais_na_ordem():
    gab = [{"start": 10, "words": [("Hello", 10.0), ("my", 10.5), ("friend", 11.0)]}]
    song = [{"text": "Hello, my old friend", "words": [[10.1, 10.4], [10.6, 10.9], [10.95, 11.0], None]}]
    assert gabarito.compare(gab, song) == [(10.0, 10.1, True), (10.5, 10.6, False)]


def test_desvio_geral_e_descontado_e_a_primeira_palavra_fica_separada():
    # o pipeline 2 s depois em tudo, e uma palavra de dentro 1,5 s fora
    pairs = [(10.0, 12.0, True), (10.5, 12.5, False), (11.0, 14.5, False), (20.0, 22.0, True), (20.4, 22.4, False)]
    r = gabarito.errors(pairs)
    assert r["desvio_geral_s"] == 2.0 and r["primeira_ate_025s"] == 100.0
    assert r["dentro_ate_025s"] == round(100 * 2 / 3, 1) and r["dentro_acima_1s"] == round(100 / 3, 1)


def test_parte_e_fixa():
    assert gabarito.part(27769140) == gabarito.part(27769140)
    assert {gabarito.part(i) for i in range(20)} == {"medir", "desenvolver"}


def test_desvio_e_descontado_por_musica_antes_de_somar():
    a = gabarito.shifted([(10.0, 10.0, True), (11.0, 11.0, False)])[1]
    b = gabarito.shifted([(10.0, 12.0, True), (11.0, 13.0, False)])[1]  # outra música, 2 s deslocada
    assert gabarito.errors(e=a + b)["ate_025s"] == 100.0

