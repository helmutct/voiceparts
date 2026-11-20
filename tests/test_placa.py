"""20/11/2026: o trabalho com placa na nuvem. Só separar a voz, ouvir e alinhar pedem placa; o Modal não limita quanto uma
chamada espera uma placa livre, então o app põe o prazo: sem placa começando em ESPERA_PLACA_S, a chamada é cancelada e o
mesmo trabalho roda em CPU. No PC, nada sai daqui."""
import sys
import types

import numpy as np
import pytest

from app import audit, placa


class Chamada:
    def __init__(self, resultado=None, nunca=False):
        self.resultado, self.nunca, self.cancelada, self.object_id = resultado, nunca, False, "fc-1"

    def get(self, timeout=None):
        if self.nunca:
            raise TimeoutError("ainda não")
        return self.resultado

    def cancel(self):
        self.cancelada = True


def _modal_falso(monkeypatch, chamada, comecou=None):
    na, sem = types.SimpleNamespace(), types.SimpleNamespace()
    na.spawn = lambda *a: chamada
    sem.remote = lambda nome, *a: ("na CPU", nome)
    estado = {}
    if comecou:
        estado[f"placa:{chamada.object_id}"] = comecou
    dic = types.SimpleNamespace(get=lambda k: estado.get(k), pop=lambda k, d=None: estado.pop(k, d))
    falso = types.SimpleNamespace(Function=types.SimpleNamespace(from_name=lambda app, f: na if f == "na_placa" else sem),
                                  Dict=types.SimpleNamespace(from_name=lambda n: dic))
    monkeypatch.setitem(sys.modules, "modal", falso)


def test_com_placa_no_prazo_o_resultado_vem_dela(monkeypatch):
    _modal_falso(monkeypatch, Chamada(resultado="da placa"), comecou={"t": 0.0, "placa": "Tesla T4"})
    assert placa.executar("ouvir", 1) == "da placa"


def test_sem_placa_no_prazo_cancela_e_roda_na_cpu(monkeypatch):
    c = Chamada(nunca=True)
    _modal_falso(monkeypatch, c)
    relogio = iter([0.0, 10.0, placa.ESPERA_PLACA_S + 1.0])
    monkeypatch.setattr(placa.time, "time", lambda: next(relogio))
    assert placa.executar("separar", b"x", ".wav") == ("na CPU", "separar")
    assert c.cancelada


def test_placa_que_ja_comecou_nao_e_cancelada_mesmo_demorando(monkeypatch):
    c = Chamada(nunca=True)
    _modal_falso(monkeypatch, c, comecou={"t": 1.0, "placa": "L4"})
    relogio = iter([0.0, placa.ESPERA_PLACA_S + 5.0, placa.ESPERA_PLACA_S + 10.0])
    monkeypatch.setattr(placa.time, "time", lambda: next(relogio))
    vezes = {"n": 0}

    def get(timeout=None):
        vezes["n"] += 1
        if vezes["n"] < 3:
            raise TimeoutError("trabalhando")
        return "terminou na placa"
    c.get = get
    assert placa.executar("ouvir", 1) == "terminou na placa"
    assert not c.cancelada


def test_na_fila_da_nuvem_ouvir_vai_para_a_outra_funcao(monkeypatch):
    monkeypatch.setenv("VP_NUVEM", "1")
    pedidos = []
    monkeypatch.setattr(placa, "executar", lambda nome, *a: pedidos.append(nome) or [[1.5, "ola"]])
    monkeypatch.setattr(audit, "ouvir_local", lambda *a: pytest.fail("na fila da nuvem, não carrega o Whisper aqui"))
    assert audit.heard_words(np.zeros(16000, dtype=np.float32)) == [(1.5, "ola")]
    assert pedidos == ["ouvir"]


def test_dentro_da_funcao_com_placa_e_no_pc_roda_aqui(monkeypatch):
    monkeypatch.setenv("VP_NUVEM", "1")
    monkeypatch.setenv("VP_NA_PLACA", "1")
    assert placa.remoto() is False
    monkeypatch.delenv("VP_NUVEM")
    monkeypatch.delenv("VP_NA_PLACA")
    assert placa.remoto() is False


def test_o_alinhador_e_calculado_uma_vez_por_voz(tmp_path):
    from app import align
    (tmp_path / "vocals.flac").write_bytes(b"voz 1")
    assert align.logp_guardado(tmp_path) is None
    align.guardar_logp(tmp_path, np.ones((5, 3), dtype=np.float32))
    assert align.logp_guardado(tmp_path).shape == (5, 3)
    (tmp_path / "vocals.flac").write_bytes(b"voz 2")   # a voz mudou: o cache não vale mais
    assert align.logp_guardado(tmp_path) is None


def test_na_nuvem_uma_chamada_so_preenche_todos_os_caches(monkeypatch, tmp_path):
    (tmp_path / "audio.m4a").write_bytes(b"m4a")
    chamadas = []

    def executar(nome, dados, lang):
        chamadas.append((nome, dados, lang))
        return {"vocals": b"voz", "instrumental": b"resto", "vazamento_db": -20.0, "ouvidas": [[1.0, "ola"]], "logp": np.zeros((4, 2))}
    monkeypatch.setattr(placa, "executar", executar)
    assert placa.preparar_voz(tmp_path, "korean") is True
    assert chamadas == [("voz", b"m4a", "korean")], "o m4a, e não o WAV de 37 MB; uma chamada só"
    assert all((tmp_path / c).exists() for c in placa.CACHES)
    from app import align
    assert align.logp_guardado(tmp_path).shape == (4, 2)
    assert placa.preparar_voz(tmp_path, "korean") is False, "com os caches, não pede placa de novo"
    assert len(chamadas) == 1


def test_o_vazamento_e_medido_no_trecho_de_voz_mais_forte(tmp_path):
    import soundfile as sf
    from app import separation_check
    sr = 8000
    voz = np.zeros(sr * 120, dtype=np.float32)
    voz[sr * 60:sr * 100] = 0.5 * np.sin(np.arange(sr * 40) / 5)   # a voz forte entre 60 e 100 s
    sf.write(tmp_path / "voz.wav", voz, sr)
    ini, dur = separation_check.janela_da_voz(tmp_path / "voz.wav", segundos=45)
    assert dur == 45 and 55 <= ini <= 60, (ini, dur)
    sf.write(tmp_path / "inst.wav", voz * 0.1, sr)
    vistos = []

    def separar(f):
        vistos.append(sf.info(str(f)).duration)
        return f   # o "separador" devolve o próprio trecho: o vazamento é a razão de energia, −20 dB
    db = separation_check.vazamento_no_trecho(tmp_path / "inst.wav", tmp_path / "voz.wav", separar)
    assert abs(db + 20) < 0.5 and vistos == [45.0], (db, vistos)
