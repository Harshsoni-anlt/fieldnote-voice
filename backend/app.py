# SPDX-License-Identifier: Apache-2.0
"""HTTP API. One file — the whole surface fits on a screen or two."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from . import audio, config, db, extract

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)   # would print the API key otherwise
log = logging.getLogger("fieldnote")

_seeding = False


def _sample_wav() -> Path | None:
    p = Path(config.DATA_DIR) / "sample"
    if not p.is_dir():
        return None
    clips = sorted(p.glob("*.wav"))
    return next((c for c in clips if "note" in c.name), clips[0]) if clips else None


async def _seed_demo() -> None:
    """Fill one form on first run so the app opens showing the product working.

    A real extraction, not fixtures — one API call.
    """
    global _seeding
    _seeding = True
    try:
        src = await asyncio.to_thread(_sample_wav)
        if not src:
            return
        form = db.form_with_fields(1)
        if not form:
            return
        data = await asyncio.to_thread(src.read_bytes)
        info = await asyncio.to_thread(audio.inspect, data)
        # The same refusal /api/extract makes: audio the check calls unusable
        # never reaches the model.
        if info.quality in ("silent", "unusable"):
            log.info("demo not seeded: the sample note is %s", info.quality)
            return
        dest = Path(config.UPLOAD_DIR) / f"demo-{uuid.uuid4().hex[:8]}.wav"
        await asyncio.to_thread(dest.write_bytes, data)
        rec_id = _insert_recording(src.name, dest, info)
        log.info("seeding the first-run demo from %s", src.name)
        rec = await _run_extraction(rec_id, form)

        # Mark it saved so the app opens populated rather than empty — but only
        # if the required fields actually came back filled. A seeded record that
        # would fail the app's own save rules should not bypass them.
        missing = [v for v in rec["values"] if v["required"] and not (v["value"] or "").strip()]
        if not missing:
            db.execute("UPDATE records SET status='saved' WHERE id=?", (rec["id"],))
        else:
            log.info("demo left as a draft: %s not heard",
                     ", ".join(v["label"] for v in missing))
    except Exception:                                  # noqa: BLE001
        log.exception("demo seeding failed; starting empty")
    finally:
        _seeding = False


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    ok, why = config.provider_ready()
    log.info("provider %s: %s", config.PROVIDER, "ready" if ok else why)
    if config.SEED_DEMO and ok and not db.one("SELECT 1 AS x FROM records LIMIT 1"):
        asyncio.create_task(_seed_demo())
    yield


app = FastAPI(title="FieldNote", version="1.0.0",
              description="Speak the note. Get the record.", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS,
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

_HIDDEN = ("stored_path",)


def _public(row: dict | None) -> dict | None:
    return {k: v for k, v in row.items() if k not in _HIDDEN} if row else row


# --- Health ---------------------------------------------------------------

@app.get("/api/health")
def health() -> dict:
    ok, why = config.provider_ready()
    return {
        "status": "ok" if ok else "needs_key",
        "detail": why,
        "provider": config.PROVIDER,
        "model": config.MODEL,
        "max_seconds": config.MAX_AUDIO_SECONDS,
        "webhook_configured": bool(config.RECORD_WEBHOOK_URL),
        "seeding": _seeding,
        "has_sample": _sample_wav() is not None,
    }


# --- Forms ----------------------------------------------------------------

class FieldIn(BaseModel):
    key: str = Field(min_length=1, max_length=40, pattern=r"^[a-zA-Z0-9_]+$")
    label: str = Field(min_length=1, max_length=80)
    kind: str = Field("text", pattern="^(text|number|choice|date|bool)$")
    options: list[str] | None = None
    hint: str | None = Field(None, max_length=200)
    required: bool = False


class FormIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(None, max_length=300)
    vocabulary: str | None = Field(None, max_length=2000)
    fields: list[FieldIn] = []


@app.get("/api/forms")
def list_forms() -> list[dict]:
    return db.query("""
        SELECT f.*, (SELECT COUNT(*) FROM fields x WHERE x.form_id = f.id) AS field_count,
               (SELECT COUNT(*) FROM records r WHERE r.form_id = f.id AND r.status='saved') AS record_count
        FROM forms f ORDER BY f.id
    """)


@app.get("/api/forms/{form_id}")
def get_form(form_id: int) -> dict:
    f = db.form_with_fields(form_id)
    if not f:
        raise HTTPException(404, "No such form")
    return f


def _write_fields(form_id: int, fields: list[FieldIn]) -> None:
    keys = [f.key for f in fields]
    if len(set(keys)) != len(keys):
        raise HTTPException(400, "Field keys must be unique within a form.")
    db.execute("DELETE FROM fields WHERE form_id=?", (form_id,))
    db.executemany(
        "INSERT INTO fields (form_id, key, label, kind, options, hint, required, position) "
        "VALUES (?,?,?,?,?,?,?,?)",
        [(form_id, f.key, f.label, f.kind,
          json.dumps(f.options) if f.options else None,
          f.hint, int(f.required), i) for i, f in enumerate(fields)],
    )


@app.post("/api/forms")
def create_form(f: FormIn) -> dict:
    fid = db.execute("INSERT INTO forms (name, description, vocabulary, builtin) VALUES (?,?,?,0)",
                     (f.name, f.description, f.vocabulary))
    _write_fields(fid, f.fields)
    return db.form_with_fields(fid)


@app.put("/api/forms/{form_id}")
def update_form(form_id: int, f: FormIn) -> dict:
    if not db.one("SELECT 1 AS x FROM forms WHERE id=?", (form_id,)):
        raise HTTPException(404, "No such form")
    db.execute("UPDATE forms SET name=?, description=?, vocabulary=? WHERE id=?",
               (f.name, f.description, f.vocabulary, form_id))
    _write_fields(form_id, f.fields)
    return db.form_with_fields(form_id)


@app.delete("/api/forms/{form_id}")
def delete_form(form_id: int) -> dict:
    if not db.one("SELECT 1 AS x FROM forms WHERE id=?", (form_id,)):
        raise HTTPException(404, "No such form")
    db.execute("DELETE FROM forms WHERE id=?", (form_id,))
    return {"deleted": form_id}


# --- Recording + extraction ----------------------------------------------

def _insert_recording(name: str, dest: Path, info: audio.AudioInfo) -> int:
    return db.execute(
        "INSERT INTO recordings (filename, stored_path, seconds, snr_db, modulation, "
        "quality, warning) VALUES (?,?,?,?,?,?,?)",
        (name, str(dest), info.seconds, info.snr_db, info.modulation, info.quality, info.warning),
    )


@app.post("/api/recordings")
async def upload_recording(file: UploadFile = File(...)) -> dict:
    """Accepts 16-bit WAV. The browser decodes and downsamples before sending,
    so there is no codec on the server and no ffmpeg to install."""
    data = await file.read()
    if len(data) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"Recording is larger than {config.MAX_UPLOAD_MB} MB.")
    try:
        info = await asyncio.to_thread(audio.inspect, data)
    except Exception as e:                             # noqa: BLE001
        raise HTTPException(400, f"Could not read that audio: {e}")

    if info.seconds > config.MAX_AUDIO_SECONDS:
        raise HTTPException(400, f"That note is {info.seconds:.0f}s; the limit is "
                                 f"{config.MAX_AUDIO_SECONDS}s.")

    dest = Path(config.UPLOAD_DIR) / f"{uuid.uuid4().hex}.wav"
    await asyncio.to_thread(dest.write_bytes, data)
    rid = _insert_recording(Path(file.filename or "note.wav").name, dest, info)
    out = _public(db.one("SELECT * FROM recordings WHERE id=?", (rid,)))
    return out


@app.get("/api/recordings/{rec_id}/peaks")
def recording_peaks(rec_id: int, buckets: int = Query(400, ge=40, le=2000)) -> dict:
    """Waveform shape, so the UI can pin each field to where it was spoken."""
    r = db.one("SELECT stored_path, seconds FROM recordings WHERE id=?", (rec_id,))
    if not r or not Path(r["stored_path"]).exists():
        raise HTTPException(404, "No such recording")
    return {"seconds": r["seconds"],
            "peaks": audio.peaks(Path(r["stored_path"]).read_bytes(), buckets)}


@app.get("/api/recordings/{rec_id}/audio")
def recording_audio(rec_id: int, start_s: float | None = None, end_s: float | None = None):
    """The whole recording, or just the window one field was heard in."""
    r = db.one("SELECT stored_path FROM recordings WHERE id=?", (rec_id,))
    if not r or not Path(r["stored_path"]).exists():
        raise HTTPException(404, "No such recording")
    data = Path(r["stored_path"]).read_bytes()
    if start_s is not None and end_s is not None:
        data = audio.slice_wav(data, start_s, end_s)
    return Response(content=data, media_type="audio/wav")


async def _run_extraction(rec_id: int, form: dict) -> dict:
    rec = db.one("SELECT * FROM recordings WHERE id=?", (rec_id,))
    started = time.monotonic()
    record_id = db.execute("INSERT INTO records (recording_id, form_id) VALUES (?,?)",
                           (rec_id, form["id"]))
    try:
        wav = Path(rec["stored_path"]).read_bytes()
        out, tokens = await extract.extract(wav, form["fields"], form.get("vocabulary"))
    except extract.ExtractionError as e:
        db.execute("UPDATE records SET error=? WHERE id=?", (str(e)[:800], record_id))
        raise HTTPException(502, str(e))

    rows = []
    for f in form["fields"]:
        v = (out.get("fields") or {}).get(f["key"]) or {}
        conf = float(v.get("confidence") or 0)
        raw = str(v.get("value") or "")
        # Below the floor it was not really heard; store nothing rather than a
        # value someone might act on.
        value = extract.coerce(f["kind"], raw, f.get("options")) if conf > extract.MIN_CONFIDENCE else ""
        rows.append((record_id, f["id"], value, float(v.get("start_s") or 0),
                     float(v.get("end_s") or 0), conf, value))
    db.executemany(
        "INSERT INTO values_ (record_id, field_id, value, start_s, end_s, confidence, value_model) "
        "VALUES (?,?,?,?,?,?,?)", rows)

    db.execute("UPDATE records SET transcript=?, unmatched=?, language=?, tokens=?, "
               "seconds_taken=? WHERE id=?",
               (out.get("transcript", ""), out.get("unmatched", ""), out.get("language", ""),
                tokens, round(time.monotonic() - started, 2), record_id))
    return get_record(record_id)


class ExtractIn(BaseModel):
    recording_id: int
    form_id: int


@app.post("/api/extract")
async def run_extract(req: ExtractIn) -> dict:
    form = db.form_with_fields(req.form_id)
    if not form:
        raise HTTPException(404, "No such form")
    if not form["fields"]:
        raise HTTPException(400, f"{form['name']!r} has no fields yet, so there is "
                                 "nothing to fill in.")
    rec = db.one("SELECT * FROM recordings WHERE id=?", (req.recording_id,))
    if not rec:
        raise HTTPException(404, "No such recording")
    if rec["quality"] in ("silent", "unusable"):
        raise HTTPException(400, rec["warning"] or "That recording cannot be read.")
    ok, why = config.provider_ready()
    if not ok:
        raise HTTPException(503, why)
    return await _run_extraction(req.recording_id, form)


# --- Records --------------------------------------------------------------
# NOTE: the export routes are declared BEFORE /records/{record_id}. FastAPI
# matches in declaration order, so with the parameterised route first,
# GET /api/records/export.csv is read as record_id="export.csv" and 422s.

# --- Export ---------------------------------------------------------------

def _flat(form_id: int | None) -> tuple[list[str], list[dict]]:
    records = list_records(form_id=form_id, status="saved", limit=1000)
    keys: list[str] = []
    for r in records:
        for v in r["values"]:
            if v["key"] not in keys:
                keys.append(v["key"])
    rows = []
    for r in records:
        row = {"id": r["id"], "form": r["form_name"], "recorded_at": r["created_at"],
               "language": r["language"]}
        row.update({v["key"]: v["value"] for v in r["values"]})
        rows.append(row)
    return ["id", "form", "recorded_at", "language", *keys], rows


@app.get("/api/records/export.csv")
def export_csv(form_id: int | None = None) -> StreamingResponse:
    cols, rows = _flat(form_id)
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore")
    w.writeheader()
    w.writerows(rows)
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="records.csv"'})


@app.get("/api/records/export.json")
def export_json(form_id: int | None = None) -> list[dict]:
    return _flat(form_id)[1]


@app.post("/api/records/send")
async def send_records(form_id: int | None = None) -> dict:
    """POST saved records to whatever endpoint you configured. Generic on
    purpose — this project does not know what consumes them."""
    if not config.RECORD_WEBHOOK_URL:
        raise HTTPException(400, "No webhook configured. Set RECORD_WEBHOOK_URL in .env.")
    pending = [r for r in list_records(form_id=form_id, status="saved", limit=1000)
               if not r["exported_at"]]
    if not pending:
        return {"sent": 0, "detail": "Nothing new to send."}
    _, rows = _flat(form_id)
    ids = {r["id"] for r in pending}
    payload = {"source": "fieldnote", "records": [r for r in rows if r["id"] in ids]}
    headers = ({"Authorization": f"Bearer {config.RECORD_WEBHOOK_TOKEN}"}
               if config.RECORD_WEBHOOK_TOKEN else {})
    try:
        async with httpx.AsyncClient(timeout=30.0) as c:
            resp = await c.post(config.RECORD_WEBHOOK_URL, json=payload, headers=headers)
    except httpx.RequestError as e:
        raise HTTPException(502, f"Could not reach the webhook: {e}")
    if resp.status_code >= 300:
        raise HTTPException(502, f"Webhook returned HTTP {resp.status_code}: {resp.text[:200]}")
    db.executemany("UPDATE records SET exported_at=datetime('now') WHERE id=?",
                   [(i,) for i in ids])
    return {"sent": len(ids), "status": resp.status_code}



@app.get("/api/records/{record_id}")
def get_record(record_id: int) -> dict:
    r = db.one("""
        SELECT r.*, f.name AS form_name, rec.filename, rec.seconds, rec.quality,
               rec.warning, rec.snr_db
        FROM records r JOIN forms f ON f.id = r.form_id
        JOIN recordings rec ON rec.id = r.recording_id WHERE r.id=?""", (record_id,))
    if not r:
        raise HTTPException(404, "No such record")
    r["values"] = db.query("""
        SELECT v.*, fl.key, fl.label, fl.kind, fl.options, fl.required
        FROM values_ v JOIN fields fl ON fl.id = v.field_id
        WHERE v.record_id=? ORDER BY fl.position, fl.id""", (record_id,))
    for v in r["values"]:
        v["options"] = json.loads(v["options"]) if v["options"] else None
        v["heard"] = v["confidence"] > extract.MIN_CONFIDENCE
    return r


class ValueEdit(BaseModel):
    field_id: int
    value: str = Field(max_length=2000)


class SaveIn(BaseModel):
    values: list[ValueEdit] = []
    status: str = Field("saved", pattern="^(draft|saved)$")


@app.put("/api/records/{record_id}")
def save_record(record_id: int, body: SaveIn) -> dict:
    rec = get_record(record_id)
    by_field = {v["field_id"]: v for v in rec["values"]}
    for edit in body.values:
        cur = by_field.get(edit.field_id)
        if not cur:
            continue
        # `corrected` is only true when a human actually changed it, which makes
        # the correction rate a real number rather than a guess.
        changed = (edit.value or "") != (cur["value_model"] or "")
        db.execute("UPDATE values_ SET value=?, corrected=? WHERE id=?",
                   (edit.value, int(changed), cur["id"]))

    missing = [v["label"] for v in get_record(record_id)["values"]
               if v["required"] and not (v["value"] or "").strip()]
    if body.status == "saved" and missing:
        raise HTTPException(400, "Still needed: " + ", ".join(missing))

    db.execute("UPDATE records SET status=? WHERE id=?", (body.status, record_id))
    return get_record(record_id)


@app.delete("/api/records/{record_id}")
def delete_record(record_id: int) -> dict:
    r = db.one("SELECT recording_id FROM records WHERE id=?", (record_id,))
    if not r:
        raise HTTPException(404, "No such record")
    rec = db.one("SELECT stored_path FROM recordings WHERE id=?", (r["recording_id"],))
    if rec:
        Path(rec["stored_path"]).unlink(missing_ok=True)
    db.execute("DELETE FROM recordings WHERE id=?", (r["recording_id"],))   # cascades
    return {"deleted": record_id}


@app.get("/api/records")
def list_records(form_id: int | None = None, status: str | None = None,
                 limit: int = Query(200, ge=1, le=1000)) -> list[dict]:
    where, args = ["1=1"], []
    if form_id:
        where.append("r.form_id=?")
        args.append(form_id)
    if status:
        where.append("r.status=?")
        args.append(status)
    args.append(limit)
    rows = db.query(f"""
        SELECT r.id, r.form_id, r.status, r.transcript, r.language, r.created_at,
               r.exported_at, f.name AS form_name, rec.seconds, rec.quality
        FROM records r JOIN forms f ON f.id = r.form_id
        JOIN recordings rec ON rec.id = r.recording_id
        WHERE {' AND '.join(where)} ORDER BY r.id DESC LIMIT ?""", args)
    for r in rows:
        r["values"] = db.query("""
            SELECT fl.key, fl.label, v.value, v.corrected FROM values_ v
            JOIN fields fl ON fl.id = v.field_id
            WHERE v.record_id=? ORDER BY fl.position, fl.id""", (r["id"],))
    return rows


# --- Dashboard ------------------------------------------------------------

@app.get("/api/stats")
def stats() -> dict[str, Any]:
    tot = db.one("""SELECT COUNT(*) AS records, COALESCE(SUM(tokens),0) AS tokens,
                    COALESCE(SUM(seconds_taken),0) AS compute
                    FROM records WHERE status='saved'""") or {}
    audio_s = db.one("""SELECT COALESCE(SUM(rec.seconds),0) AS s FROM records r
                        JOIN recordings rec ON rec.id=r.recording_id
                        WHERE r.status='saved'""") or {}
    vals = db.one("""SELECT COUNT(*) AS n, SUM(corrected) AS corrected,
                     SUM(CASE WHEN confidence <= ? THEN 1 ELSE 0 END) AS not_heard
                     FROM values_ v JOIN records r ON r.id=v.record_id
                     WHERE r.status='saved'""", (extract.MIN_CONFIDENCE,)) or {}
    n = vals.get("n") or 0
    return {
        "records": tot.get("records", 0),
        "seconds_of_audio": round(audio_s.get("s") or 0, 1),
        "tokens": tot.get("tokens", 0),
        "compute_seconds": round(tot.get("compute") or 0, 1),
        "fields_filled": n,
        # The honest quality number: how often a human had to change something.
        "correction_rate": round(100 * (vals.get("corrected") or 0) / n, 1) if n else 0,
        "not_heard_rate": round(100 * (vals.get("not_heard") or 0) / n, 1) if n else 0,
        "by_form": db.query("""
            SELECT f.name, COUNT(r.id) AS records FROM forms f
            LEFT JOIN records r ON r.form_id=f.id AND r.status='saved'
            GROUP BY f.id ORDER BY records DESC"""),
        "by_language": db.query("""
            SELECT COALESCE(NULLIF(language,''),'unknown') AS language, COUNT(*) AS n
            FROM records WHERE status='saved' GROUP BY language ORDER BY n DESC"""),
        "recent": list_records(status="saved", limit=6),
    }
