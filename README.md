# FieldNote

**Speak the note. Get the record.**

FieldNote turns a spoken field note into a structured record, using fields you
define. It runs on your laptop and you use it in the browser. The audio goes to
the Gemini API, where one call transcribes it and fills the form.

Every value comes back with the start and end time the model gives for it, and a
click plays those seconds back so you can check it.

A worked example with its field table is [further down](#you-define-the-fields).

## Run it

Needs Python 3.11 or newer, Node.js 18, 20 or 22+, and a Gemini API key.
`run.sh` is a bash script, run so far only on macOS.

```bash
git clone https://github.com/Harshsoni-anlt/fieldnote-voice
cd fieldnote-voice
cp .env.example .env        # add a Gemini API key (free tier, no card when I set this up): https://aistudio.google.com/apikey
./run.sh
```

`run.sh` creates the virtualenv, installs both sides on first run, and starts
the API on port 8001 and the UI on port 5174. Put the key in `.env` before
running. If you add it later, stop `run.sh` and start it again.

Open <http://localhost:5174>. With a key set, the first start sends the bundled
sample note (`data/sample/note.wav`) through the first built-in form, one API
call, so a filled record shows up on the dashboard a few seconds after the
first start. After that, pick a form or build your own, record or upload a
note, check each value against its audio, and save. Records export as CSV or
JSON.

## Measured limits

- **Scope.** It does not run offline: `PROVIDER=ollama` returns an error.
  Single user, SQLite, no auth.
- **Noise.** No dB limit is stated for noise. The noise results, and the spread
  of the local noise check over 20 draws of the noise, are in
  [How noisy can it be before it stops working?](#how-noisy-can-it-be-before-it-stops-working).
  They come from one note in a synthetic voice. No real speaker has been
  tested.
- **Refusals.** A local check runs before any API call. It refuses a silent
  recording and any recording it classes as unusable. The
  [offline tests](#tests) check that a silent recording is refused and that
  noise with no speech in it is classed unusable. They need no key.
- **Timings.** The start and end time that comes back with each value is the
  model's own estimate. `docs/BRIEF.md` records one check, on one clip and three
  fields; nothing in the repo re-runs it.

---

## Why this exists

The person who knows what happened is standing in front of it with gloves on,
hands dirty, halfway up a ladder. The system that needs the information wants it
typed into a form. So it gets typed later from memory, badly — or it stays a
voice note in a group chat that nobody can search.

---

## You define the fields

That is the product. A field is a name, a type (text, number, one-of-a-list,
date, yes/no) and whether it's required. Damage report today, delivery exception
tomorrow, equipment check next week — no retraining, no labelled data, no
developer.

The form becomes the model's response schema at request time, so it is answering
*your* questions, not questions somebody guessed at.

> *"Aisle four, bay seven. Damaged pallet, three cartons crushed on the bottom
> layer. Medium severity, needs replacing before the Monday shift. Reference
> WH4921."*

| Field | Value | Heard at |
|---|---|---|
| Location | aisle four, bay seven | 1.1–2.6s |
| What is wrong | damaged pallet | 2.7–4.1s |
| Items affected | 3 | 4.4–4.7s |
| Severity | medium | 11.7–12.0s |
| Needed by | before the Monday shift | 14.3–15.9s |
| Reference | WH4921 | 17.5–18.7s |

An illustration: these timings come from an early run whose output was not saved.
Click any value and it plays those seconds back. The model writes the value and
says where it heard it; the audio is real, and the window is the model's estimate.

## It speaks how your people speak

English, Hindi, or both in one sentence. On one synthetic Hinglish clip, with the site
vocabulary below, the location and the issue came back correctly as English fields.

The failure mode worth knowing about is **English loanwords inside Hindi
speech**, which is exactly where site vocabulary lives:

> "एक **pallet** damaged है" → heard as "एक **toilet** damaged है"

So every form carries a **site vocabulary** — your locations, equipment names,
code prefixes. One run of `scripts/vocab.py` on that clip, with the script's own
prompt rather than the app's; its output is not saved:

| | Result |
|---|---|
| Without site vocabulary | "toilet damaged, cartons crush" ❌ |
| With site vocabulary | "damaged pallet, crushed cartons" ✅ |

It is the voice equivalent of bring-your-own-data: you are telling the system
what your world is called.

## How noisy can it be before it stops working?

`scripts/robustness.py` takes one note and degrades it with pink noise, a
synthetic reverberant room, phone-band limiting and clipping. It sends each
version to the model and counts the fields that come back right. It also
records what the app's local noise check does with the same audio.

| Condition | Lenient | Strict | Local noise check on that clip |
|---|---|---|---|
| Clean | 6/6 | 5/6 | passes |
| Pink noise at 20 dB SNR | not measured | not measured | passes |
| Pink noise at 10 / 5 dB SNR | 6/6 each | 6/6 each | passes |
| Pink noise at 0 dB SNR | 6/6 | 5/6 | passes with a warning |
| Pink noise at −5 dB SNR | 6/6 | 6/6 | passes with a warning |
| Pink noise at −10 dB SNR | 1/6 | 0/6 | refuses |
| Pink noise at −15 dB SNR | 0/6 | 0/6 | refuses |
| Reverberant room alone | not measured | not measured | passes |
| Phone band · clipped | 6/6 each | 6/6 each | passes |
| Phone band + noise at 10 dB · reverb + noise at 5 dB | 6/6 each | 6/6 each | passes |

What this is: one clip (`data/sample/note.wav`, 19 seconds, English, a
synthetic voice), one run per condition, on 10 December 2026 with
`gemini-3.5-flash-lite`. The noise is one fixed draw (seed 0) scaled to each
level, so every noise row is the same noise at a different volume. The sweep
sends its own prompt and six fixed fields; it does not go through a form built
in the app. 11 of the 13 conditions were answered. Pink noise at 20 dB and the
reverberant room alone got a 503 from the API and were not measured. No real
speaker has been tested. Every value and transcript is in
[`docs/robustness-results.json`](docs/robustness-results.json).

**How a field is scored.** Each condition gets two scores. Lenient: every key
word of the field is there. The location needs both "aisle 4" and "bay 7", the
issue both "damaged" and "pallet", the quantity "3", the severity "medium",
the due value "Monday" and the reference "WH4921". "isle" is accepted for
"aisle".
Strict: the same key words with "aisle" spelt as the note says it, and a value
that adds a word the note never says counts as wrong. That rule applies to
every field. Digits count as the number words, and "and" and "with" are
ignored. The strict score makes no allowance for spelling.

The two scores differ in three rows. Clean is 5 of 6 strict: the sixth is the
right place spelt "isle 4, bay 7". 0 dB is 5 of 6 strict: the issue came back
as "damaged pallet, crushed heartens, torn shrink wrap", and nobody said
"heartens". −10 dB is 1 of 6 lenient: the due value "Monday, May 9th" has the
right day and a date the note never gives.

The scoring rules were written after the outputs were seen; the raw outputs are
in the results file, and the re-score command needs no key. The earlier
figures, including those in the console log
[`docs/robustness-run.txt`](docs/robustness-run.txt), came from a check that
accepted any one matching word, and these replace them.

The note in `data/sample/note.wav` is longer than the example quoted near the
top of this page, and its written text is not in the repo. The strict rule
takes the note's words from this run's transcripts, where five conditions
return the same text word for word, numerals aside. That text is `NOTE` in
`scripts/robustness.py`.

```bash
python scripts/robustness.py --selftest
python scripts/robustness.py --rescore docs/robustness-results.json
```

Run these with the virtualenv that `run.sh` creates
(`source .venv/bin/activate`).

On this one draw the lenient score is 6 of 6 at every measured noise level
from 10 dB to −5 dB, and the one strict miss in noise is the misheard word at
0 dB. At −10 dB the model returned no error. It returned a fluent transcript
about a damaged tile, with *"Aisle four, bay seven"* as *"the hall"* and the
reference *WH4921* as *"788-4921"*. The one lenient point is the day, Monday,
with an invented date attached. At −15 dB it returned an empty transcript and
six empty fields.

These are results for one clip and one draw of the noise. They do not give a
dB level down to which extraction works.

### The local noise check is not a dB threshold

The app runs a local check on every recording before any API call and refuses
a recording it classes as unusable. The check computes a modulation index from
the audio and refuses below 0.455. In the table above, the −5 dB clip has an
index of 0.475 and passes with a warning, and the −10 dB clip has 0.4415 and
is refused. Both come from the one noise draw.

I rebuilt the same clip with 20 other draws of the same pink noise (seeds 1 to
20) and ran the check on each. This needs no key and makes no model call:

```bash
python scripts/robustness.py --gate-spread
```

| Level | Passes | Passes with a warning | Refuses | Modulation index, lowest to highest |
|---|---|---|---|---|
| 20 dB | 20 | 0 | 0 | 0.5349 to 0.5435 |
| 10 dB | 20 | 0 | 0 | 0.5295 to 0.5639 |
| 5 dB | 20 | 0 | 0 | 0.5046 to 0.5721 |
| 0 dB | 0 | 17 | 3 | 0.4305 to 0.5368 |
| −5 dB | 0 | 8 | 12 | 0.3477 to 0.4959 |
| −10 dB | 0 | 6 | 14 | 0.2606 to 0.5759 |
| −15 dB | 0 | 3 | 17 | 0.3249 to 0.4773 |

The output is saved in
[`docs/robustness-gate-spread.txt`](docs/robustness-gate-spread.txt).

At −5 dB the check refuses 12 of the 20 draws and passes 8 with a warning. At
−10 dB it refuses 14 and lets 6 through. At 0 dB it refuses 3. At −5 dB the
decision depends on the noise draw, so the check is not a threshold at a given
dB. The model was run on the seed 0 draw only, so nothing here says what it
returns on the other 20. The cut-off was set on this same clip, in an earlier
run whose outputs are not in the repo.

The cut-off is meant to lean toward letting audio through, because a refused
good recording makes the app useless and a passed noisy one still carries a
warning to check each value against its audio. The spread shows it does not do
that reliably: at −5 dB, where the measured draw scored 6 of 6, it refuses 12
of 20 draws.

Re-run the sweep on the sample note:

```bash
python scripts/robustness.py            # the full sweep: needs a Gemini key, 13 API calls
python scripts/robustness.py --quick    # three conditions: needs a key, 3 API calls
```

## Setup notes

**Browsers only allow microphone access on `localhost` or over HTTPS.** That is
a browser rule, not a limitation of this app — `http://localhost:5174` works,
a LAN IP will not.

## The stack, and what it costs

| Layer | Choice | Cost |
|---|---|---|
| Speech + extraction | Gemini Flash-Lite, audio inline | ₹0, no card |
| Recording and decoding | The browser | ₹0 |
| Noise check | numpy, local | ₹0 |
| Storage | SQLite | ₹0 |
| UI | React + Vite + Tailwind | ₹0 |

**One call does transcription and extraction.** Google documents audio input at 32
tokens per second ([Gemini audio docs](https://aistudio.google.com/docs/audio#technical-details)),
so a one-minute note is about 1,920 tokens of audio, plus the prompt and the answer.

**No ffmpeg.** `AudioContext` in the browser already decodes webm, mp3, m4a, wav
and ogg, so recordings and uploads are decoded, mixed to mono, resampled to
16 kHz and encoded as WAV before they are sent. The server only ever sees plain
WAV and needs seven Python packages, listed in `requirements.txt`.

## Honest limitations

- **A model is not a stenographer.** It miscounts, and it is confident when it
  is wrong. Every value sits beside the audio the model says it came from, so a
  human can check it, and the dashboard measures how often one had to.
- **In heavy noise it can invent rather than fail.** On the one measured clip
  and noise draw at −10 dB SNR it returned a wrong location and a wrong
  reference with no error (`gemini-3.5-flash-lite`, 10 December 2026). The
  local noise check is coarse. Its cut-off was set on one source clip, and
  over 20 draws of the same noise its decision goes both ways at −5 dB and at
  −10 dB. It is not a dB limit, so check each value against its audio.
- **Ambiguity is real.** "One pallet damaged, three cartons crushed" against a
  field called *Items affected* is genuinely ambiguous. It picks one and you fix
  it — that is what the review screen is for.
- **Field hints matter more than they look.** "Monday shift se pehle" was heard
  but filed as unmatched until the *Needed by* field spelled out that phrasing.
  The built-in forms show what a good hint looks like.
- **Anything said that no field asked about** is kept in `unmatched` rather than
  dropped. It mattered enough for someone to say it.
- **Single user.** SQLite, one process, no auth.
- **The offline path is not wired up.** `PROVIDER=ollama` needs a local
  speech-to-text step and currently returns a clear error rather than pretending.

## Tests

```bash
python -m backend.audio      # noise gate, silence trimming, slicing
python -m backend.extract    # runtime schema, prompt, coercion
python tests/test_api.py     # API surface, refusals, export routes
```

None need an API key or a network. Run them with the virtualenv that `run.sh`
creates (`source .venv/bin/activate`).

## Independent by design

This is the third system I've built this way, and **it has no dependency on any
of the others** — no shared runtime, no shared database, nothing to install
first. Records leave through CSV, JSON or a webhook you point anywhere.

What carries across is the discipline, not the architecture: answers cite real
evidence, limitations go in the README, you bring your own data, and it runs on
a laptop with a free-tier API key.

## License

Apache 2.0.
