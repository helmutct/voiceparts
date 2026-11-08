"""3.1: o perfil de cada grupo: ler, gravar conferindo o formato, e achar o membro por qualquer nome."""
import pytest

from app import config, grupo


@pytest.fixture(autouse=True)
def pasta(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA", tmp_path)


BLACKPINK = {"group": "BLACKPINK", "bias": "rose", "members": [
    {"id": "jisoo", "name": "JISOO", "aliases": ["Jisoo", "지수"], "color": "#c497c5"},
    {"id": "jennie", "name": "JENNIE", "aliases": ["Jennie", "제니"], "color": "#ec6d6d"},
    {"id": "rose", "name": "ROSÉ", "aliases": ["Rosé", "Rose", "로제"], "color": "#f5d2a6"},
    {"id": "lisa", "name": "LISA", "aliases": ["Lisa", "리사"], "color": "#ffe17a"}]}


def test_grava_e_le_o_mesmo_perfil():
    p = grupo.save(BLACKPINK)
    assert p.name == "blackpink.json" and grupo.load("BLACKPINK") == BLACKPINK
    assert grupo.load("Outro Grupo") is None


def test_acha_o_membro_por_qualquer_nome():
    for nome in ("Rosé", "Rose", "ROSÉ", "로제", "rose"):
        assert grupo.member(BLACKPINK, nome)["id"] == "rose"
    assert grupo.member(BLACKPINK, "Wendy") is None


@pytest.mark.parametrize("estrago, motivo", [
    (lambda p: p["members"][0].update(color="roxo"), "cor inválida"),
    (lambda p: p["members"][1].update(id="jisoo"), "id repetido"),
    (lambda p: p["members"][1]["aliases"].append("Rose"), "serve para"),
    (lambda p: p.update(bias="wendy"), "não é um membro"),
    (lambda p: p.update(members=[]), "sem membros"),
])
def test_perfil_estragado_nao_e_gravado(estrago, motivo):
    import copy
    p = copy.deepcopy(BLACKPINK)
    estrago(p)
    with pytest.raises(ValueError, match=motivo):
        grupo.save(p)


def test_nome_do_arquivo():
    assert grupo.slug("LE SSERAFIM") == "le-sserafim" and grupo.slug("(G)I-DLE") == "g-i-dle"
