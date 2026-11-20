"""A letra é desta gravação? (1.40) A letra candidata é comparada, no mesmo áudio, com letras de
outras músicas (no alinhador, nos mesmos tempos, e no que o Whisper ouviu); ela só vale se vencer todas.

Não há limite tirado de amostra: com 99 alternativas, uma letra errada fica em 1º por acaso 1 vez
em 100 (número estatístico, escolhido pelo risco aceito). Medido no protótipo: letra certa em 1º
com folga (Supernova 0,19 × no máximo 0,03; drivers license 0,48 × 0,09); letra de outra música
do mesmo artista em 3º a 17º.
"""
import hashlib
import random
import re
import sqlite3
import unicodedata
from collections import Counter

import numpy as np

from . import config, lrclib
from .audit import marked
from .identity import key, nfc

ALTERNATIVES = 99


def _plain(s: str) -> str:
    return re.sub(r"\W", "", s.lower())


def script(lines: list[str]) -> str:
    """a escrita dominante ("LATIN", "HANGUL", "CYRILLIC", "CJK"…): o alinhador só lê letras latinas
    (e Hangul romanizado); uma alternativa em outra escrita vira quase nada e ganharia de graça"""
    c = Counter(unicodedata.name(ch, "?").split()[0] for t in lines for ch in t if ch.isalpha())
    return c.most_common(1)[0][0] if c else ""


def _rng(texts: list[str]) -> random.Random:
    """o sorteio repetível: a mesma letra sorteia sempre as mesmas alternativas"""
    return random.Random(int(hashlib.sha1(" ".join(texts).encode("utf-8")).hexdigest()[:8], 16))


def alternatives(texts: list[str], n: int = ALTERNATIVES, db_path=None) -> list[list[str]]:
    """letras de n outras músicas da LRCLIB, na mesma escrita dominante, sorteadas de forma
    repetível a partir da própria letra; nenhuma frase igual a uma da candidata"""
    if db_path is None and config.preparo() == "nuvem":
        return online_alternatives(texts, n)
    db = sqlite3.connect(f"file:{db_path or config.LRCLIB_DB}?mode=ro", uri=True)
    top = db.execute("select max(id) from lyrics").fetchone()[0]
    rng = _rng(texts)
    mine = script(texts)
    own, out = {_plain(t) for t in texts}, []
    for _ in range(n * 200):
        if len(out) == n:
            break
        row = db.execute("select synced_lyrics from lyrics where id >= ? and has_synced_lyrics limit 1", (rng.randrange(top + 1),)).fetchone()
        if not row or not row[0]:
            continue
        lines = [x for _, x in lrclib.timed(nfc(row[0]))]
        lines = [x for x in lines if _plain(x) and _plain(x) not in own]
        if len(lines) >= 15 and script(lines) == mine:
            out.append(lines)
    return out


# na nuvem não há o banco grande nem sorteio por id na API: as outras músicas vêm de buscas por palavras comuns na
# escrita da letra, na ordem do mesmo sorteio repetível. A busca acha a palavra no nome da música, no grupo ou no
# álbum; a letra que volta é de uma música qualquer com ela
WORDS = {
    "HANGUL": """사랑 너 나 우리 밤 꿈 별 눈물 하늘 마음 바람 시간 오늘 내일 그대 안녕 이별 여름 겨울 봄 가을 비 노래
                 친구 하루 기억 너를 나의 세상 빛 바다 길 우리들 첫사랑 행복 거짓말 미안해 고백 그날 너와 다시 혼자
                 처음 마지막 달 눈 꽃 아침 새벽 집 소년 소녀 청춘 고마워 좋아해 보고싶다 그리움 손 춤 불 비밀 약속""".split(),
    "LATIN": """love night heart time life dream fire rain baby world girl home light dance away tonight forever summer
                 never always gone down blue star sky sun moon river road city party money crazy wild young free
                 alone yesterday tomorrow lonely broken angel ghost dark gold kiss lost hold run fly fall sweet
                 amor vida corazon noche cielo tempo saudade coração mundo""".split(),
    "CJK": """君 愛 夢 心 空 花 雨 夜 光 恋 星 世界 未来 涙 風 桜 海 春 夏 秋 冬 月 青 白 赤 声 歌 道 時間 明日 永遠
              我 你 爱 梦 想 他 她 没有 一个 天""".split(),
    "HIRAGANA": """あなた きみ ぼく さくら ありがとう さよなら こころ ゆめ ひかり そら はな あした いつか ずっと もう
                   また まだ ひとり ふたり なみだ かぜ ほし うた おもい""".split(),
    "KATAKANA": """ラブ ハート ドリーム スター ナイト ワールド ガール ボーイ ダンス メモリー ストーリー ソング""".split(),
    "CYRILLIC": """я ты любовь ночь мы небо сердце время город жизнь мама весна зима лето осень дождь солнце звезда
                   море огонь""".split(),
}
PER_WORD = 5   # de cada busca, no máximo 5 músicas: as alternativas não são todas da mesma palavra


def _search_words(texts: list[str], mine: str) -> list[str]:
    """as palavras a buscar; numa escrita sem lista, as palavras mais repetidas da própria letra"""
    if mine in WORDS:
        return list(WORDS[mine])
    count = Counter(w for t in texts for w in re.findall(r"\w{2,}", t.lower()))
    return sorted(count, key=lambda w: (-count[w], w))[:40]


def online_alternatives(texts: list[str], n: int = ALTERNATIVES) -> list[list[str]]:
    """as alternativas na nuvem, buscadas na API da LRCLIB; mesmas regras do banco local
    (mesma escrita, 15 frases ou mais, nenhuma frase igual a uma da candidata) e sem a própria música"""
    import json
    from concurrent.futures import ThreadPoolExecutor
    # 20/11/2026: guardadas pela letra (um ajuste da mesma música não busca de novo)
    guardada = config.SONGS / "_lrclib_alternativas" / f"{hashlib.sha1(json.dumps([texts, n], ensure_ascii=False).encode('utf-8')).hexdigest()}.json"
    if guardada.exists():
        return json.loads(guardada.read_text(encoding="utf-8"))
    rng = _rng(texts)
    mine = script(texts)
    own, out, seen = {_plain(t) for t in texts}, [], set()
    words = _search_words(texts, mine)
    rng.shuffle(words)
    # as buscas de 8 em 8 ao mesmo tempo (eram uma de cada vez, ~10 s), usadas na mesma ordem: o resultado é o mesmo
    respostas, LOTE = {}, 8
    with ThreadPoolExecutor(LOTE) as ex:
        for i, w in enumerate(words):
            if len(out) == n:
                break
            if w not in respostas:
                lote = [x for x in words[i:i + LOTE] if x not in respostas]
                respostas.update(zip(lote, ex.map(lambda x: list(lrclib.api_search({"q": x})), lote)))
            found = list(respostas[w])   # cópia: o sorteio não mexe na resposta
            rng.shuffle(found)
            took = 0
            for r in found:
                lrc = r.get("syncedLyrics")
                k = (lrclib.searchable(r.get("artistName") or ""), lrclib.searchable(r.get("trackName") or ""))
                if not lrc or k in seen or lrc in seen:
                    continue
                seen |= {k, lrc}
                every = [x for _, x in lrclib.timed(nfc(lrc))]
                lines = [x for x in every if _plain(x) and _plain(x) not in own]
                # metade das frases iguais às da candidata: é a própria música (ou outra versão dela)
                if len(lines) >= 15 and len(lines) >= len(every) / 2 and script(lines) == mine:
                    out.append(lines); took += 1
                    if len(out) == n or took == PER_WORD:
                        break
    guardada.parent.mkdir(parents=True, exist_ok=True)
    guardada.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def fit(texts: list[str], other: list[str]) -> list[str]:
    """a letra de outra música encaixada na candidata: para cada frase, a de tamanho mais parecido
    (frases longas demais não cabem na janela e ficariam sem nota, o que favoreceria a candidata).
    Sem repetir frase da outra letra: reduzida a uma ou duas frases, a nota dela oscilava e uma
    entre 99 vencia a letra certa por acaso (1.62). Frase repetida na candidata repete a mesma."""
    free, given, out = list(other), {}, []
    for t in texts:
        if t not in given:
            free = free or list(other)
            given[t] = min(free, key=lambda x: abs(len(x) - len(t)))
            free.remove(given[t])
        out.append(given[t])
    return out


def rank(score, texts: list[str], others: list[list[str]]) -> dict:
    """posição da candidata entre as alternativas (empate conta contra ela)"""
    mine = score(texts)
    theirs = [score(fit(texts, o)) for o in others]
    pos = 1 + sum(t >= mine for t in theirs)
    return {"posicao": pos, "de": len(others) + 1, "nota": round(mine, 3),
            "alternativa_max": round(max(theirs), 3) if theirs else None,
            "alternativa_mediana": round(float(np.median(theirs)), 3) if theirs else None}


def aligner_score(al, lines: list[dict]):
    """a nota do alinhador de uma letra nos tempos de `lines`: mediana, por frase, da concordância das letras"""
    def score(texts: list[str]) -> float:
        confs = []
        for l, txt in zip(lines, texts):
            al.words(txt, l["start"], l.get("sungEnd", l["end"]))
            c = [x for x in al.last_conf if x is not None]
            if c:
                confs.append(float(np.mean(c)))
        return float(np.median(confs)) if confs else 0.0
    return score


def heard_score(heard: list) -> "callable":
    """quanto da letra o Whisper ouviu: a fração das palavras marcantes que ele escutou na música"""
    got = {key(x) for _, x in heard}

    def score(texts: list[str]) -> float:
        ws = [key(w) for t in texts for w in t.split() if marked(w)]
        return sum(w in got for w in ws) / len(ws) if ws else 0.0
    return score


def check(al, lines: list[dict], heard: list) -> dict:
    """duas medidas independentes do áudio (1.45): o alinhador sofre com voz difícil (Whee In "D-DAY":
    5º de 100, com a letra certa), e o Whisper ouve as palavras. Vencer em uma delas prova a letra;
    uma letra errada faz isso por acaso ~2 vezes em 100."""
    texts = [l["text"] for l in lines]
    others = alternatives(texts)
    r = rank(aligner_score(al, lines), texts, others)
    h = rank(heard_score(heard), texts, others)
    return {**r, "ouvida_posicao": h["posicao"], "ouvida": h["nota"], "ouvida_alternativa_max": h["alternativa_max"]}
