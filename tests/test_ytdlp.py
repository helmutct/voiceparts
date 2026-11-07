"""2.14: o yt-dlp é conferido a cada início e atualizado uma vez por dia."""
import subprocess

from app import ytdlp


def test_confere_ao_iniciar_e_uma_vez_por_dia(monkeypatch):
    calls = []
    monkeypatch.setattr(ytdlp, "STATE", {"dia": None})
    monkeypatch.setattr(ytdlp, "update", lambda: calls.append(1) or {"yt-dlp": ("2026.10.26", "2026.11.05"), "yt-dlp-ejs": ("0.8.0", "0.8.0")})
    assert ytdlp.daily("2026-11-08", force=True) == "yt-dlp conferido: yt-dlp 2026.10.26 → 2026.11.05, yt-dlp-ejs 0.8.0"
    assert ytdlp.daily("2026-11-08") is None             # o mesmo dia: não confere de novo
    assert ytdlp.daily("2026-11-09") is not None         # o dia seguinte: confere
    assert len(calls) == 2


def test_atualizacao_que_falha_nao_para_o_preparador(monkeypatch):
    monkeypatch.setattr(ytdlp, "STATE", {"dia": None})
    monkeypatch.setattr(ytdlp, "update", lambda: (_ for _ in ()).throw(subprocess.CalledProcessError(1, "uv")))
    monkeypatch.setattr(ytdlp, "versions", lambda: {"yt-dlp": "2026.10.26", "yt-dlp-ejs": "0.8.0"})
    assert ytdlp.daily("2026-11-08", force=True).startswith("yt-dlp: não deu para atualizar agora")
