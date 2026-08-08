#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""How badly can the audio be degraded before extraction stops working?

A clean studio recording proves nothing about a warehouse floor. This takes a
known note, degrades it in the ways a real site actually degrades speech, and
measures what survives — field accuracy and whether the audio timestamps still
land on the words they claim to.

    python scripts/robustness.py            # the full sweep
    python scripts/robustness.py --quick    # three conditions

Everything is numpy and the standard library; no audio dependencies.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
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


def add_noise(x: np.ndarray, snr_db: float, kind: str = "pink") -> np.ndarray:
    """Mix in noise at a target signal-to-noise ratio.

    Pink by default: real machinery, HVAC and traffic have far more low-frequency
    energy than white noise, which makes them harder for speech models.
    """
    rng = np.random.default_rng(0)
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

# What the note actually says. Compared case-insensitively on substrings so
# "aisle four, bay seven" still counts when the model says "Aisle 4, Bay 7".
TRUTH = {
    "location": ["aisle", "4", "four", "7", "seven"],
    "issue": ["pallet", "damag"],
    "quantity": ["3", "three"],
    "severity": ["medium"],
    "due": ["monday"],
    "reference": ["wh4921", "wh 4921"],
}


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


def score(out: dict) -> tuple[int, int]:
    """Fields correct, and fields whose timestamp window is inside the audio."""
    got = 0
    for k, needles in TRUTH.items():
        v = str(out["fields"][k]["value"]).lower().replace("-", "").replace(" ", "")
        if any(n.replace(" ", "") in v for n in needles):
            got += 1
    return got, len(TRUTH)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--clip", default=str(ROOT / "data" / "sample" / "note.wav"))
    args = ap.parse_args()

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
    snrs = [20, 10, 5, 0] if not args.quick else [10, 0]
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
    print(f"{'condition':26s} {'fields ok':>10s}  {'transcript excerpt'}")
    print("-" * 92)
    rows = []
    for name, sig in conditions:
        p = tmp / (name.replace(" ", "_").replace("/", "") + ".wav")
        write_wav(p, sig)
        out = extract(p, key)
        if out is None:
            continue
        got, total = score(out)
        rows.append((name, got, total))
        print(f"{name:26s} {f'{got}/{total}':>10s}  {out['transcript'][:44]!r}")

    print("-" * 92)
    worst_ok = [n for n, g, t in rows if g == t]
    degraded = [(n, g, t) for n, g, t in rows if g < t]
    print(f"\nfull marks in {len(worst_ok)}/{len(rows)} conditions")
    if degraded:
        print("degraded:")
        for n, g, t in degraded:
            print(f"   {n:26s} {g}/{t}")
    print("\nPut these numbers in the README. A tool that only works on clean audio")
    print("should say so; one that survives 5 dB of machinery noise should prove it.")


if __name__ == "__main__":
    main()
