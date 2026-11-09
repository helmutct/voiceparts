"""3.13: o "Seja um membro": as partes só do membro e o volume da voz com o fade de 20 ms por fora delas."""
import numpy as np

from app import seja


def _l(start, end, text, singers, words, ws=None):
    l = {"start": start, "end": end, "text": text, "rom": text, "hasHangul": False, "singers": singers, "words": words}
    if ws:
        l["wordSingers"] = ws
    return l


def test_partes_so_dele_juntas_e_com_o_atraso_da_letra():
    song = {"lyrics_offset": 0.5, "lines": [
        _l(1.0, 2.0, "a b", ["karina"], [[1.0, 1.4], [1.5, 1.9]]),                       # dele: as duas palavras, juntas
        _l(3.0, 4.0, "c d", ["karina", "ningning"], [[3.0, 3.4], [3.5, 3.9]]),           # com outra: a voz fica
        _l(5.0, 6.0, "e (f)", ["karina", "ningning"], [[5.0, 5.4], [5.5, 5.9]], [["karina"], ["ningning"]]),  # troca no meio
        _l(7.0, 8.0, "g", ["all"], [[7.0, 7.9]]),
    ]}
    assert seja.partes(song, "karina") == [(1.5, 2.4), (5.5, 5.9)]
    assert seja.partes(song, "winter") == []


def test_ganho_zero_dentro_e_fade_por_fora():
    sr = 1000
    g = seja.ganho(3000, sr, [(1.0, 2.0)], 0.02)
    assert g[1000:2001].max() == 0                      # a parte dele inteira sem voz
    assert g[979] > 0.9 and 0 < g[990] < 1 and g[2010] > 0 and g[2025] == 1   # o fade fica por fora
    assert g[:970].min() == 1 and g[2030:].min() == 1   # o resto intacto
    assert np.all(seja.ganho(100, sr, [], 0.02) == 1)
