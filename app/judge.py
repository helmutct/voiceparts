"""A timing judge that needs no model.

⚠️ WHY THIS EXISTS: the forced aligner (MMS) left with the GPU stage, and
`sync.build()` called `al.lines()` unconditionally — so every song crashed with
`AttributeError: 'NoneType' object has no attribute 'lines'` before producing
anything. See the boundary note in `app/audit.py`.

This is the model-free stand-in. It answers the same three questions the
aligner answered, using only the energy envelope of the isolated vocal:

    lines(texts)        -> (start, end) per phrase, or (None, None)
    words(txt, a, b)    -> [[t0, t1], ...] per word inside a phrase window
    last_conf           -> per-word confidence from the last words() call

⚠️ IT IS DELIBERATELY WEAKER THAN THE ALIGNER, AND SAYS SO. A forced aligner
knows *which* word it heard; this knows only *when someone was singing*. So:

- `lines()` segments the vocal into sung runs and maps phrases onto them in
  order. It is reliable when the phrase count matches the run count and
  degrades honestly to (None, None) when it does not.
- `words()` distributes a phrase's words across its window by character count,
  snapped to voice onsets where one is near. That is barely better than the
  uniform fill the engine already measures as the null model (`err_u` in
  sync.py), which is the point: it must not pretend to a precision it lacks.
- `last_conf` reports LOW confidence throughout, so every downstream consumer
  that weighs the aligner discounts this judge accordingly.

The honest consequence: with this judge, more phrases land in `doubts` and
`simplify()` degrades them. That is correct behaviour — the engine says "I am
not sure" instead of inventing word timings. Replacing this with a real
model-free aligner is the open piece of work.
"""
import numpy as np

# One frame is 10 ms, matching `sync._voice_on`.
FRAME_S = 0.01

# A gap this long inside sung audio separates one phrase from the next. Below
# it, a breath or a consonant stop would split a phrase in half.
GAP_S = 0.45

# A run shorter than this is a click or a breath, not a sung phrase.
MIN_RUN_S = 0.35

# Below this, there is no singing to find. `sync._voice_on` thresholds against
# the song's own 95th percentile, which is right for a real vocal but reports
# 100% voice on digital silence — the percentile collapses onto the noise floor.
# An absolute gate first, measured against the -90 dBFS of an empty buffer.
SILENCE_DBFS = -60.0

# What this judge claims about its own word timings. The aligner reported real
# per-word posteriors; this interpolates, so it must not claim more. Consumers
# compare against the uniform-fill null model, and this says "no better".
WORD_CONFIDENCE = 0.1


def sung_runs(on: np.ndarray) -> list[tuple[float, float]]:
    """the stretches where the isolated vocal is sounding, in seconds

    `on` is the boolean per-frame mask from `sync._voice_on`. Runs separated by
    less than GAP_S are joined: a consonant stop is not a phrase boundary.
    """
    if not on.any():
        return []
    edges = np.flatnonzero(np.diff(on.astype(np.int8)))
    bounds = np.concatenate(([0] if on[0] else [], edges + 1, [len(on)] if on[-1] else []))
    runs = [(bounds[i] * FRAME_S, bounds[i + 1] * FRAME_S) for i in range(0, len(bounds) - 1, 2)]

    joined: list[tuple[float, float]] = []
    for a, b in runs:
        if joined and a - joined[-1][1] < GAP_S:
            joined[-1] = (joined[-1][0], b)
        else:
            joined.append((a, b))
    return [(a, b) for a, b in joined if b - a >= MIN_RUN_S]


class EnergyJudge:
    """Where singing happens, with no model.

    Built from the isolated vocal that this project takes as input. It never
    identifies words, so it cannot confirm *that the lyric is right* — only
    *that someone sang here*. `sync.build()` treats it as one vote among
    several, which is the correct weight for what it knows.
    """

    def __init__(self, voice: np.ndarray, on: np.ndarray | None = None):
        if on is None:
            from .sync import _db, _voice_on

            on = _voice_on(voice) & (_db(voice) > SILENCE_DBFS)
        self.runs = sung_runs(on)
        self.last_conf: list[float | None] = []

    def lines(self, texts: list[str]) -> list[tuple[float | None, float | None]]:
        """a window per phrase, or (None, None) where this judge cannot tell

        ⚠️ Only answers when the sung runs and the phrases line up one to one.
        Any other count means the segmentation disagrees with the lyric, and a
        guess there would be worse than an abstention: `sync.build()` treats
        None as "no evidence", which is exactly what this is.
        """
        if len(self.runs) != len(texts):
            return [(None, None)] * len(texts)
        return [(a, b) for a, b in self.runs]

    def words(self, txt: str, start: float, end: float) -> list[list[float] | None]:
        """word windows inside a phrase, by character count, snapped to onsets

        ⚠️ This is close to the uniform fill the engine measures as its null
        model. `last_conf` is set low so nothing mistakes it for a measurement.
        """
        parts = txt.split()
        self.last_conf = []
        if not parts or end <= start:
            return [None] * len(parts)

        widths = [len(p) for p in parts]
        total = sum(widths) or 1
        span, t, out = end - start, start, []
        for w in widths:
            nxt = t + span * w / total
            out.append([round(self._snap(t, start, end), 3), round(min(nxt, end), 3)])
            self.last_conf.append(WORD_CONFIDENCE)
            t = nxt
        return out

    def _snap(self, t: float, lo: float, hi: float, window: float = 0.12) -> float:
        """pull an interpolated onset to a nearby start of singing, if there is one"""
        best = min((abs(a - t), a) for a, _ in self.runs) if self.runs else None
        if best and best[0] <= window and lo <= best[1] <= hi:
            return best[1]
        return t
