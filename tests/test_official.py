import json

from app import official

META = {"title": "Supernova", "artist": "aespa", "duration": 178.9}


def fake_ytdlp(results):
    """simula o YouTube Music: a busca devolve os ids, e cada id devolve os seus dados"""
    def run(*args):
        if "--flat-playlist" in args:
            return [r["id"] for r in results]
        vid = args[-1].split("v=")[-1]
        return [json.dumps(next(r for r in results if r["id"] == vid))]
    return run


def test_cover_com_mesmo_nome_e_duracao_e_recusado(monkeypatch):
    cover = {"id": "c1", "title": "Supernova", "track": "Supernova", "channel": "Kpop Cover Band", "artists": ["Kpop Cover Band"], "duration": 179}
    monkeypatch.setattr(official, "_ytdlp", fake_ytdlp([cover]))
    assert official.topic_audio(META) is None


def test_original_depois_do_cover_e_aceito(monkeypatch):
    cover = {"id": "c1", "title": "Supernova", "track": "Supernova", "channel": "Kpop Cover Band", "artists": ["Kpop Cover Band"], "duration": 179}
    real = {"id": "LCIs3JXb5Aw", "title": "Supernova", "track": "Supernova", "channel": "aespa", "artists": ["aespa"], "duration": 179}
    monkeypatch.setattr(official, "_ytdlp", fake_ytdlp([cover, real]))
    assert official.topic_audio(META)["id"] == "LCIs3JXb5Aw"
