"""20/11/2026: o You & Me de qualquer música (solo, banda, dupla, grupo), numa divisão que duas pessoas conseguem cantar,
também numa música rápida (Mamonas Assassinas, "Jumento Celestino"): sem os membros, duas vozes pelas partes da letra (o
refrão junto, as estrofes para o lado que cantou menos); e, para todas, nenhuma vez de um lado mais curta que
VEZ_MINIMA_S colada nas vizinhas."""
import json

import pytest

from app import config, dueto


def frase(t0, texto, dur=2.5, quem=None):
    ws = texto.split()
    passo = dur / len(ws)
    l = {"start": t0, "end": t0 + dur, "text": texto, "words": [[round(t0 + k * passo, 2), round(t0 + (k + 1) * passo, 2)] for k in range(len(ws))]}
    if quem:
        l["singers"] = quem
    return l


def solo():
    """duas estrofes, o refrão, mais duas estrofes e o refrão (pausas de 3 s entre as partes)"""
    lines, t = [], 0.0
    for parte in (["um dois três", "quatro cinco seis"], ["refrão da música", "canta todo mundo"], ["sete oito nove", "dez onze doze"],
                  ["refrão da música", "canta todo mundo"], ["treze catorze", "quinze dezesseis"]):
        for texto in parte:
            lines.append(frase(t, texto)); t += 2.6
        t += 3.0
    return {"title": "Solo", "artist": "Cantor", "lines": lines, "members": []}


def test_sem_membros_o_refrao_e_junto_e_as_estrofes_se_alternam():
    v = dueto.vozes(solo())
    quem = [l["singers"] for l in v["lines"]]
    assert quem[2] == quem[3] == quem[6] == quem[7] == ["all"], "o refrão (as frases repetidas) é dos dois"
    estrofes = [quem[0][0], quem[4][0], quem[8][0]]
    assert estrofes[0] != estrofes[1], "a segunda estrofe é da outra voz"
    assert set(estrofes) == set(dueto.VOZES)
    assert [m["id"] for m in v["members"]] == list(dueto.VOZES)
    assert dueto.vozes(solo()) == v, "a mesma divisão sempre"


def test_o_song_json_do_karaoke_nao_muda():
    s = solo()
    antes = json.dumps(s)
    dueto.vozes(s)
    assert json.dumps(s) == antes


def test_qualquer_musica_tem_you_and_me():
    a, y, ls = dueto.divisao_padrao(solo())
    assert {a, y} == set(dueto.VOZES)
    seg = dueto.segundos_lados(solo(), ls)
    assert seg["voiceparts"] > 0 and seg["you"] > 0 and seg["juntas"] > 0


def test_a_vez_curta_colada_fica_com_o_lado_das_vizinhas():
    """um grupo em que B entra por 2 s no meio de A, sem pausa: duas pessoas não conseguem trocar assim"""
    song = {"lines": [frase(0.0, "a a a a", 5.0, ["a"]), frase(5.2, "b b", 2.0, ["b"]), frase(7.4, "a a a a", 5.0, ["a"]),
                      frase(15.0, "b b b b", 6.0, ["b"])],
            "members": [{"id": "a"}, {"id": "b"}]}
    ls = {"a": dueto.VOICEPARTS, "b": dueto.YOU}
    pl = dueto.palavras(song, ls)
    assert pl[1] == [dueto.VOICEPARTS, dueto.VOICEPARTS]
    assert pl[3] == [dueto.YOU] * 4, "depois de uma pausa, a vez da outra pessoa continua"


def _vezes(song, ls):
    us = []
    for l, lados in zip(song["lines"], dueto.palavras(song, ls)):
        us += [(w[0], w[1], lado) for w, lado in zip(dueto._tempos(l), lados) if w and lado]
    us.sort(key=lambda u: u[0])   # (como a divisão: pelo começo, na ordem das frases no empate)
    out = []
    for a, b, lado in us:
        if out and out[-1][2] == lado and a - out[-1][1] < dueto.VIZINHO_S:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b, lado])
    return out


MUSICAS = sorted((config.VIDEO / "public" / "musicas").glob("*/song.json"))


@pytest.mark.skipif(not MUSICAS, reason="sem a biblioteca neste computador")
def test_em_toda_a_biblioteca_nenhuma_vez_curta_colada():
    ruins = []
    for f in MUSICAS:
        song = json.loads(f.read_text(encoding="utf-8"))
        if not song.get("lines"):
            continue
        _, _, ls = dueto.divisao_padrao(song)
        vs = _vezes(song, ls)
        for j in range(1, len(vs) - 1):
            a, b, lado = vs[j]
            if lado in (dueto.VOICEPARTS, dueto.YOU) and b - a < dueto.VEZ_MINIMA_S and a - vs[j - 1][1] < dueto.VIZINHO_S and vs[j + 1][0] - b < dueto.VIZINHO_S:
                ruins.append(f"{f.parent.name} {a:.1f}-{b:.1f}")
    assert not ruins, ruins[:10]
