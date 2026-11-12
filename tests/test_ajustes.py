"""2.20: refazer uma música nunca apaga um ajuste dela."""
import json

from app import ajustes, song


def _line(start, end, text, **kw):
    return {"start": start, "end": end, "text": text, "rom": text, "hasHangul": False, "words": [None] * len(text.split()), **kw}


def _song(lines, **kw):
    return {"artist": "Grupo", "title": "Música", "duration": 60.0, "lines": lines, **kw}


def test_frase_dela_e_atraso_ficam_por_cima_da_versao_nova():
    nova = _song([_line(1.0, 3.0, "oi gente"), _line(4.0, 6.0, "letra errada"), _line(7.0, 9.0, "tchau")])
    dela = _song([_line(1.0, 3.0, "oi gente"), _line(4.2, 6.1, "letra certa", por_ela=True), _line(7.0, 9.0, "tchau")],
                 lyrics_offset=0.5, ajustada_em="2026-11-08T12:00:00Z")
    out, info = ajustes.merge(nova, dela)
    assert [l["text"] for l in out["lines"]] == ["oi gente", "letra certa", "tchau"]
    assert out["lines"][1]["start"] == 4.2 and out["lyrics_offset"] == 0.5 and out["ajustada_em"] == "2026-11-08T12:00:00Z"
    assert info == {"frases_dela": 1, "inteira": False} and not song.problems(out)


def test_o_que_o_pipeline_melhorou_fora_dos_ajustes_continua():
    nova = _song([_line(1.1, 3.0, "oi gente melhor"), _line(4.0, 6.0, "x")])
    dela = _song([_line(1.0, 3.0, "oi gente"), _line(4.0, 6.0, "y", por_ela=True)])
    out, _ = ajustes.merge(nova, dela)
    assert [l["text"] for l in out["lines"]] == ["oi gente melhor", "y"]


def test_frase_dela_sem_par_na_versao_nova_vale_a_versao_dela_inteira():
    nova = _song([_line(1.0, 3.0, "a"), _line(20.0, 22.0, "b")])
    dela = _song([_line(1.0, 3.0, "a"), _line(10.0, 12.0, "dela", por_ela=True)])
    out, info = ajustes.merge(nova, dela)
    assert out == dela and info["inteira"]


def test_sem_ajustes_na_pasta_a_musica_nova_vale(tmp_path):
    nova = _song([_line(1.0, 3.0, "a")])
    assert ajustes.apply(tmp_path, nova) == (nova, None)
    (tmp_path / ajustes.FILE).write_text(json.dumps(_song([_line(1.0, 3.0, "b", por_ela=True)])), encoding="utf-8")
    assert ajustes.apply(tmp_path, nova)[0]["lines"][0]["text"] == "b"


def test_letra_confirmada_por_ela_continua_confirmada():
    # 2.17: "É essa a letra?" → "É sim!": a versão nova não pergunta de novo
    nova = _song([_line(1.0, 3.0, "a")], confirmar_letra=True)
    dela = _song([_line(1.0, 3.0, "a")], ajustada_em="2026-11-08T15:00:00Z")
    out, _ = ajustes.merge(nova, dela)
    assert "confirmar_letra" not in out
    out, _ = ajustes.merge(nova, {**dela, "confirmar_letra": True})
    assert out["confirmar_letra"] is True


def test_quem_canta_escolhido_por_ela_fica_na_versao_nova():
    """3.11: a escolha dela de quem canta numa frase vai para a frase nova do mesmo tempo, e o pipeline não recalcula"""
    from app import membros
    new = _song([_line(1.0, 3.0, "a b"), _line(3.0, 5.0, "c d")])
    for l in new["lines"]:
        l["singers"] = ["karina"]
    hers = _song([_line(1.1, 3.0, "a b"), _line(3.0, 5.0, "c d")])
    hers["lines"][1].update(singers=["winter", "ningning"], quem_por_ela=True)
    out, info = ajustes.merge(new, hers)
    assert out["lines"][1]["singers"] == ["winter", "ningning"] and out["lines"][1]["quem_por_ela"] and not info["inteira"]
    assert out["lines"][0]["singers"] == ["karina"]
    imp = {"linhas": [{"trechos": [{"texto": "a b c d", "quem": ["Karina"]}]}]}
    membros.attach(out["lines"], imp)
    assert out["lines"][1]["singers"] == ["winter", "ningning"] and out["lines"][0]["singers"] == ["karina"]


def test_frase_marcada_por_ela_continua_marcada_na_versao_nova():
    # 12/11/2026: a frase que ela marcou na "Letra errada" é a pergunta do "Me ajuda a conferir?": refazer a música
    # (por outro ajuste dela) não pode apagar a pergunta
    nova = _song([_line(1.0, 3.0, "a"), _line(4.1, 6.0, "b"), _line(7.0, 9.0, "c")])
    dela = _song([_line(1.0, 3.0, "a"), _line(4.0, 6.0, "b", marcada=True), _line(7.0, 9.0, "c")], ajustada_em="2026-11-12T15:00:00Z")
    out, info = ajustes.merge(nova, dela)
    assert [bool(l.get("marcada")) for l in out["lines"]] == [False, True, False]
    assert out["lines"][1]["start"] == 4.1 and not info["inteira"] and not song.problems(out)
