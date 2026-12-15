# voiceparts

Decides **which voice sings which passage**, and renders it as a karaoke video.

Given a timed lyric and an isolated vocal track, it works out where each phrase
and each word is actually sung, who sings it when a group shares a song, and how
to split that song into two balanced parts so two people can sing it together.

**No model runs here.** Speech recognition and vocal separation happen upstream,
outside this repository; what is committed reads the files they leave behind.
The dependency list in `pyproject.toml` is the proof — `numpy`, `librosa`,
`soundfile`, `rapidfuzz`, `pillow`, `opencv`: signal processing and text
matching, with no inference runtime of any kind. `whisper.json` names an **input
file**, and the mentions of Whisper and "the aligner" throughout the code mark
where those inputs come from and how far they can be trusted. See
[the boundary](#the-boundary-what-this-project-does-not-do).

## Where this came from

This is a slice of a private application that has been running since October
2026 and is used daily by one person. It was extracted so that it runs **without
a GPU and without internet**, and published under MIT.

The dated notes throughout the code (`17/11/2026`, `20/11/2026`, and the
threshold measurements) come from that application's development; they are not
retrofitted.

## The boundary: what this project does not do

⚠️ **Acquisition and machine listening are inputs here, not features.**

Separating a vocal from a mix, transcribing it, and forced-aligning a lyric all
need a GPU and a network. They stayed in the private application. `voiceparts`
consumes what they produce:

| input | shape |
|---|---|
| isolated vocal | `vocals.flac` and `instrumental.flac` in the song folder |
| transcript | `whisper.json` — a list of `[timestamp, word]` pairs |
| timed lyric | phrases with start times and per-word timings |

Call something that needs one of these without supplying it and you get a clear
error, never a silent attempt to produce it. The note at the top of
`app/audit.py` states the boundary.

⚠️ **So a search for `whisper` or `aligner` in this code finds consumers, never
a model.** Both names stay because they identify *which upstream tool wrote a
given input* — the engine weighs those sources against each other and has to
name them to do so. The two functions that actually ran a speech model,
`heard_words` and `ouvir_local`, left with the GPU stage and are not in this
history. The tests prove the point: they run on generated fixtures, download
nothing and load nothing.

## What is actually hard here

Not the plumbing — these:

- **Sustained vowels.** An aligner marks a word's end where the consonant stops,
  but the singer holds the vowel. The thresholds that detect this (a 6 dB jump,
  0.3 s minimum) come from measuring **3,953 phrases across 107 songs**: 9% of
  phrases extend, median 0.66 s. See `app/sync.py`.
- **Sources that disagree.** Lyric databases return several submissions for one
  recording, synced against different masters and sometimes against a different
  language's release. Choosing one, and being able to defend the choice, is
  `app/lrclib.py` and `app/ccl.py`.
- **Who sings what.** Member attribution is parsed out of colour-coded HTML,
  where ad-libs nest inside parentheses and shared lines appear as bracketed
  initials. A real HTML parser, not a regex. See `app/membros.py`.
- **Splitting a group in two.** Every member goes whole to one side, chosen so
  both sides end up with a similar number of sung seconds, with a minimum turn
  length so two people can actually follow it. See `app/dueto.py`.

## Running it

```bash
uv run pytest     # 430 tests, ~55 s, no setup required
```

The suite is green from a clean clone: the fixtures are generated rather than
downloaded, and the test secrets fall back to placeholders.

```bash
uv run python -m scripts.make_fixtures    # regenerate the invented ground truth
```

The Worker suite (50 tests) needs its own dependencies and a config, because
`wrangler.jsonc` is gitignored:

```bash
cd cloud
npm install
cp wrangler.example.jsonc wrangler.jsonc   # valid-but-fake ids; no account needed
node --test test/*.test.mjs
```

⚠️ **The fixtures are fiction.** The real ground truth was a dump of 1,590 songs
with word-level timings, plus photographs of real performers — third-party
material that cannot be published. `scripts/make_fixtures.py` generates invented
artists, invented words and deterministic timings in the same shapes, so the
tests exercise the same code paths.

## Layout

| path | what it is |
|---|---|
| `app/` | the engine: sync, attribution, duet split, consensus, render driver (~7,000 lines) |
| `cloud/` | Cloudflare Worker — requests, library, R2 storage, D1 (18 migrations), push |
| `video/` | the Remotion player that draws the lyric |
| `tests/` | 430 Python tests (~4,100 lines); 50 more in `cloud/test/` |
| `scripts/` | fixture generation |

## Configuration

Copy the examples; neither real file is committed:

```bash
cp .env.example .env
cp cloud/wrangler.example.jsonc cloud/wrangler.jsonc
```

`.env` holds the application's own secrets. `wrangler.jsonc` needs a D1 database
id and an R2 bucket name from your own Cloudflare account — this repository
carries nobody's deployment.

## Known gaps

- The forced aligner left with the GPU stage. `app/judge.py` stands in for it
  using the vocal's energy envelope, so the pipeline runs end to end — but it
  only knows *when* someone sang, never *which* word, and it says so through a
  low confidence. More phrases therefore land in "doubt" and lose their
  per-word timings than a real aligner would cause. A model-free aligner that
  identifies words is the open piece of work.
- `app/render.py` drives Remotion through chunked parallel renders; running that
  end to end needs ffmpeg and the Node toolchain.
- Code comments and internal identifiers are in Portuguese, inherited from the
  private application this was split from — as are the `(N.NN)` markers, which
  referenced a design document that is not part of this repository.
  Internationalising the codebase is a planned milestone.

## License

MIT — see [LICENSE](LICENSE).
