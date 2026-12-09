# SPDX-License-Identifier: Apache-2.0
"""Audio inspection. Standard-library `wave` plus numpy — nothing to install.

Decoding happens in the browser (`AudioContext` handles mp3, m4a, webm, wav and
hands back 16 kHz mono WAV), so the server never needs a codec. That keeps the
install to four packages and means there is no ffmpeg step to explain.

The one thing worth doing here is the noise check. In the saved sweep
(docs/robustness-results.json: one synthetic clip, one draw of the noise, one
run per condition) the model filled all six fields at −5 dB SNR and returned
invented values with no error at −10 dB: "aisle four, bay seven" came back as
"the hall". A tool that guesses at that point is worse than one that says it
cannot hear.

This check is not a dB threshold. Over 20 other draws of the same noise its
verdict goes both ways at −5 dB and at −10 dB
(docs/robustness-gate-spread.txt).
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass

import numpy as np

TARGET_RATE = 16000

# Calibrated against scripts/robustness.py, which degrades a known note and
# re-measures extraction. Two signals, because one was not enough:
#
#   * A percentile SNR estimate separates quiet rooms from loud ones, but it
#     could NOT tell the -5 dB clip (all six fields right) from the -10 dB
#     clip (invented values): both land near 0 on its scale.
#   * Speech amplitude-modulates at the syllable rate, roughly 2-16 Hz.
#     Broadband noise does not. How much envelope energy sits in that band
#     tracks extraction quality where the SNR estimate goes flat.
#
# The two cut-offs below were set on one clip with one draw of the noise: its
# -5 dB version has a modulation index of 0.475 and its -10 dB version 0.4415.
# With other draws of the same noise the index at either level falls on both
# sides of the cut-off (python scripts/robustness.py --gate-spread), so the
# cut-off does not separate noise levels by dB.
#
# This is a COARSE GATE, not a calibrated confidence, and it is deliberately
# biased toward letting audio through. The two mistakes are not symmetric:
# wrongly refusing good audio makes the app useless and the person gives up,
# while wrongly passing degraded audio produces a warning telling them to check
# every value against the recording — which they can, because each value plays
# back. The intent is to block only audio that collapses entirely and to warn
# on partial degradation.
MOD_UNUSABLE = 0.455
MOD_POOR = 0.490
SNR_POOR_DB = 5.0
# Above this the recording is simply clean and the modulation test does not get
# a vote. This matters: a real person taps record, pauses, speaks, pauses, then
# reaches for stop. That silence is not noise, but it dominates the amplitude
# envelope below 2 Hz and drags the modulation ratio down — a pristine clip with
# 99 dB SNR and five seconds of trailing silence was being called "too noisy".
# The gate exists to catch noise. With no noise, there is nothing to catch.
SNR_CLEAN_DB = 15.0
# Under this there is not enough envelope to judge modulation — a two-word answer
# has barely two syllables. Fall back to the SNR estimate rather than failing a
# short clip for a measurement that cannot be made.
MOD_MIN_SECONDS = 2.0


@dataclass
class AudioInfo:
    seconds: float
    rate: int
    channels: int
    samples: int
    snr_db: float
    speech_ratio: float          # fraction of the clip that is speech, not silence
    modulation: float            # 2-16 Hz envelope energy share; speech has it, noise doesn't
    quality: str                 # good | poor | unusable | silent
    warning: str                 # empty when quality is good


def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    """Decode WAV bytes to mono float32 in [-1, 1]."""
    with wave.open(io.BytesIO(data)) as w:
        rate, channels, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if width != 2:
        raise ValueError(f"Expected 16-bit audio, got {width * 8}-bit.")
    x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        x = x.reshape(-1, channels).mean(axis=1)
    return x, rate


def estimate_snr(x: np.ndarray, rate: int) -> tuple[float, float]:
    """Rough SNR in dB, and how much of the clip is speech.

    ponytail: energy-percentile split, not a VAD. It only has to separate "someone
    is talking" from "room tone", which it does well enough to warn on. Swap in a
    real VAD if this ever has to score audio rather than gate it.
    """
    if x.size == 0:
        return -99.0, 0.0
    win = max(1, int(rate * 0.03))                       # 30 ms frames
    n = x.size // win
    if n < 3:
        return -99.0, 0.0
    frames = x[: n * win].reshape(n, win)
    energy = (frames ** 2).mean(axis=1) + 1e-12

    # The quietest fifth is the noise floor; the loudest fifth is speech.
    quiet = np.percentile(energy, 20)
    loud = np.percentile(energy, 80)
    snr = 10 * np.log10(max(loud - quiet, 1e-12) / max(quiet, 1e-12))

    speech = float((energy > quiet * 4).mean())
    return float(np.clip(snr, -99, 99)), speech


def trim_silence(x: np.ndarray, rate: int) -> np.ndarray:
    """Drop leading and trailing silence, keeping everything in between.

    Only the ends: pauses *within* a note are part of how people speak and
    removing them would distort the syllable rhythm we are about to measure.
    """
    win = max(1, int(rate * 0.02))
    n = x.size // win
    if n < 4:
        return x
    energy = (x[: n * win].reshape(n, win) ** 2).mean(axis=1)
    floor = np.percentile(energy, 10)
    active = np.flatnonzero(energy > max(floor * 6, 1e-9))
    if active.size < 2:
        return x
    a = max(0, (active[0] - 2) * win)
    b = min(x.size, (active[-1] + 3) * win)
    return x[a:b]


def modulation_index(x: np.ndarray, rate: int) -> float:
    """Share of the amplitude envelope's energy in the 2-16 Hz syllable band.

    Measured on the speech only. Silence at either end is envelope energy below
    2 Hz, and leaving it in made the score depend on how long somebody took to
    press stop rather than on how noisy the room was.
    """
    x = trim_silence(x, rate)
    win = max(1, int(rate * 0.01))               # 10 ms -> 100 Hz envelope
    n = x.size // win
    if n < 32:
        return 0.0
    env = np.sqrt((x[: n * win].reshape(n, win) ** 2).mean(axis=1) + 1e-12)
    env = env - env.mean()
    spec = np.abs(np.fft.rfft(env * np.hanning(env.size))) ** 2
    freqs = np.fft.rfftfreq(env.size, win / rate)
    band = (freqs >= 2) & (freqs <= 16)
    return float(spec[band].sum() / (spec.sum() + 1e-12))


def inspect(data: bytes) -> AudioInfo:
    x, rate = read_wav(data)
    seconds = len(x) / rate if rate else 0.0
    snr, speech = estimate_snr(x, rate)
    mod = modulation_index(x, rate)
    peak = float(np.max(np.abs(x))) if x.size else 0.0

    quality, warning = "good", ""
    if seconds < 0.4 or peak < 0.005:
        quality = "silent"
        warning = ("That recording is silent or almost silent. Check the right "
                   "microphone is selected and that the browser has permission.")
    elif snr >= SNR_CLEAN_DB:
        # Demonstrably clean. Nothing to warn about.
        pass
    elif seconds >= MOD_MIN_SECONDS and mod < MOD_UNUSABLE:
        quality = "unusable"
        warning = ("Too much background noise to trust this. Past this point the "
                   "model stops reporting errors and starts inventing plausible "
                   "values instead — in testing, \"aisle four, bay seven\" came back "
                   "as \"apartment 4 day care\". Please re-record somewhere quieter.")
    elif (seconds >= MOD_MIN_SECONDS and mod < MOD_POOR) or snr < SNR_POOR_DB:
        quality = "poor"
        warning = ("Noisy. It usually still reads correctly at this level, but play "
                   "back each value against the audio before saving.")
    elif speech < 0.05:
        quality = "poor"
        warning = "Barely any speech detected — mostly silence or background noise."

    return AudioInfo(seconds=round(seconds, 2), rate=rate, channels=1, samples=int(x.size),
                     snr_db=round(snr, 1), speech_ratio=round(speech, 3),
                     modulation=round(mod, 4), quality=quality, warning=warning)


def peaks(data: bytes, buckets: int = 400) -> list[float]:
    """Downsampled peak envelope for drawing a waveform, normalised to 0..1.

    Peaks rather than RMS: peaks keep the shape of speech legible at small
    sizes, where an RMS envelope flattens into a sausage.
    """
    x, _ = read_wav(data)
    if x.size == 0:
        return []
    n = min(buckets, max(1, x.size))
    edges = np.linspace(0, x.size, n + 1).astype(int)
    out = np.array([np.abs(x[a:b]).max() if b > a else 0.0
                    for a, b in zip(edges[:-1], edges[1:])])
    top = out.max()
    return (out / top).round(3).tolist() if top > 0 else out.tolist()


def slice_wav(data: bytes, start_s: float, end_s: float, pad_s: float = 0.25) -> bytes:
    """Cut out one field's window, so a person can hear just that phrase.

    Padded slightly at both ends because a word clipped at the boundary is
    hard to recognise, and the point is for a human to verify the value.
    """
    x, rate = read_wav(data)
    a = max(0, int((start_s - pad_s) * rate))
    b = min(len(x), int((end_s + pad_s) * rate))
    if b <= a:
        a, b = 0, min(len(x), rate)
    clip = (np.clip(x[a:b], -1, 1) * 32767).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(clip.tobytes())
    return buf.getvalue()


if __name__ == "__main__":
    # Round-trip a synthetic clip and check the noise gate actually gates.
    rate = TARGET_RATE
    t = np.linspace(0, 4, rate * 4, endpoint=False)
    # A steady tone is NOT speech-like and the gate is right to reject it. What
    # makes speech speech, as far as this measure cares, is the ~5 Hz syllable
    # envelope — so the fixture has to have one.
    syllables = (0.5 + 0.5 * np.sin(2 * np.pi * 5 * t)) ** 2
    speech = 0.4 * np.sin(2 * np.pi * 180 * t) * syllables
    speech[: rate // 2] = 0                       # a little leading silence

    def to_wav(x: np.ndarray) -> bytes:
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
            w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
        return buf.getvalue()

    clean = inspect(to_wav(speech))
    assert clean.quality == "good", f"clean audio judged {clean.quality}: {clean.warning}"
    assert 3.9 < clean.seconds < 4.1, clean.seconds

    rng = np.random.default_rng(0)
    loud_noise = speech + rng.standard_normal(len(t)) * 0.6
    bad = inspect(to_wav(loud_noise))
    assert bad.quality in ("poor", "unusable"), f"noisy audio judged {bad.quality} (snr {bad.snr_db})"
    assert bad.warning, "a bad recording must explain itself"

    # The gate must catch the case where the model invents rather than errors.
    # Pure noise has no syllable-rate structure at all.
    noise_only = inspect(to_wav(rng.standard_normal(len(t)) * 0.3))
    assert noise_only.quality == "unusable", \
        f"pure noise judged {noise_only.quality} (mod {noise_only.modulation})"
    assert "inventing" in noise_only.warning

    # The regression that made the app unusable: somebody taps record, pauses,
    # speaks, pauses, then reaches for stop. That silence is not noise, but it
    # dominates the envelope below 2 Hz. A pristine clip was being refused for
    # "too much background noise" at 99 dB SNR.
    for lead, tail in ((1, 1), (2, 5), (5, 8)):
        padded = np.concatenate([np.zeros(rate * lead), speech, np.zeros(rate * tail)])
        got = inspect(to_wav(padded))
        assert got.quality == "good", (
            f"{lead}s lead + {tail}s trailing silence judged {got.quality} "
            f"(mod {got.modulation}, snr {got.snr_db}) — silence is not noise"
        )

    silent = inspect(to_wav(np.zeros_like(t)))
    assert silent.quality == "silent", silent.quality

    # A short clip must not be failed for a modulation estimate that cannot be made.
    short = inspect(to_wav(speech[: int(rate * 1.2)]))
    assert short.quality != "unusable", f"short clip wrongly rejected ({short.modulation})"

    piece = slice_wav(to_wav(speech), 0.5, 1.0)
    got, _ = read_wav(piece)
    # 0.5s of speech plus 0.25s padding either side
    assert 0.9 < len(got) / rate < 1.1, len(got) / rate

    print(f"ok — clean mod {clean.modulation} good · noisy {bad.quality} · "
          f"pure noise {noise_only.quality} · silence caught · slice {len(got)/rate:.2f}s")
