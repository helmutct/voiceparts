"""2.2: o PC prepara o pedido e envia só o que dá para cantar."""
import json

import pytest

from app import config, preparador


def _folder(situacao="pronta", big=False):
    f = config.SONGS / "grupo-musica"
    f.mkdir(parents=True)
    (f / "relatorio.json").write_text(json.dumps({"situacao": situacao, "musica": {"title": "Música", "artist": "Grupo", "itunes_id": 7}}), encoding="utf-8")
    for name in preparador.FILES:
        (f / name).write_bytes(b"x" * 10)
    # um song.json de verdade: o preparador confere o formato antes de enviar (1.1)
    (f / "song.json").write_text(json.dumps({"artist": "Grupo", "title": "Música", "duration": 9.0, "lines": [
        {"start": 1.0, "end": 2.0, "text": "oi", "rom": "oi", "hasHangul": False, "words": [None]}]}), encoding="utf-8")
    if big:
        with open(f / "video-comvoz.mp4", "wb") as fh:
            fh.truncate(preparador.MAX_BYTES + 1)
    return f


def test_envia_os_arquivos_e_poe_na_biblioteca(monkeypatch):
    sent, posted = [], []
    monkeypatch.setattr(preparador, "_put", lambda path, fh: sent.append(path))
    monkeypatch.setattr(preparador, "_size_online", lambda path: (config.SONGS / "grupo-musica" / path.split("/")[-1]).stat().st_size)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    preparador.send(_folder())
    assert sent == [f"musicas/grupo-musica/{n}" for n in preparador.FILES]
    assert posted == [("/api/pc/musica", {"slug": "grupo-musica", "titulo": "Música", "artista": "Grupo", "itunes_id": 7, "situacao": "pronta"})]


def test_tamanho_diferente_no_ar_nao_entra_na_biblioteca(monkeypatch):
    posted = []
    monkeypatch.setattr(preparador, "_put", lambda path, fh: None)
    monkeypatch.setattr(preparador, "_size_online", lambda path: 3)
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append(path) or {})
    with pytest.raises(IOError):
        preparador.send(_folder())
    assert posted == []


def test_musica_que_nao_da_nao_e_enviada(monkeypatch):
    monkeypatch.setattr(preparador, "_put", lambda path, fh: pytest.fail("enviou"))
    with pytest.raises(ValueError):
        preparador.send(_folder("não dá"))


def test_arquivo_grande_demais_para_um_envio_avisa_antes(monkeypatch):
    monkeypatch.setattr(preparador, "_put", lambda path, fh: pytest.fail("enviou"))
    with pytest.raises(ValueError, match="limite"):
        preparador.send(_folder(big=True))


def test_estado_e_motivo_do_pedido():
    assert preparador.outcome({"situacao": "quase pronta"}) == ("quase pronta", None)
    assert preparador.outcome({"situacao": "não dá", "parou_em": "Letra (existe)"}) == ("não dá", "Letra (existe)")
    assert preparador.outcome({"situacao": "tentar depois", "indisponivel": "YouTube"}) == ("tentar depois", "YouTube")
    assert preparador.outcome({}) == ("erro", None)


def test_pedido_que_falha_no_envio_vira_erro_com_motivo(monkeypatch):
    posted = []
    monkeypatch.setattr(preparador, "run_isolated", lambda q, i, video: {"situacao": "pronta", "slug": "grupo-musica"})
    monkeypatch.setattr(preparador, "send", lambda folder: (_ for _ in ()).throw(IOError("caiu")))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posted.append((path, body)) or {})
    assert preparador.prepare({"id": 3, "artista": "Grupo", "titulo": "Música", "itunes_id": 7}) == ("erro", "envio: caiu")
    assert posted[-1] == ("/api/pc/pedido/3", {"estado": "erro", "slug": "grupo-musica", "motivo": "envio: caiu"})
