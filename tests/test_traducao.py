"""A tradução em inglês de cada frase pelo post do colorcodedlyrics (o bloco Translation anda junto com o Hangul).
Os posts de verdade de três músicas ficam em tests/dados/traducao: os testes não usam a rede."""
import json
import re
from pathlib import Path

import pytest

from app import ccl, config, traducao
from app.identity import key

DADOS = Path(__file__).parent / "dados" / "traducao"
MUSICAS = ("illit-magnetic", "ive-kitsch", "weeekly-after-school")


def _dados(slug):
    return json.loads((DADOS / f"{slug}.json").read_text(encoding="utf-8"))


def _cobertura(d, alinhar=traducao.alinhar):
    got = alinhar(d["lines"], d["hangul"], d["translation"])
    return len(got) / sum(l["hasHangul"] for l in d["lines"]), got


def _ingenuo(lines, hangul, translation):
    """o casamento exato que não basta: a frase igual a uma linha do post ou a 2-3 linhas seguidas juntas"""
    out = {}
    for i, l in enumerate(lines):
        if not l["hasHangul"]:
            continue
        for j in range(len(hangul)):
            for k in (1, 2, 3):
                if key("".join(hangul[j:j + k])) == key(l["text"]):
                    out.setdefault(i, " ".join(translation[j:j + k]))
    return out


@pytest.mark.parametrize("slug", MUSICAS)
def test_quase_toda_frase_com_hangul_ganha_traducao(slug):
    cob, _ = _cobertura(_dados(slug))
    assert cob >= 0.9, cob


@pytest.mark.parametrize("slug", ("illit-magnetic", "ive-kitsch"))
def test_o_casamento_exato_nao_basta(slug):
    """prova de que o teste acima pega o problema: o casamento ingênuo fica abaixo de 90%"""
    cob, _ = _cobertura(_dados(slug), _ingenuo)
    assert cob < 0.9, cob


def _en(slug, texto):
    d = _dados(slug)
    _, got = _cobertura(d)
    i = next(i for i, l in enumerate(d["lines"]) if l["text"] == texto)
    return got.get(i)


def test_frase_que_junta_duas_linhas_do_post():
    en = _en("illit-magnetic", "끌어당겨, you're my crush, 초능력처럼")
    assert "Pulling me close" in en and "superpower" in en


def test_ad_lib_entre_parenteses_nao_atrapalha():
    assert _en("illit-magnetic", "Wait a minute, 이게 뭐지? (뭐지?)") == "Wait a minute, what is this?"
    assert _en("weeekly-after-school", "시계만 자꾸 보는 걸 (oh-whoa, oh-whoa)") == "I can’t stop looking at the clock"


def test_parte_de_uma_linha_leva_so_a_traducao_dela():
    # "It's our time" é outra frase da música; esta é o resto da linha do post
    assert _en("ive-kitsch", "우린 달라, 특별한 게 좋아") == "It’s our time, we’re different, we like special things"
    # o fim de uma linha e a linha seguinte inteira
    assert _en("ive-kitsch", "그런 것 들엔 좀 점수를 매기지 마") == "When it comes to My Favorite Things Don’t judge them"


def test_metades_da_mesma_linha_levam_a_traducao_inteira():
    for metade in ("달콤한 말", "뒤에 숨긴 너의 의도대로"):
        assert _en("ive-kitsch", metade) == "Sweet words, you have a hidden intention"


def test_numero_e_u_escritos_de_outro_jeito():
    assert _en("ive-kitsch", "우리만의 자유로운 19's kitsch") == "Our own carefree nineteen’s kitsch"
    assert _en("illit-magnetic", "You, you, you, you, you, you, you, you, super 이끌림") == "U U U U U U U U super attractive"


def test_frase_sem_hangul_fica_sem_traducao():
    d = _dados("illit-magnetic")
    _, got = _cobertura(d)
    assert all(d["lines"][i]["hasHangul"] for i in got)


def test_aplicar_troca_a_traducao_velha():
    lines = [{"text": "안녕 친구", "hasHangul": True, "en": "velha"}, {"text": "Hello", "hasHangul": False, "en": "velha"}]
    r = traducao.aplicar(lines, {"Hangul": ["안녕 친구"], "Translation": ["Hi friend"]})
    assert lines[0]["en"] == "Hi friend" and "en" not in lines[1]
    assert r == {"frases": 1, "traduzidas": 1, "cobertura": 1.0}


def test_post_com_blocos_de_tamanhos_diferentes_e_recusado():
    with pytest.raises(ValueError):
        traducao.alinhar([{"text": "안녕", "hasHangul": True}], ["안녕", "친구"], ["Hi"])


def test_pasta_grava_nas_duas_copias(tmp_path, monkeypatch):
    """o song.json da pasta e a cópia que o vídeo lê (video/public/musicas) saem iguais, com `en`"""
    monkeypatch.setattr(config, "VIDEO", tmp_path / "video")
    d = _dados("illit-magnetic")
    folder = config.SONGS / "illit-magnetic"; folder.mkdir(parents=True)
    pub = config.VIDEO / "public" / "musicas" / "illit-magnetic"; pub.mkdir(parents=True)
    t, lines = 1.0, []
    for l in d["lines"]:
        lines.append({"start": t, "end": t + 1.5, "text": l["text"], "rom": l["text"], "hasHangul": l["hasHangul"],
                      "words": [None] * len(l["text"].split())})
        t += 2
    song = {"artist": "ILLIT", "title": "Magnetic", "duration": t + 5, "lines": lines, "letra": {"colorcodedlyrics": "confirma"}}
    (folder / "song.json").write_text(json.dumps(song, ensure_ascii=False), encoding="utf-8")
    (folder / "relatorio.json").write_text(json.dumps({"fontes": {"colorcodedlyrics_post": d["post"]}}), encoding="utf-8")
    monkeypatch.setattr(ccl, "blocks", lambda pid: {"Hangul": d["hangul"], "Translation": d["translation"]} if pid == d["post"] else {})
    assert re.search(r"23/23", traducao.traduzir_pasta("illit-magnetic"))
    a, b = (json.loads((p / "song.json").read_text(encoding="utf-8")) for p in (folder, pub))
    assert a == b and sum("en" in l for l in a["lines"]) == 23


def test_pasta_sem_post_ou_nao_confirmada_nao_muda(tmp_path):
    folder = config.SONGS / "x"; folder.mkdir(parents=True)
    song = {"artist": "a", "title": "b", "duration": 10.0, "letra": {"colorcodedlyrics": "não confirma"},
            "lines": [{"start": 1.0, "end": 2.0, "text": "안녕", "rom": "annyeong", "hasHangul": True, "words": [None]}]}
    (folder / "song.json").write_text(json.dumps(song, ensure_ascii=False), encoding="utf-8")
    assert traducao.traduzir_pasta("x") == "sem post do colorcodedlyrics"
    (folder / "membros.json").write_text(json.dumps({"post": 5}), encoding="utf-8")
    assert traducao.traduzir_pasta("x") == "post 5 não confirmou a letra"
