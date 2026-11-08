"""2.23: cada "não dá" dos lotes A a D vira um motivo que ela entende."""
import json

from app import config, motivo


def test_cada_parada_vira_um_motivo():
    assert motivo.code({"parou_em": "Áudio"}) == "sem_oficial"
    assert motivo.code({"parou_em": "Letra (existe)"}) == "sem_letra"
    assert motivo.code({"parou_em": "Letra (não contradiz)"}) == "letra_errada"
    assert motivo.code({"parou_em": "Letra (provada)"}) == "letra_errada"
    assert motivo.code({"parou_em": "Tempos"}) == "defeito"
    assert motivo.code({}) == "defeito"


def test_cantada_em_japones_vence_o_resto():
    # YOASOBI "Idol" parou em Tempos, mas o que ela precisa saber é que é japonês
    f = config.SONGS / "idol"
    f.mkdir(parents=True)
    (f / "whisper.json").write_text(json.dumps([[0, "アイドル"], [1, "完璧"], [2, "嘘"]]), encoding="utf-8")
    assert motivo.code({"parou_em": "Tempos", "slug": "idol"}) == "japones"
