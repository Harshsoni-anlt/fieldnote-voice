# SPDX-License-Identifier: Apache-2.0
"""Offline API checks — no network, no API key.

    python tests/test_api.py

The logic with teeth has its own self-checks:
    python -m backend.audio      noise gate, silence, slicing
    python -m backend.extract    runtime schema, prompt, coercion
"""

import asyncio
import io
import os
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_tmp = tempfile.mkdtemp()
os.environ["DATA_DIR"] = _tmp
os.environ["DB_PATH"] = str(Path(_tmp) / "test.db")
# The first-run demo would add a record these assertions don't expect, and spend
# an API call on every test run.
os.environ["SEED_DEMO"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

import backend.app as server  # noqa: E402
from backend.app import app  # noqa: E402


def wav_bytes(seconds: float = 3.0, rate: int = 16000, speechlike: bool = True) -> bytes:
    t = np.linspace(0, seconds, int(rate * seconds), endpoint=False)
    if speechlike:
        # Speech is defined, for the noise gate, by its syllable-rate envelope.
        x = 0.4 * np.sin(2 * np.pi * 180 * t) * (0.5 + 0.5 * np.sin(2 * np.pi * 5 * t)) ** 2
    else:
        x = np.zeros_like(t)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


def main() -> None:
    with TestClient(app) as c:
        # Schema must exist by the first request — the lifespan regression.
        h = c.get("/api/health")
        assert h.status_code == 200, h.text
        assert h.json()["provider"] in ("gemini", "ollama")

        # --- Forms ------------------------------------------------------
        forms = c.get("/api/forms").json()
        assert len(forms) >= 3, f"built-in forms missing: {forms}"
        assert all(f["field_count"] > 0 for f in forms), "a form with no fields is useless"

        f1 = c.get("/api/forms/1").json()
        assert f1["vocabulary"], "built-ins must ship site vocabulary — it is what makes " \
                                 "Hinglish work"
        assert any(x["kind"] == "choice" and x["options"] for x in f1["fields"])
        assert c.get("/api/forms/9999").status_code == 404

        made = c.post("/api/forms", json={
            "name": "Custom", "vocabulary": "widget, sprocket",
            "fields": [{"key": "where", "label": "Where", "kind": "text", "required": True},
                       {"key": "howmany", "label": "How many", "kind": "number"}]})
        assert made.status_code == 200, made.text
        form_id = made.json()["id"]
        assert len(made.json()["fields"]) == 2

        # Two fields with the same key would silently overwrite each other.
        assert c.post("/api/forms", json={"name": "Dup", "fields": [
            {"key": "a", "label": "A", "kind": "text"},
            {"key": "a", "label": "B", "kind": "text"}]}).status_code == 400
        # Keys end up as export column names, so they have to be safe.
        assert c.post("/api/forms", json={"name": "Bad", "fields": [
            {"key": "a b", "label": "A", "kind": "text"}]}).status_code == 422

        upd = c.put(f"/api/forms/{form_id}", json={
            "name": "Custom v2", "vocabulary": "widget",
            "fields": [{"key": "where", "label": "Where", "kind": "text"}]})
        assert upd.json()["name"] == "Custom v2" and len(upd.json()["fields"]) == 1

        # --- Recordings, and the noise gate -----------------------------
        up = c.post("/api/recordings", files={"file": ("n.wav", wav_bytes(), "audio/wav")})
        assert up.status_code == 200, up.text
        rec = up.json()
        assert rec["quality"] == "good", f"clean audio judged {rec['quality']}"
        assert "stored_path" not in rec, "host paths must not leak over HTTP"
        assert 2.9 < rec["seconds"] < 3.1

        silent = c.post("/api/recordings",
                        files={"file": ("s.wav", wav_bytes(speechlike=False), "audio/wav")}).json()
        assert silent["quality"] == "silent" and silent["warning"]

        # Silence must never reach the model: it would come back with invented
        # values and no way to tell. Refuse before spending the call.
        blocked = c.post("/api/extract", json={"recording_id": silent["id"], "form_id": 1})
        assert blocked.status_code == 400, blocked.status_code
        assert blocked.json()["detail"], "a refusal has to say why"

        # The first-run seed makes the same refusal before its model call, and
        # still reaches the model when the sample is fine.
        def seed_calls(sample: bytes) -> int:
            wav = Path(_tmp) / "seed-sample.wav"
            wav.write_bytes(sample)
            calls = []

            async def fake_model(*a):
                calls.append(a)
                return {"id": -1, "values": []}  # nothing to mark saved

            saved = server._sample_wav, server._run_extraction
            server._sample_wav, server._run_extraction = (lambda: wav), fake_model
            try:
                asyncio.run(server._seed_demo())
            finally:
                server._sample_wav, server._run_extraction = saved
            return len(calls)

        noise = io.BytesIO()
        with wave.open(noise, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            x = np.random.default_rng(0).standard_normal(48000) * 0.3
            w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
        rows = server.db.one("SELECT COUNT(*) AS n FROM recordings")["n"]
        assert seed_calls(wav_bytes(speechlike=False)) == 0, "the seed sent audio the check refuses"
        assert seed_calls(noise.getvalue()) == 0, "the seed sent audio the check calls unusable"
        assert server.db.one("SELECT COUNT(*) AS n FROM recordings")["n"] == rows, "a refused seed wrote a recording"
        assert not list(Path(server.config.UPLOAD_DIR).glob("demo-*.wav")), "a refused seed wrote a file"
        assert seed_calls(wav_bytes()) == 1, "the seed no longer reaches the model on good audio"

        assert c.post("/api/recordings",
                      files={"file": ("x.txt", b"not audio", "text/plain")}).status_code == 400

        # Audio comes back whole, and sliced to one field's window.
        full = c.get(f"/api/recordings/{rec['id']}/audio")
        assert full.status_code == 200 and full.headers["content-type"] == "audio/wav"
        piece = c.get(f"/api/recordings/{rec['id']}/audio",
                      params={"start_s": 0.5, "end_s": 1.0})
        assert 0 < len(piece.content) < len(full.content), "a slice must be shorter than the whole"
        assert c.get("/api/recordings/9999/audio").status_code == 404

        # --- Extraction guards (no key needed to check the refusals) ----
        empty = c.post("/api/forms", json={"name": "Empty", "fields": []}).json()
        r = c.post("/api/extract", json={"recording_id": rec["id"], "form_id": empty["id"]})
        assert r.status_code == 400 and "no fields" in r.json()["detail"].lower()
        assert c.post("/api/extract",
                      json={"recording_id": rec["id"], "form_id": 9999}).status_code == 404
        assert c.post("/api/extract",
                      json={"recording_id": 9999, "form_id": 1}).status_code == 404

        # --- Records and export -----------------------------------------
        assert c.get("/api/records").json() == []
        # Route order: /records/export.csv must not be read as record_id.
        csvr = c.get("/api/records/export.csv")
        assert csvr.status_code == 200 and csvr.text.startswith("id,form")
        assert c.get("/api/records/export.json").json() == []
        assert c.get("/api/records/9999").status_code == 404

        # Sending is off until a webhook is configured, and nothing here may
        # depend on another project being installed.
        assert c.post("/api/records/send").status_code == 400

        s = c.get("/api/stats").json()
        assert s["records"] == 0 and s["correction_rate"] == 0

        assert c.delete(f"/api/forms/{form_id}").status_code == 200
        assert c.delete(f"/api/forms/{form_id}").status_code == 404

    print("ok — forms, noise gate, refusals, audio slicing, export routes and "
          "stats all behave")


if __name__ == "__main__":
    main()
