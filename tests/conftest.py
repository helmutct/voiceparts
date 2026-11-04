import pytest

from app import config


@pytest.fixture(autouse=True)
def isolated_data(monkeypatch, tmp_path):
    """nenhum teste escreve no histórico nem nas pastas de música de verdade"""
    monkeypatch.setattr(config, "HISTORY", tmp_path / "historico.sqlite3")
    monkeypatch.setattr(config, "SONGS", tmp_path / "songs")
