import json
import os
import time

import pytest

from app import limpeza

DIA = 86400


@pytest.fixture
def pc(tmp_path, monkeypatch):
    monkeypatch.setattr(limpeza.config, "SONGS", tmp_path / "songs")
    monkeypatch.setattr(limpeza, "STATE", tmp_path / "limpeza.json")
    now = time.time()

    def song(slug, wav=True, m4a=True, mexida_dias=0):
        f = tmp_path / "songs" / slug; f.mkdir(parents=True)
        if wav: (f / "audio.wav").write_bytes(b"w" * 1000)
        if m4a: (f / "audio.m4a").write_bytes(b"m")
        (f / "relatorio.json").write_text("{}")
        os.utime(f / "relatorio.json", (now - mexida_dias * DIA,) * 2)
        return f
    return now, song


def test_so_sai_o_wav_da_musica_parada_e_com_o_original(pc, monkeypatch):
    now, song = pc
    tocada_ha_pouco = song("tocada-ontem", mexida_dias=100)
    parada = song("parada", mexida_dias=10)
    sem_original = song("sem-original", m4a=False, mexida_dias=100)
    nunca_tocada_velha = song("teste-velha", mexida_dias=90)
    nova = song("nova", mexida_dias=5)
    played = {"tocada-ontem": now - 1 * DIA, "parada": now - 61 * DIA}
    monkeypatch.setattr(limpeza, "_played", lambda base: played)
    posted = []
    r = limpeza.run("x", lambda path, body: posted.append(path) or {"limpas": ["grupo-musica"]}, now=now)
    assert sorted(r["wav_apagados"]) == ["parada", "teste-velha"]
    assert not (parada / "audio.wav").exists() and (parada / "audio.m4a").exists() and (parada / "relatorio.json").exists()
    for f in (tocada_ha_pouco, sem_original, nova):
        assert (f / "audio.wav").exists()
    assert not (nunca_tocada_velha / "audio.wav").exists()
    assert posted == ["/api/pc/limpar"] and r["nuvem"] == ["grupo-musica"]
    # uma vez por semana: logo depois, não roda de novo; uma semana depois, sim
    assert limpeza.run("x", lambda *a: {}, now=now + DIA) is None
    assert limpeza.run("x", lambda *a: {}, now=now + 8 * DIA) is not None
    assert json.loads(limpeza.STATE.read_text(encoding="utf-8"))["ultima"] == now + 8 * DIA


def test_a_separacao_em_cache_e_devolvida_sem_refazer(tmp_path):
    """⚠️ BOUNDARY: separation is an input. `separate()` locates the stems it was
    given; it no longer rebuilds audio.wav or re-runs a separator."""
    from app import separate
    for f in ("vocals.flac", "instrumental.flac"):
        (tmp_path / f).write_bytes(b"cache")
    assert separate.separate(tmp_path) == (tmp_path / "vocals.flac", tmp_path / "instrumental.flac")
    assert (tmp_path / "vocals.flac").read_bytes() == b"cache"


def test_separacao_ausente_falha_dizendo_que_e_entrada(tmp_path):
    import pytest

    from app import separate
    with pytest.raises(FileNotFoundError, match="does not produce one"):
        separate.separate(tmp_path)
