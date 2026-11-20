"""20/11/2026: o vídeo de uma música nova só sai com o "Fazer o vídeo" dela. Sem ele, o pipeline para antes do vídeo,
sem esperar ninguém (na nuvem, nada fica ligado esperando), e a música fica em "escolher"; descartada no meio, também
para. O que não é pedido dela (refazer, regressão) não pergunta nada."""
import pytest

from app import escolhas, pipeline


class Resposta:
    def __init__(self, corpo, status=200):
        self.status_code, self._corpo = status, corpo

    def json(self):
        return self._corpo


@pytest.fixture
def pedido(monkeypatch):
    monkeypatch.setenv("VP_PEDIDO", "42")
    monkeypatch.setenv("APP_UPLOAD_SECRET", "x")
    vistas = []

    def responder(corpo):
        def get(url, **kw):
            vistas.append(url)
            return Resposta(corpo)
        monkeypatch.setattr(escolhas.requests, "get", get)
    return responder, vistas


def test_sem_aprovar_para_antes_do_video_sem_esperar(pedido):
    responder, vistas = pedido
    responder({"estado": "preparando", "fotos": {"modo": "grupo"}})
    with pytest.raises(escolhas.Esperando):
        escolhas.confirmar_ou_parar()
    assert len(vistas) == 1 and vistas[0].endswith("/api/pc/pedido/42/fotos"), "pergunta uma vez só, sem ficar esperando"


def test_aprovado_segue(pedido):
    responder, _ = pedido
    responder({"estado": "preparando", "fotos": {"confirmado": "2026-11-20T17:00:00Z"}})
    assert escolhas.confirmar_ou_parar() == "aprovado"


def test_descartado_no_meio_para(pedido):
    responder, _ = pedido
    responder({"estado": "descartado", "fotos": {"confirmado": "x"}})
    with pytest.raises(escolhas.Esperando, match="descartado"):
        escolhas.confirmar_ou_parar()


def test_o_que_nao_e_pedido_dela_nao_pergunta(monkeypatch):
    monkeypatch.delenv("VP_PEDIDO", raising=False)
    monkeypatch.setattr(escolhas.requests, "get", lambda *a, **k: pytest.fail("não devia perguntar à nuvem"))
    assert escolhas.confirmar_ou_parar() is None


def test_parar_nas_escolhas_vira_o_estado_escolher(monkeypatch, tmp_path):
    monkeypatch.setattr(pipeline.config, "SONGS", tmp_path)
    monkeypatch.setattr(pipeline.history, "record", lambda rep: None)
    monkeypatch.setattr(pipeline.resources, "check", lambda: None)

    def _run(rep, *a, **k):
        raise escolhas.Esperando("esperando as escolhas dela")
    monkeypatch.setattr(pipeline, "_run", _run)
    rep = pipeline.run("Grupo Música", video=True)
    assert rep["situacao"] == "escolher" and rep["esperando"] == "esperando as escolhas dela"
