"""2.13: a atualização diária grava as letras novas da LRCLIB num banco pequeno, sem mexer no banco base."""
import pytest
import requests

from app import config, lrclib, lrclib_diario
from tests.test_lrclib import _db, _lrc


def _online(*lrcs):
    return [{"id": 900 + k, "trackName": "Musica", "artistName": "Grupo", "albumName": "Album", "duration": 179.0, "syncedLyrics": l}
            for k, l in enumerate(lrcs)]


@pytest.fixture(autouse=True)
def sem_pausa(monkeypatch):
    monkeypatch.setattr(lrclib_diario, "PAUSE_S", 0)


def test_letra_nova_online_passa_a_ser_achada(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch, [("Grupo", "Musica", _lrc(100.0))])
    base = config.LRCLIB_DB.read_bytes()
    monkeypatch.setattr(lrclib_diario, "search", lambda a, t: _online(_lrc(100.0), _lrc(175.0)))
    assert lrclib_diario.run([("Grupo", "Musica")], today="2026-11-08") == {"musicas": 1, "novas": 1}  # a que já tínhamos não entra de novo
    out, _ = lrclib.entries("Grupo", "Musica", 179.0)
    assert [lid for lid, _ in out] == [-901]        # a nova chega ao fim do áudio; id negativo, nunca cruza com o banco base
    assert config.LRCLIB_DB.read_bytes() == base    # o banco base não muda


def test_uma_vez_por_dia(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch, [])
    monkeypatch.setattr(lrclib_diario, "search", lambda a, t: _online(_lrc(175.0)))
    assert lrclib_diario.due("2026-11-08")
    lrclib_diario.run([("Grupo", "Musica"), ("Grupo", "Musica")], today="2026-11-08")
    assert not lrclib_diario.due("2026-11-08") and lrclib_diario.due("2026-11-09")
    assert lrclib_diario.run([("Grupo", "Musica")], today="2026-11-09")["novas"] == 0   # rodar de novo não duplica


def test_lrclib_fora_do_ar_tenta_de_novo_mais_tarde(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch, [])
    monkeypatch.setattr(lrclib_diario, "search", lambda a, t: (_ for _ in ()).throw(requests.ConnectionError("fora")))
    with pytest.raises(requests.RequestException):
        lrclib_diario.run([("Grupo", "Musica")], today="2026-11-08")
    assert lrclib_diario.due("2026-11-08")
