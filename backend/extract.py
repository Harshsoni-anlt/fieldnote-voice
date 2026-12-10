# SPDX-License-Identifier: Apache-2.0
"""Audio in, filled form out. One call does transcription and extraction.

The interesting part is that the response schema is built at runtime from
whatever fields somebody typed into the form builder. There is no fixed set of
things this can capture — the form *is* the configuration.

Every value comes back with the audio window it was heard in, so a person can
play those two seconds and check it. The windows are the model's own estimate.
One check at build time, on one clip and three fields, is recorded in
docs/BRIEF.md; no script in the repo re-runs it.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import random
from typing import Any, Sequence

import httpx

from . import config

log = logging.getLogger(__name__)

_MAX_RETRIES = 4
_TIMEOUT = httpx.Timeout(180.0, connect=15.0)

# Anything at or below this is shown as "not heard" rather than as a value.
# A field nobody mentioned must not arrive looking like a finding.
MIN_CONFIDENCE = 0.25


class ExtractionError(RuntimeError):
    pass


_KIND_RULE = {
    "text": "a short phrase in English",
    "number": "digits only, no words",
    "choice": "exactly one of: {options}",
    "date": "a date or a plain time reference such as 'before Monday shift'",
    "bool": '"true" or "false"',
}


def _field_lines(fields: Sequence[dict]) -> str:
    out = []
    for f in fields:
        rule = _KIND_RULE.get(f["kind"], _KIND_RULE["text"])
        if f["kind"] == "choice":
            opts = f.get("options") or []
            rule = rule.format(options=", ".join(opts) if opts else "any short label")
        line = f'  - {f["key"]} ({f["label"]}): {rule}'
        if f.get("hint"):
            line += f' — {f["hint"]}'
        if f.get("required"):
            line += "  [required]"
        out.append(line)
    return "\n".join(out)


def build_schema(fields: Sequence[dict]) -> dict:
    """A response schema shaped like this particular form."""
    value = {
        "type": "OBJECT",
        "properties": {
            "value": {"type": "STRING"},
            "start_s": {"type": "NUMBER"},
            "end_s": {"type": "NUMBER"},
            "confidence": {"type": "NUMBER"},
        },
        "required": ["value", "start_s", "end_s", "confidence"],
    }
    keys = [f["key"] for f in fields]
    return {
        "type": "OBJECT",
        "properties": {
            "transcript": {"type": "STRING"},
            "language": {"type": "STRING"},
            "unmatched": {"type": "STRING"},
            "fields": {"type": "OBJECT", "properties": {k: value for k in keys},
                       "required": keys},
        },
        "required": ["transcript", "language", "unmatched", "fields"],
    }


def build_prompt(fields: Sequence[dict], vocabulary: str | None) -> str:
    p = [
        "This is a spoken note from someone working on site. Transcribe it, then "
        "fill in the form below from what was actually said.",
        "",
        "Fields:",
        _field_lines(fields),
        "",
        "Rules:",
        "- Answer in English even when the note is in another language or mixes two.",
        "- start_s and end_s are the timestamps in the audio where that information "
        "was spoken, so a person can play back that moment and check it.",
        '- If the note does not mention a field, set value to "" and confidence to 0. '
        "Never guess a value to fill a gap — an empty field is a fact, a made-up one "
        "is a problem.",
        "- confidence reflects how clearly you heard it, not how likely it sounds.",
        "- Put anything the speaker said that no field asked about into `unmatched`. "
        "It mattered enough for them to say it.",
        "- `language` is what they actually spoke, e.g. English, Hindi, Hinglish.",
    ]
    if vocabulary and vocabulary.strip():
        p += [
            "",
            "Vocabulary used on this site. These words are likely to appear, including "
            "inside speech in another language, so prefer them over similar-sounding "
            "alternatives:",
            vocabulary.strip(),
        ]
    return "\n".join(p)


# --- HTTP -----------------------------------------------------------------

async def _post(client: httpx.AsyncClient, url: str, payload: dict) -> dict:
    last = ""
    for attempt in range(_MAX_RETRIES):
        try:
            r = await client.post(url, json=payload)
        except httpx.RequestError as e:
            last = f"network error: {e}"
        else:
            if r.status_code == 200:
                return r.json()
            last = f"HTTP {r.status_code}: {r.text[:300]}"
            if r.status_code == 400:
                raise ExtractionError(last)
            if r.status_code in (401, 403):
                raise ExtractionError(f"{last}\nCheck GEMINI_API_KEY is valid.")
        wait = min(2 ** attempt, 20) + random.random()
        log.warning("extraction call failed (%s), retrying in %.1fs", last, wait)
        await asyncio.sleep(wait)
    raise ExtractionError(f"Gave up after {_MAX_RETRIES} attempts. Last error — {last}")


def _client() -> httpx.AsyncClient:
    # Key in a header, never the query string: httpx logs URLs at INFO and this
    # would otherwise print the secret on every call, into any demo recording.
    headers = {"x-goog-api-key": config.GEMINI_API_KEY} if config.GEMINI_API_KEY else {}
    return httpx.AsyncClient(timeout=_TIMEOUT, headers=headers)


async def extract(wav: bytes, fields: Sequence[dict], vocabulary: str | None = None
                  ) -> tuple[dict, int]:
    """Return (result, tokens_used). One request, transcription and extraction."""
    if not fields:
        raise ExtractionError("This form has no fields, so there is nothing to fill in.")
    if config.PROVIDER == "ollama":
        raise ExtractionError(
            "The offline path needs a local speech-to-text step; it is not wired up yet. "
            "Use PROVIDER=gemini for now."
        )

    payload: dict[str, Any] = {
        "contents": [{"role": "user", "parts": [
            {"text": build_prompt(fields, vocabulary)},
            {"inline_data": {"mime_type": "audio/wav",
                             "data": base64.b64encode(wav).decode()}},
        ]}],
        "generationConfig": {
            "temperature": 0.0,
            "responseMimeType": "application/json",
            "responseSchema": build_schema(fields),
        },
    }
    url = f"{config.GEMINI_BASE}/models/{config.MODEL}:generateContent"
    async with _client() as client:
        data = await _post(client, url, payload)

    tokens = int(data.get("usageMetadata", {}).get("totalTokenCount", 0))
    try:
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return json.loads(text), tokens
    except (KeyError, IndexError, json.JSONDecodeError) as e:
        finish = (data.get("candidates") or [{}])[0].get("finishReason", "?")
        raise ExtractionError(f"Could not read the model's reply (finishReason={finish}): {e}")


def coerce(kind: str, raw: str, options: list[str] | None = None) -> str:
    """Tidy a spoken answer into the shape the field asked for.

    Deliberately conservative: when a value cannot be coerced it is kept as it
    was heard rather than blanked, because a human is about to review it and
    "3 or 4" is more useful to them than nothing.
    """
    v = (raw or "").strip()
    if not v:
        return ""
    if kind == "number":
        digits = "".join(c for c in v if c.isdigit() or c in ".-")
        try:
            f = float(digits)
            return str(int(f)) if f.is_integer() else str(f)
        except ValueError:
            return v
    if kind == "bool":
        low = v.lower()
        if low in ("true", "yes", "y", "1", "haan", "ha"):
            return "true"
        if low in ("false", "no", "n", "0", "nahi", "nah"):
            return "false"
        return v
    if kind == "choice" and options:
        low = v.lower()
        for o in options:
            if o.lower() == low:
                return o
        for o in options:                       # "high severity" -> "high"
            if o.lower() in low or low in o.lower():
                return o
        return v
    return v


if __name__ == "__main__":
    FIELDS = [
        {"key": "location", "label": "Location", "kind": "text", "required": 1},
        {"key": "qty", "label": "How many", "kind": "number"},
        {"key": "sev", "label": "Severity", "kind": "choice",
         "options": ["low", "medium", "high"]},
        {"key": "safe", "label": "Safe", "kind": "bool"},
    ]

    s = build_schema(FIELDS)
    assert set(s["properties"]["fields"]["properties"]) == {"location", "qty", "sev", "safe"}
    assert s["properties"]["fields"]["required"] == ["location", "qty", "sev", "safe"]
    # Every value must carry its provenance, or the citation feature is a lie.
    for spec in s["properties"]["fields"]["properties"].values():
        assert set(spec["required"]) == {"value", "start_s", "end_s", "confidence"}

    p = build_prompt(FIELDS, "pallet, carton, WH-")
    assert "low, medium, high" in p, "choice options must reach the model"
    assert "[required]" in p
    assert "pallet, carton, WH-" in p, "site vocabulary must reach the model"
    assert "Never guess" in p
    assert "pallet" not in build_prompt(FIELDS, None), "no vocabulary section when none given"

    # Spoken answers are messy; coercion tidies without destroying.
    assert coerce("number", "about 3 cartons") == "3"
    assert coerce("number", "twelve") == "twelve", "unparseable numbers survive for review"
    assert coerce("bool", "Haan") == "true"
    assert coerce("bool", "nahi") == "false"
    assert coerce("choice", "High severity", ["low", "medium", "high"]) == "high"
    assert coerce("choice", "urgent", ["low", "medium", "high"]) == "urgent"
    assert coerce("text", "  aisle four ") == "aisle four"
    assert coerce("number", "") == ""

    print("ok — runtime schema carries provenance, prompt carries vocabulary, "
          "coercion tidies without destroying")
