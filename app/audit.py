"""The judge: where a transcript heard each word, and which words are worth asking about.

⚠️ BOUNDARY (voiceparts): the transcript itself is an INPUT to this project, not
something it produces. The two functions that ran a speech model —
`heard_words` and `ouvir_local` — stayed in the private app, together with the
GPU stage. What lives here is the part that does not need a model: deciding
which words are distinctive enough to check, and matching a word against a
transcript by time and fuzzy text.

`heard` is a list of `(timestamp, word_key)` pairs. Callers obtain it from a
fixture or from whatever produced the transcript — see `scripts/make_fixtures.py`
for a worked example, and `tests/` for the cases it has to satisfy.
"""
from rapidfuzz import fuzz

from .identity import HANGUL, key  # noqa: F401  (key is re-exported: sync.py uses audit.key)


def marked(word: str) -> bool:
    """palavra marcante o bastante para o juiz conferir"""
    k = key(word)
    return bool((HANGUL.search(k) and len(k) >= 2) or len(k) >= 4)


def find(heard, word: str, near: float, lo: float, hi: float, used: set) -> float | None:
    """o tempo em que o juiz ouviu `word` entre lo e hi, o mais perto de `near`"""
    k = key(word)
    c = [(abs(ts - near), j, ts) for j, (ts, x) in enumerate(heard)
         if j not in used and lo <= ts <= hi and fuzz.ratio(x, k) >= 75]
    if not c:
        return None
    _, j, ts = min(c)
    used.add(j)
    return ts


def sung_japanese(slug: str | None) -> bool:
    """o que a transcrição ouviu tem mais kana que Hangul?

    ⚠️ BOUNDARY: reads the supplied transcript; it never produces one. Lyrics
    discarded for kana are not a signal on their own — a Korean song can have
    copies of its Japanese version on LRCLIB ("Gee": 13).
    """
    import json

    from . import config
    from .identity import KANA

    f = config.SONGS / (slug or "_") / "whisper.json"
    if not f.exists():
        return False
    heard = [x for _, x in json.loads(f.read_text(encoding="utf-8"))]
    kana = sum(bool(KANA.search(x)) for x in heard)
    return kana > sum(bool(HANGUL.search(x)) for x in heard)
