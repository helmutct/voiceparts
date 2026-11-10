"""1.53: sem folga, a música fica para depois com o motivo certo; o projeto não escreve no C:."""
import os
import tempfile

import pytest

from app import config, net, official, pipeline, resources


def test_com_folga_nao_ha_problema():
    assert resources.problems(10, 100, 5) == []


def test_cada_falta_tem_o_seu_motivo():
    assert "memória do Windows" in resources.problems(2, 100, 5)[0]
    assert "disco do projeto" in resources.problems(10, 1, 5)[0]
    assert "disco C:" in resources.problems(10, 100, 0.2)[0]
    assert len(resources.problems(2, 1, 0.2)) == 3


def test_espaco_no_c_conta_como_folga_porque_a_paginacao_cresce(monkeypatch):
    monkeypatch.setattr(resources, "commit_free_gb", lambda: 1.0)
    monkeypatch.setattr(resources, "disk_free_gb", lambda path: 14.0)
    resources.check()  # 1 GB + os 13 GB que a paginação pode crescer


def test_sem_folga_a_musica_fica_para_depois(monkeypatch):
    monkeypatch.setattr(resources, "commit_free_gb", lambda: 1.0)
    monkeypatch.setattr(resources, "disk_free_gb", lambda path: 99.0 if path == config.ROOT else 2.0)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["situacao"] == "tentar depois" and "memória do Windows" in rep["indisponivel"]


@pytest.mark.parametrize("error", [MemoryError("x"), RuntimeError("CUDA error: unknown error"), type("AcceleratorError", (Exception,), {})("x")])
def test_falha_de_memoria_vira_tentar_depois_e_nao_defeito(monkeypatch, error):
    monkeypatch.setattr(resources, "check", lambda: None)
    def boom(q):
        raise error
    monkeypatch.setattr(official, "itunes", boom)
    rep = pipeline.run("aespa Supernova", video=False)
    assert rep["situacao"] == "tentar depois" and not rep.get("erro")


def test_defeito_de_verdade_continua_sendo_erro(monkeypatch):
    monkeypatch.setattr(resources, "check", lambda: None)
    monkeypatch.setattr(official, "itunes", lambda q: 1 / 0)
    assert pipeline.run("aespa Supernova", video=False)["situacao"] == "erro"


def test_temporarios_e_modelos_ficam_na_pasta_do_projeto():
    root = str(config.ROOT).lower()
    assert os.environ["TEMP"].lower().startswith(root) and os.environ["TMP"].lower().startswith(root)
    assert os.environ["HF_HOME"].lower().startswith(root)
    assert tempfile.gettempdir().lower().startswith(root)


def test_render_que_cai_e_do_computador_naquele_momento():
    """09/11/2026: o navegador do render caiu no quadro 4316 e a música virou "erro" para sempre; é falha do momento"""
    import subprocess
    caiu = subprocess.CalledProcessError(1, ["npx", "remotion", "render"], stderr=b"The browser crashed while rendering frame 4316, retrying\nError: Protocol error (Page.bringToFront): Session closed.")
    assert resources.out_of_memory(caiu)
    defeito = subprocess.CalledProcessError(1, ["npx", "remotion", "render"], stderr=b"TypeError: Cannot read properties of undefined (reading 'lines')")
    assert not resources.out_of_memory(defeito)
