"""20/11/2026: ela escolhe tudo no começo (a tela Montar o vídeo), com a música já sendo preparada. O vídeo espera o
"Pronto ✨" dela (até ESPERA_PRONTO_S) e depois sai com o que estiver escolhido; o que não é pedido dela não espera."""
import pytest

from app import escolhas


class Resposta:
    def __init__(self, fotos, status=200):
        self.status_code, self._fotos = status, fotos

    def json(self):
        return {"fotos": self._fotos}


@pytest.fixture
def relogio(monkeypatch):
    t = {"agora": 0.0}
    monkeypatch.setattr(escolhas.time, "monotonic", lambda: t["agora"])
    monkeypatch.setattr(escolhas.time, "sleep", lambda s: t.__setitem__("agora", t["agora"] + s))
    monkeypatch.setenv("APP_UPLOAD_SECRET", "x")
    return t


def test_espera_ate_ela_tocar_em_pronto(monkeypatch, relogio):
    monkeypatch.setenv("VP_PEDIDO", "42")
    vistas = []

    def get(url, **kw):
        vistas.append(url)
        return Resposta({"modo": "grupo", **({"confirmado": "agora"} if len(vistas) >= 4 else {})})
    monkeypatch.setattr(escolhas.requests, "get", get)
    assert escolhas.esperar_o_pronto() == 3 * escolhas.CONFERE_S
    assert vistas[0].endswith("/api/pc/pedido/42/fotos")


def test_sem_pronto_segue_sozinho_depois_do_prazo(monkeypatch, relogio):
    monkeypatch.setenv("VP_PEDIDO", "42")
    monkeypatch.setattr(escolhas.requests, "get", lambda url, **kw: Resposta({"modo": "capa"}))
    assert escolhas.esperar_o_pronto(espera_s=60) == 60


def test_o_que_nao_e_pedido_dela_nao_espera(monkeypatch, relogio):
    monkeypatch.delenv("VP_PEDIDO", raising=False)
    monkeypatch.setattr(escolhas.requests, "get", lambda *a, **k: pytest.fail("não devia perguntar à nuvem"))
    assert escolhas.esperar_o_pronto() is None
