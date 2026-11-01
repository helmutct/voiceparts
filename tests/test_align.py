import numpy as np

from app.align import Aligner


def fake(logp):
    a = Aligner.__new__(Aligner)
    a.logp = np.log(np.asarray(logp, dtype=float)); return a


def test_letra_que_o_modelo_ouve_tem_nota_alta():
    # quadros em que a letra 1 é a mais provável
    a = fake([[0.1, 0.8, 0.1]] * 5)
    assert a.confidence([1], [(0, 4)]) > 0.9


def test_letra_que_o_modelo_nao_ouve_tem_nota_baixa():
    # o modelo ouve a letra 2, mas o texto força a letra 1
    a = fake([[0.05, 0.05, 0.9]] * 5)
    assert a.confidence([1], [(0, 4)]) < 0.1
