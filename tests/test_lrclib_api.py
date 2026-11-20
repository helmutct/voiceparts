"""Preparo na nuvem (PREPARO=nuvem): sem o banco grande, as letras vêm da API da LRCLIB e passam pelas mesmas
consultas do banco local. As respostas ficam em tests/dados/lrclib_api: os testes não usam a rede."""
import json
from pathlib import Path

import pytest
import requests

from app import config, lrclib, lyric_check, net
from tests.test_lrclib import _db, _lrc

DADOS = json.loads((Path(__file__).parent / "dados" / "lrclib_api" / "respostas.json").read_text(encoding="utf-8"))


class Resp:
    def __init__(self, body, status=200):
        self.body, self.status_code, self.headers = body, status, {}

    def json(self):
        return self.body


class Sessao:
    """a conexão com a LRCLIB, com as respostas gravadas: a busca por grupo e nome, por texto livre, só pelo nome, e
    as buscas por palavra das alternativas"""
    def __init__(self):
        self.pedidos = []

    def request(self, method, url, params=None, headers=None, **k):
        self.pedidos.append((url, dict(params or {}), headers))
        if "artist_name" in params:
            return Resp(DADOS["busca"]["artist_name"])
        if "track_name" in params:
            return Resp(DADOS["busca"]["track_name"])
        if params["q"] == "Grupo Musica":
            return Resp(DADOS["busca"]["q"])
        return Resp(DADOS["palavras"])


@pytest.fixture
def nuvem(monkeypatch, tmp_path):
    monkeypatch.setenv("PREPARO", "nuvem")
    monkeypatch.setattr(config, "LRCLIB_DB", tmp_path / "nao-existe.sqlite3")   # na nuvem não há o banco grande
    monkeypatch.setattr(lrclib, "_online", {})
    s = Sessao()
    monkeypatch.setattr(lrclib, "_session", s)
    return s


def test_preparo_padrao_e_o_computador(monkeypatch):
    monkeypatch.delenv("PREPARO", raising=False)
    assert config.preparo() == "pc"
    monkeypatch.setenv("PREPARO", "nuvem")
    assert config.preparo() == "nuvem"


def test_na_nuvem_a_letra_vem_da_api(nuvem):
    got = lrclib.rows("Grupo", "Musica")
    # a mesma letra nas três buscas entra uma vez; a de outro grupo fica de fora pela mesma busca de texto do banco local
    assert sorted(lid for lid, _, _ in got) == [-904, -901]
    out, info = lrclib.entries("Grupo", "Musica", 179.0)
    assert [lid for lid, _ in out] == [-901] and info["descartadas"]["versão"] == 1   # o remix é outra versão
    assert len(nuvem.pedidos) == 3
    assert {tuple(sorted(p)) for _, p, _ in nuvem.pedidos} == {("artist_name", "track_name"), ("q",), ("track_name",)}
    assert all(h["User-Agent"] == config.USER_AGENT and u == lrclib.API for u, _, h in nuvem.pedidos)
    lrclib.rows("Grupo", "Musica"); lrclib.plain_entries("Grupo", "Musica", 179.0)
    assert len(nuvem.pedidos) == 3   # uma vez por música em cada processo


def test_na_nuvem_letra_sem_tempo_vem_da_api(nuvem):
    got = lrclib.plain_entries("Grupo", "Musica", 180.0)
    assert sorted(lid for lid, _ in got) == [-903, -901]
    assert dict(got)[-903] == ["sem tempo um", "sem tempo dois"]   # "[Refrão]" não é frase


def test_lrclib_fora_do_ar_e_tentar_depois(nuvem, monkeypatch):
    monkeypatch.setattr(net.time, "sleep", lambda s: None)
    monkeypatch.setattr(nuvem, "request", lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError("fora")))
    with pytest.raises(net.Unavailable):
        lrclib.rows("Grupo", "Musica")
    monkeypatch.setattr(nuvem, "request", lambda *a, **k: Resp({"erro": 1}, 503))
    with pytest.raises(net.Unavailable):
        lrclib.plain_entries("Grupo", "Musica", 179.0)


def test_na_nuvem_alternativas_na_mesma_escrita_e_repetiveis(nuvem):
    cand = DADOS["candidata"]
    alts = lyric_check.alternatives(cand, n=4)
    assert len(alts) == 4 and nuvem.pedidos and all(p["q"] in lyric_check.WORDS["HANGUL"] for _, p, _ in nuvem.pedidos)
    assert all(lyric_check.script(a) == "HANGUL" and len(a) >= 15 for a in alts)
    # nem a própria música, nem a letra latina, nem a curta, nem a mesma música duas vezes
    assert all(a[0].startswith("다른 노래") for a in alts) and len({a[0] for a in alts}) == 4
    assert lyric_check.alternatives(cand, n=4) == alts
    assert lyric_check.alternatives(cand + ["mais uma"], n=4) != alts   # outra letra, outro sorteio


def test_no_computador_nao_usa_a_rede(tmp_path, monkeypatch):
    monkeypatch.delenv("PREPARO", raising=False)
    monkeypatch.setattr(lrclib, "_online", {})
    fora = lambda *a, **k: (_ for _ in ()).throw(AssertionError("pedido à rede"))
    monkeypatch.setattr(requests.Session, "request", fora)
    monkeypatch.setattr(requests, "request", fora)
    _db(tmp_path, monkeypatch, [("Grupo", "Musica", _lrc(175.0))])
    out, _ = lrclib.entries("Grupo", "Musica", 179.0)
    assert [lid for lid, _ in out] == [1]
