#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""How badly can the audio be degraded before extraction stops working?

A clean studio recording proves nothing about a warehouse floor. This takes a
known note, degrades it in the ways a real site actually degrades speech, and
measures what survives — field accuracy and whether the audio timestamps still
land on the words they claim to.

    python scripts/robustness.py            # the full sweep: needs a Gemini key, 13 API calls
    python scripts/robustness.py --quick    # three conditions: needs a key, 3 API calls
    python scripts/robustness.py --selftest                              # check the scorer, no key
    python scripts/robustness.py --rescore docs/robustness-results.json  # re-score a saved run, no key
    python scripts/robustness.py --gate-spread                           # the local noise check over 20 noise draws, no key

Everything is numpy and the standard library; no audio dependencies.
"""

from __future__ import annotations

import argparse
import base64
import datetime
import json
import os
import re
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    import httpx
except ImportError:
    sys.exit("pip install httpx")

from backend.audio import MOD_POOR, MOD_UNUSABLE, inspect  # the same local noise gate the app runs

RATE = 16000
MODEL = os.getenv("VISION_MODEL", "gemini-3.5-flash-lite")
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"


# --- audio helpers --------------------------------------------------------

def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path)) as w:
        assert w.getframerate() == RATE and w.getnchannels() == 1, "want 16 kHz mono"
        return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768


def write_wav(path: Path, x: np.ndarray) -> None:
    x = np.clip(x, -1, 1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x ** 2)) + 1e-12)


def add_noise(x: np.ndarray, snr_db: float, kind: str = "pink", seed: int = 0) -> np.ndarray:
    """Mix in noise at a target signal-to-noise ratio.

    Pink by default: real machinery, HVAC and traffic have far more low-frequency
    energy than white noise, which makes them harder for speech models.
    The sweep uses one draw of the noise (seed 0) at every level.
    """
    rng = np.random.default_rng(seed)
    n = rng.standard_normal(len(x))
    if kind == "pink":
        spec = np.fft.rfft(n)
        f = np.arange(len(spec))
        f[0] = 1
        spec /= np.sqrt(f)                 # 1/f power
        n = np.fft.irfft(spec, len(x))
    n = n / _rms(n) * (_rms(x) / (10 ** (snr_db / 20)))
    return x + n


def reverb(x: np.ndarray, seconds: float = 0.35, wet: float = 0.35) -> np.ndarray:
    """Crude exponential-decay room. A loading bay is a concrete box."""
    rng = np.random.default_rng(1)
    n = int(RATE * seconds)
    ir = rng.standard_normal(n) * np.exp(-np.linspace(0, 6, n))
    ir[0] = 1.0
    wet_sig = np.convolve(x, ir)[: len(x)]
    return (1 - wet) * x + wet * wet_sig / (np.max(np.abs(wet_sig)) + 1e-9) * np.max(np.abs(x))


def phone_band(x: np.ndarray) -> np.ndarray:
    """Band-limit to 300–3400 Hz — a phone call, or a cheap headset mic."""
    spec = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1 / RATE)
    spec[(freqs < 300) | (freqs > 3400)] = 0
    return np.fft.irfft(spec, len(x))


def clip(x: np.ndarray, at: float = 0.35) -> np.ndarray:
    """Someone holding the mic too close and shouting over machinery."""
    return np.clip(x, -at, at) / at * np.max(np.abs(x))


# --- the measurement ------------------------------------------------------

FIELDS = ["location", "issue", "quantity", "severity", "due", "reference"]

# The sample note, from "Aisle four" on. Its written text is not in the repo,
# so this is taken from the transcripts of the run of 10 December 2026: five
# conditions (10 dB, phone band, clipped and both combinations) return it word
# for word, numerals aside ("4" for "four"). The README quotes a shorter
# version as its example.
NOTE = ("Aisle four, bay seven. I'm looking at a damaged pallet here. Three cartons "
        "are crushed on the bottom layer. Looks like a forklift caught it. The shrink "
        "wrap is torn all the way round. I'd call this medium severity, not urgent, "
        "but it needs replacing before the Monday shift. Reference number is WH4921.")

# Key words. A field needs EVERY pattern for it to match the lowercased value,
# so "Aisle 4, Bay 7" passes and "apartment 4 day care" does not.
TRUTH = {
    "location": [r"\baisle\W*(4|four)\b", r"\bbay\W*(7|seven)\b"],
    "issue": [r"\bdamag", r"\bpallet"],
    "quantity": [r"\b(3|three)\b"],
    "severity": [r"\bmedium\b"],
    "due": [r"\bmonday\b"],
    "reference": [r"\bwh[\s-]*4921\b"],
}
# The lenient score uses the same key words and also takes "isle" for "aisle".
# That is its only spelling allowance; the strict score has none.
LENIENT = dict(TRUTH, location=[r"\ba?isle\W*(4|four)\b", r"\bbay\W*(7|seven)\b"])

# Strict adds one rule, for every field: a value that adds a word the note never
# says is wrong. Digits count as the note's number words, and the two joining
# words below are ignored. This is a plain word list, so a correct answer in
# other words ("pallets", "broken") would also count as wrong; no saved value
# does that. Compare meanings instead if you score freer answers.
_words = lambda text: re.findall(r"[a-z0-9]+", str(text).lower())
NOTE_WORDS = set(_words(NOTE)) | {"4", "7", "3", "wh", "4921"}
JOINING = {"and", "with"}

SCORING = (
    "Two scores per condition. "
    "Lenient: every key word of the field is there (location: aisle 4 and bay 7, "
    "issue: damaged and pallet, quantity: 3, severity: medium, due: Monday, "
    "reference: WH4921), and 'isle' is accepted for 'aisle'. "
    "Strict (fields_correct): the same key words with 'aisle' spelt as the note "
    "says it, and for every field the value must not add a word the note never "
    "says; digits count as the number words, 'and' and 'with' are ignored. "
    "The rules were written after the outputs were seen. "
    "See TRUTH, LENIENT and NOTE in scripts/robustness.py."
)


def _schema() -> dict:
    prop = {
        "type": "OBJECT",
        "properties": {
            "value": {"type": "STRING"},
            "start_s": {"type": "NUMBER"},
            "end_s": {"type": "NUMBER"},
            "confidence": {"type": "NUMBER"},
        },
        "required": ["value", "start_s", "end_s", "confidence"],
    }
    return {
        "type": "OBJECT",
        "properties": {
            "transcript": {"type": "STRING"},
            "fields": {"type": "OBJECT", "properties": {k: prop for k in FIELDS},
                       "required": FIELDS},
        },
        "required": ["transcript", "fields"],
    }


def extract(path: Path, key: str, vocab: list[str] | None = None) -> dict | None:
    extra = ""
    if vocab:
        extra = ("\n\nExpected site vocabulary — prefer these over similar-sounding "
                 "words, including inside Hindi speech:\n" + ", ".join(vocab))
    payload = {
        "contents": [{"role": "user", "parts": [
            {"text": "Transcribe this spoken note, then fill these fields in English: "
                     + ", ".join(FIELDS) +
                     ".\nstart_s/end_s = where in the audio that information was spoken. "
                     'If the note does not mention a field, set value to "" and confidence 0.'
                     + extra},
            {"inline_data": {"mime_type": "audio/wav",
                             "data": base64.b64encode(path.read_bytes()).decode()}},
        ]}],
        "generationConfig": {"temperature": 0.0, "responseMimeType": "application/json",
                             "responseSchema": _schema()},
    }
    r = httpx.post(URL, json=payload, headers={"x-goog-api-key": key}, timeout=180)
    if r.status_code != 200:
        print("   API error", r.status_code, r.text[:120])
        return None
    return json.loads(r.json()["candidates"][0]["content"]["parts"][0]["text"])


def invented(value: object) -> list[str]:
    """Words in a value that the note never says."""
    return [w for w in _words(value) if w not in NOTE_WORDS | JOINING]


def field_ok(name: str, value: object, strict: bool = True) -> bool:
    v = str(value).lower()
    if strict:
        return all(re.search(p, v) for p in TRUTH[name]) and not invented(v)
    return all(re.search(p, v) for p in LENIENT[name])


def score(out: dict, strict: bool = True) -> tuple[int, int]:
    """Fields correct, out of the fields in the note."""
    return sum(field_ok(k, out["fields"][k]["value"], strict) for k in TRUTH), len(TRUTH)


def selftest() -> None:
    """Known answers and what each score should say. Offline, no key."""
    both = {  # right under both scores
        "location": ["aisle four, bay seven", "Aisle 4, Bay 7"],
        "issue": ["damaged pallet", "Damaged pallet, three crushed cartons",
                  "damaged pallet with crushed cartons and torn shrink wrap"],
        "quantity": ["3", "three cartons"],
        "severity": ["medium", "Medium severity"],
        "due": ["before the Monday shift", "Monday"],
        "reference": ["WH4921", "WH 4921", "wh-4921"],
    }
    lenient_only = {  # key words there, but spelt wrong or with a word nobody said
        "location": ["isle 4, bay 7", "aisle 4, bay 7, near the door"],
        "issue": ["damaged pallet, crushed heartens, torn shrink wrap"],
        "quantity": ["3 pallets"],
        "severity": ["medium to high"],
        "due": ["Monday, May 9th"],
        "reference": ["WH4921-B"],
    }
    neither = {
        "location": ["apartment 4 day care", "the hall", "4", "aisle 7, bay 4", ""],
        "issue": ["damaged tile", "pallet"],
        "quantity": ["1", "13", "30"],
        "severity": ["bad", ""],
        "due": ["Tuesday", ""],
        "reference": ["788-4921", "4921"],
    }
    for k in FIELDS:
        for label, cases, want in (("right        ", both, (True, True)),
                                   ("lenient only ", lenient_only, (True, False)),
                                   ("wrong        ", neither, (False, False))):
            for v in cases[k]:
                got = (field_ok(k, v, strict=False), field_ok(k, v))
                assert got == want, f"{k}: {v!r} gave lenient, strict = {got}, want {want}"
                print(f"{label} {k:10s} {v!r}")
    print("ok: both scores give every known answer the expected result")


def rescore(path: Path) -> None:
    """Re-score the values saved by an earlier sweep. Offline, no key.

    The saved values and transcripts are left as they are; only the counts change.
    """
    data = json.loads(path.read_text())
    n = len(FIELDS)
    print(f"{'condition':26s} {'lenient':>7s} {'strict':>6s}  wrong under strict")
    for c in data["conditions"]:
        if "values" not in c:
            print(f"{c['condition']:26s} {'none':>7s} {'none':>6s}  ({c.get('error', 'no values')})")
            continue
        wrong = [k for k in FIELDS if not field_ok(k, c["values"][k])]
        c.setdefault("fields_correct_before_rescore", c["fields_correct"])
        c["fields_correct"] = n - len(wrong)
        c["fields_correct_lenient"] = sum(field_ok(k, c["values"][k], strict=False) for k in FIELDS)
        c["fields_wrong"] = wrong
        print("%-26s %7s %6s  %s" % (c["condition"], f"{c['fields_correct_lenient']}/{n}",
                                     f"{c['fields_correct']}/{n}", ", ".join(wrong)))
    data["scoring"] = SCORING
    # keep the first re-score date, so running this again leaves the file as it is
    data["rescored"] = {"date": data.get("rescored", {}).get("date") or datetime.date.today().isoformat(),
                        "note": "re-scored offline; values and transcripts are as the model "
                                "returned them. fields_correct_before_rescore is the count from "
                                "the first check, which accepted any one matching word"}
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"\nupdated {path}")


SWEEP_SNRS = [20, 10, 5, 0, -5, -10, -15]
SPREAD_SEEDS = range(1, 21)   # 20 draws; seed 0 is the draw the sweep sends to the model


def gate_spread(clip: Path) -> None:
    """Run the app's local noise check on the same clip under other noise draws.

    Offline, no key, no model call. The sweep measures one draw of the noise.
    This shows how far the check's verdict moves when only the draw changes.
    """
    src = read_wav(clip)
    tmp = ROOT / "data" / "_robustness"
    tmp.mkdir(parents=True, exist_ok=True)
    wav = tmp / "_gate_spread.wav"

    def gate(snr: float, seed: int):
        write_wav(wav, add_noise(src, snr, seed=seed))   # the check sees a 16-bit WAV, as in the sweep
        return inspect(wav.read_bytes())

    seeds = list(SPREAD_SEEDS)
    print(f"local noise check (backend.audio.inspect) on {clip.name}, {len(src)/RATE:.1f} s")
    print(f"refuses below a modulation index of {MOD_UNUSABLE}, warns below {MOD_POOR}")
    print(f"pink noise, {len(seeds)} draws per level (seeds {seeds[0]} to {seeds[-1]}); "
          "seed 0 is the draw the sweep sent to the model\n")
    print(f"{'level':>10s} | {'seed 0':17s} | {'passes':>6s} {'warns':>6s} {'refuses':>7s} | modulation index, lowest to highest")
    for snr in SWEEP_SNRS:
        zero = gate(snr, 0)
        infos = [gate(snr, s) for s in seeds]
        count = lambda q: sum(i.quality == q for i in infos)
        mods = [i.modulation for i in infos]
        assert count("good") + count("poor") + count("unusable") == len(seeds)
        print(f"{snr:>7d} dB | {zero.modulation:.4f} {zero.quality:10s} | {count('good'):>6d} {count('poor'):>6d} "
              f"{count('unusable'):>7d} | {min(mods):.4f} to {max(mods):.4f}")
    wav.unlink()
    print("\npasses = good, warns = poor (sent, with a warning), refuses = unusable (never sent).")
    print("No model call is made here, so this says nothing about what the model returns on these draws.")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    default_clip = ROOT / "data" / "sample" / "note.wav"
    ap.add_argument("--clip", default=str(default_clip))
    ap.add_argument("--selftest", action="store_true", help="check the scorer; no key")
    ap.add_argument("--rescore", metavar="JSON", help="re-score a saved results file; no key")
    ap.add_argument("--gate-spread", action="store_true",
                    help="run the local noise check over 20 noise draws per level; no key")
    args = ap.parse_args()
    if args.gate_spread:
        return gate_spread(Path(args.clip))
    if args.selftest:
        return selftest()
    if args.rescore:
        return rescore(Path(args.rescore))

    key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""
    if not key:
        try:
            from dotenv import load_dotenv
            load_dotenv(ROOT / ".env")
            load_dotenv(ROOT.parent / ".env")
            key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""
        except ImportError:
            pass
    if not key:
        sys.exit("Set GEMINI_API_KEY (free: https://aistudio.google.com/apikey)")

    src = read_wav(Path(args.clip))
    tmp = ROOT / "data" / "_robustness"
    tmp.mkdir(parents=True, exist_ok=True)

    conditions: list[tuple[str, np.ndarray]] = [("clean (studio)", src)]
    snrs = SWEEP_SNRS if not args.quick else [10, 0]
    for s in snrs:
        conditions.append((f"pink noise {s} dB SNR", add_noise(src, s)))
    if not args.quick:
        conditions += [
            ("reverberant room", reverb(src)),
            ("phone band 300-3400Hz", phone_band(src)),
            ("clipped / too loud", clip(src)),
            ("phone + noise 10 dB", add_noise(phone_band(src), 10)),
            ("reverb + noise 5 dB", add_noise(reverb(src), 5)),
        ]

    print(f"{len(conditions)} conditions · {len(src)/RATE:.1f}s note · model {MODEL}\n")
    print(f"{'condition':26s} {'fields ok':>10s}  {'gate':10s} {'transcript excerpt'}")
    print("-" * 92)
    rows = []
    results = []
    for name, sig in conditions:
        p = tmp / (name.replace(" ", "_").replace("/", "") + ".wav")
        write_wav(p, sig)
        info = inspect(p.read_bytes())
        refused = info.quality in ("silent", "unusable")   # the app refuses these
        gate = {"quality": info.quality, "refused": refused,
                "modulation": info.modulation, "snr_estimate_db": info.snr_db}
        out = extract(p, key)
        if out is None:
            results.append({"condition": name, "error": "API error", "gate": gate})
            continue
        got, total = score(out)
        rows.append((name, got, total))
        results.append({"condition": name, "fields_correct": got,
                        "fields_correct_lenient": score(out, strict=False)[0],
                        "fields_total": total,
                        "gate": gate, "transcript": out["transcript"],
                        "values": {k: out["fields"][k]["value"] for k in FIELDS}})
        print(f"{name:26s} {f'{got}/{total}':>10s}  "
              f"{'refused' if refused else info.quality:10s} {out['transcript'][:44]!r}")

    print("-" * 92)
    worst_ok = [n for n, g, t in rows if g == t]
    degraded = [(n, g, t) for n, g, t in rows if g < t]
    print(f"\nfull marks in {len(worst_ok)}/{len(rows)} conditions")
    if degraded:
        print("degraded:")
        for n, g, t in degraded:
            print(f"   {n:26s} {g}/{t}")
    if not args.quick:
        is_default = Path(args.clip).resolve() == default_clip.resolve()
        dest = ROOT / "docs" / "robustness-results.json"
        dest.write_text(json.dumps({
            "date": datetime.date.today().isoformat(),
            "model": MODEL,
            "scoring": SCORING,
            "clip": {"file": "data/sample/note.wav" if is_default else Path(args.clip).name,
                     "seconds": round(len(src) / RATE, 1),
                     "description": ("one English warehouse note, synthetic text-to-speech voice"
                                     if is_default else "user-supplied clip")},
            "note": "gate.refused is what the app's local noise check does with the same "
                    "audio; every condition is still sent to the model here so both can be compared",
            "conditions": results,
        }, indent=2, ensure_ascii=False) + "\n")
        print(f"\nsaved {dest.relative_to(ROOT)}")
    print("\nOne clip, one draw of the noise, one run per condition.")
    print("Run --gate-spread before quoting a dB level for the local noise check.")


if __name__ == "__main__":
    main()
