"""20/11/2026: a bandeja roda com pythonw (sem console). Baixando para a nuvem, cada yt-dlp e fpcalc chamado dali abria
uma janela preta na tela do papai. Os programas de console chamados no caminho do download vão sem janela."""
import subprocess
import sys

import pytest

from app import config, fingerprint, net

SEM_JANELA = 0x08000000   # CREATE_NO_WINDOW


@pytest.fixture
def windows(monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", SEM_JANELA, raising=False)


def _chamadas(monkeypatch, stdout=""):
    vistas = []

    def run(args, **kw):
        vistas.append(kw)
        return subprocess.CompletedProcess(args, 0, stdout=stdout, stderr="")
    monkeypatch.setattr(subprocess, "run", run)
    return vistas


def test_sem_janela_so_no_windows(monkeypatch, windows):
    assert config.sem_janela() == SEM_JANELA
    monkeypatch.setattr(sys, "platform", "darwin")
    assert config.sem_janela() == 0


def test_yt_dlp_sem_janela(monkeypatch, windows):
    vistas = _chamadas(monkeypatch)
    net.run("YouTube", ["yt-dlp", "--version"])
    assert vistas[0].get("creationflags") == SEM_JANELA


def test_fpcalc_sem_janela(monkeypatch, windows):
    vistas = _chamadas(monkeypatch, stdout='{"duration": 180.2, "fingerprint": "AQAA"}')
    assert fingerprint.fingerprint("x.m4a") == (180, "AQAA")
    assert vistas[0].get("creationflags") == SEM_JANELA
