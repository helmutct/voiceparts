import pytest

from app import config, resources


@pytest.fixture(autouse=True)
def isolated_data(monkeypatch, tmp_path):
    """nenhum teste escreve no histórico nem nas pastas de música de verdade"""
    monkeypatch.setattr(config, "HISTORY", tmp_path / "historico.sqlite3")
    monkeypatch.setattr(config, "SONGS", tmp_path / "songs")
    # os testes não dependem da folga real deste computador
    monkeypatch.setattr(resources, "commit_free_gb", lambda: 99.0)
    monkeypatch.setattr(resources, "disk_free_gb", lambda path: 99.0)
