# Project 3 — FieldNote

**Status:** brief written 2 Aug 2026. Core assumptions **already tested against
a live API**, results below. Ready to build.

---

## The problem

Somebody is standing in front of the thing that went wrong. They know exactly
what happened. Their hands are dirty, they're wearing gloves, they're on a
ladder, or they're driving — and the system that needs this information wants
it typed into a form.

So one of two things happens. They type it later from memory, badly. Or they
don't type it at all, and the only record is a WhatsApp voice note in a group
chat that nobody can search.

Every operation has this hole: **the person who knows can't type, and the form
can't listen.**

## What it does

Speak the note. Get the record.

> *"Aisle four, bay seven. Damaged pallet, three cartons crushed on the bottom
> layer, looks like a forklift caught it. Medium severity, not urgent, but it
> needs replacing before the Monday shift. Reference WH4921."*

becomes

| Field | Value | Heard at |
|---|---|---|
| Location | aisle four, bay seven | 1.1–2.6s |
| Issue | damaged pallet | 2.7–4.1s |
| Items affected | 3 | 4.4–4.7s |
| Severity | medium | 11.7–12.0s |
| Needed by | before the Monday shift | 14.3–15.9s |
| Reference | WH4921 | 17.5–18.7s |

**You define the fields.** That is the product, exactly as *you write the
checks* was the product in project 2. A field is a name, a type (text, number,
choice, date, yes/no) and whether it's required. Inspection today, delivery
exception tomorrow, maintenance log next week — no retraining, no labelled data,
no developer.

**Every field cites the audio that produced it.** Click a value, hear the two
seconds it came from. A supervisor can check the number without listening to the
whole note. Same principle as the other two projects: the model writes the
value, the evidence is real.

## Already proven, before writing any product code

Run against the live API on 2 Aug. Test audio generated locally with macOS
`say`; scripts and clips kept in `data/sample/`.

| Assumption | Result |
|---|---|
| Gemini takes audio natively and fills a user-defined schema in **one call** | ✅ 19.3s note → transcript + 7 fields, 1,106 tokens, 7.1s |
| Spoken values get **normalised** | ✅ "three" → `3`, "W H four nine two one" → `WH4921` |
| A field the note never mentions doesn't get invented | ✅ empty value, confidence `0.0` — the project-2 `n/a` lesson, already holding |
| **Per-field timestamps are real, not plausible-looking fabrications** | ✅ **verified against ground truth** — see below |
| Hinglish / code-mixed speech works | ⚠️ works, with one real failure mode — see below |
| **Survives real-world audio, not just studio audio** | ✅ measured to −5 dB SNR — see below |

### The timestamps are real — and I checked properly

A model returning confident-looking timestamps proves nothing; project 2 taught
that the hard way. So: audio was generated with deliberate silences, the true
speech windows measured from audio energy, and the model's claims compared
against them.

| Field | Model said | Ground truth | |
|---|---|---|---|
| location | 3.2–4.3s | 2.9–4.4s | ✅ |
| reference | 9.4–11.4s | 9.6–11.9s | ✅ |
| severity | 16.3–17.2s | 16.1–17.4s | ✅ |

Every window lands inside real speech, within a few hundred milliseconds. The
citation feature is safe to build on.

### Hinglish: works, and here is the failure mode

Code-mixed Hindi/English transcribes and normalises to English fields correctly.
But **English loanwords inside Hindi speech are where it breaks** — and that is
precisely where the domain vocabulary lives:

> "एक **pallet** damaged है" → transcribed as "एक **toilet** damaged है"

Not a curiosity. Every site's vocabulary is exactly these words — pallet,
carton, rack, bay, SKU codes — dropped into a sentence in another language.

**Tested mitigation, and it works:** let the form carry a list of expected site
terms, and pass them with the audio.

| | Result |
|---|---|
| Without site vocabulary | "toilet damaged, cartons crush" ❌ |
| With site vocabulary | "damaged pallet, crushed cartons" ✅ |

So **site vocabulary is a first-class feature**, not a workaround: a field on the
form where you list your locations, equipment names and code prefixes. It is the
voice equivalent of "bring your own data" — you are telling the system what your
world is called.

---

### Robustness — measured, with a real breaking point

The risk flagged when this brief was written: *synthetic TTS audio is much
cleaner than a person on a warehouse floor.* So the note was deliberately
degraded — pink noise (machinery and HVAC are low-frequency, which is harder
than white noise), a reverberant concrete room, phone-band limiting, clipping
from a mic held too close, and combinations — and extraction re-measured.

| Condition | Fields correct |
|---|---|
| Clean | 6/6 |
| Pink noise at 20 / 10 / 5 / 0 dB SNR | 6/6 |
| Reverberant room · phone band · clipped | 6/6 each |
| Phone band + noise, reverb + noise | 6/6 |
| **−5 dB SNR** — noise *louder* than the speech | **6/6** |
| Everything stacked at −5 dB | 6/6 |
| −10 dB SNR | 1/6 |
| −15 dB SNR | 0/6 |

**It holds up far better than expected — down to about −5 dB.** For context, that
is standing next to running machinery.

**But the failure mode below that is the dangerous kind.** It does not error, it
invents. At −10 dB, *"aisle four, bay seven"* came back as *"apartment 4 day
care"*, with the same confident tone as a correct answer.

So this is a product requirement, not a footnote: **estimate the noise floor
locally before sending anything**, and when a recording is below the level where
answers can be trusted, say so plainly and let the person re-record. Cheap
(numpy, no API call), and it is the audio version of the lesson project 2 learned
twice — a system that reports false findings is worse than one that finds nothing.

`scripts/robustness.py` ships so anyone can re-run this on their own recordings.

## Scope

**In, for v1**
- Record in the browser, or upload an audio file
- A noise check before anything is sent, with a plain warning when a recording
  is too noisy to trust
- Build a form: fields, types, required, plus site vocabulary
- One call → transcript + filled fields + per-field audio windows
- Review screen: play any field's audio, correct anything, then save
- Records list, filter, export CSV / JSON / webhook
- Hinglish demonstrated in the demo, not just claimed

**Out, deliberately**
- Live streaming transcription — record-then-send is enough and far simpler
- Speaking back (TTS). This captures data, it doesn't hold conversations
- Speaker diarisation, multi-speaker
- Mobile app. It's a web page; a phone browser can record

## Constraints — unchanged

- **₹0.** Free tier, no GPU, no monthly bill
- **Runs on a laptop**, two commands
- **Stands completely alone.** No dependency on project 1 or 2, no shared
  database, nothing to install first. Exports through open formats, same as
  project 2 — that rule is now permanent
- Apache 2.0, limitations in the README

## Stack

| Need | Choice | Why |
|---|---|---|
| Speech + extraction | Gemini Flash-Lite, audio inline | One call does both. ~32 tokens/second of audio |
| Recording | Browser `MediaRecorder` | No install, works on a phone browser |
| Offline path | `faster-whisper` + Ollama | No torch (CTranslate2). Slower, no per-field timestamps |
| Storage | SQLite | One file |
| UI | Vite + React + TS + Tailwind | Same as project 2 — my tools, not a shared runtime |

## The interesting engineering

Each project has one thing that isn't plumbing.

- Project 1: routing a question to the data source that can actually answer it
- Project 2: deciding what **not** to send
- **Project 3: turning a form somebody typed into a response schema at runtime,
  and getting verifiable provenance back out of an audio stream**

Plus the vocabulary lever, which is the difference between a demo that works in
English and a tool somebody can use on an Indian warehouse floor.

## Risks

| Risk | Handling |
|---|---|
| ~~Real speech is messier than TTS~~ | ✅ **Measured.** Holds to −5 dB SNR across noise, reverb, phone band and clipping. Below −10 dB it invents plausible values, so the app estimates the noise floor and warns rather than guessing. Still worth one real human recording before shipping |
| Long notes push audio over the inline limit | Files API above ~15 MB; a 10-minute note is ~19 MB of 16 kHz mono |
| Browser mic permissions differ across browsers | Test Safari, not just Chrome — this is India, plenty of iPhones |
| Someone speaks a field that isn't on the form | Capture it as an unmatched note rather than dropping it silently |

## Lessons being carried in

1. **Watch someone else use it.** Project 2's worst bug survived seven scripted
   demo takes and died in ninety seconds of Harsh clicking. Get it in front of a
   human early.
2. **Correct output that reads as failure is still a bug.** Twice in project 2.
   If a field is empty, say *why* — not heard, or not on the form.
3. **Measure the claim, don't quote the flattering case.** Project 2's filter
   number was misreported from a single unrepresentative clip.
4. **Clean-clone verified before shipping**, with no `.env` and no key.
5. **A `.env` placeholder shadows a real key forever.** Already solved; port the
   `_first_real` helper over on day one.
