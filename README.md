# FieldNote

**Speak the note. Get the record.** Runs on a laptop, costs nothing.

The person who knows what happened is standing in front of it with gloves on,
hands dirty, halfway up a ladder. The system that needs the information wants it
typed into a form. So it gets typed later from memory, badly — or it stays a
voice note in a group chat that nobody can search.

Define the fields you want captured. Speak. Every value comes back with the
audio it was heard in, so you can check it in two seconds.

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

Click any value and it plays those seconds back. The model writes the value; the
evidence is real audio you can hear.

## It speaks how your people speak

English, Hindi, or both in one sentence — code-mixed speech transcribes and fills
English fields correctly.

The failure mode worth knowing about is **English loanwords inside Hindi
speech**, which is exactly where site vocabulary lives:

> "एक **pallet** damaged है" → heard as "एक **toilet** damaged है"

So every form carries a **site vocabulary** — your locations, equipment names,
code prefixes. Measured:

| | Result |
|---|---|
| Without site vocabulary | "toilet damaged, cartons crush" ❌ |
| With site vocabulary | "damaged pallet, crushed cartons" ✅ |

It is the voice equivalent of bring-your-own-data: you are telling the system
what your world is called.

## How noisy can it be before it stops working?

Measured, not assumed. `scripts/robustness.py` degrades a known note the ways a
real site does — pink noise (machinery is low-frequency, harder than white), a
reverberant concrete room, phone-band limiting, clipping from a mic held too
close — and re-checks extraction.

| Condition | Fields correct |
|---|---|
| Clean | 6/6 |
| Pink noise at 20 / 10 / 5 / 0 dB SNR | 6/6 |
| Reverberant room · phone band · clipped | 6/6 each |
| **−5 dB SNR** — noise *louder* than the speech | **6/6** |
| Everything stacked at −5 dB | 6/6 |
| −10 dB | 1/6 |
| −15 dB | 0/6 |

It holds up to about **−5 dB**, which is standing next to running machinery.

**The failure past that is the dangerous kind: it does not error, it invents.**
At −10 dB, *"aisle four, bay seven"* came back as *"apartment 4 day care"*,
stated as confidently as a correct answer.

So the app checks the noise floor locally before spending anything, and refuses
rather than guessing. Run it on your own recordings:

```bash
python scripts/robustness.py            # the full sweep
python scripts/robustness.py --quick    # three conditions
```

**The gate is deliberately biased toward letting audio through.** Wrongly
refusing good audio makes the app useless; wrongly passing degraded audio
produces a warning telling you to check each value — which you can, because
every value plays back. Only recordings that collapse entirely are blocked.

## Quickstart

```bash
git clone https://github.com/Harshsoni-anlt/fieldnote-voice
cd fieldnote-voice
cp .env.example .env        # add a free Gemini key: https://aistudio.google.com/apikey
./run.sh
```

Open <http://localhost:5174>. A note is already read and waiting, so the app
shows the product working before you set anything up.

Needs Python ≥ 3.11 and Node ≥ 18; `run.sh` creates the virtualenv and installs
both sides on first run.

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

**One call does transcription and extraction**, and audio costs about 32 tokens
per second, so a one-minute note is roughly 2,000 tokens.

**No ffmpeg.** `AudioContext` in the browser already decodes webm, mp3, m4a, wav
and ogg, so recordings and uploads are decoded, mixed to mono, resampled to
16 kHz and encoded as WAV before they are sent. The server only ever sees plain
WAV and needs four Python packages.

## Honest limitations

- **A model is not a stenographer.** It miscounts, and it is confident when it
  is wrong. Every value sits beside the audio it came from precisely so a human
  can check it, and the dashboard measures how often one had to.
- **Below about −10 dB SNR it invents rather than fails.** The noise check
  exists for this and is coarse — calibrated on eleven synthetic conditions from
  one source clip. It catches "you cannot trust this"; it does not grade audio.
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

None need an API key or a network.

## Independent by design

This is the third system I've built this way, and **it has no dependency on any
of the others** — no shared runtime, no shared database, nothing to install
first. Records leave through CSV, JSON or a webhook you point anywhere.

What carries across is the discipline, not the architecture: answers cite real
evidence, limitations go in the README, you bring your own data, and it runs on
a laptop for nothing.

## License

Apache 2.0.
