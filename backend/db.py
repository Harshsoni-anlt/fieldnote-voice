# SPDX-License-Identifier: Apache-2.0
"""SQLite storage. Stdlib sqlite3 — one file, no server, no ORM.

Schema in one sentence: a *form* is a set of *fields* somebody defined; a
*recording* is analysed against one form to produce a *record*; a record holds
one *value* per field, each carrying the audio window it was heard in.
"""

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any, Iterable

from . import config

SCHEMA = """
PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS forms (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT,
  -- Terms this site actually uses: locations, equipment, code prefixes. Passed
  -- with the audio. Without it "pallet" inside Hindi speech came back as
  -- "toilet" in one test on a synthetic voice (docs/BRIEF.md).
  vocabulary  TEXT,
  builtin     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fields (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id   INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  key       TEXT NOT NULL,            -- machine name, used in exports
  label     TEXT NOT NULL,            -- what a person sees
  kind      TEXT NOT NULL,            -- text | number | choice | date | bool
  options   TEXT,                     -- JSON array, for kind=choice
  hint      TEXT,                     -- extra instruction passed to the model
  required  INTEGER NOT NULL DEFAULT 0,
  position  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fields_form ON fields(form_id, position);

CREATE TABLE IF NOT EXISTS recordings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  filename    TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  seconds     REAL,
  snr_db      REAL,
  modulation  REAL,
  quality     TEXT,                   -- good | poor | unusable | silent
  warning     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  recording_id  INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  form_id       INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  transcript    TEXT,
  -- Anything said that no field asked about. Dropping it silently would lose
  -- the thing the person thought was worth saying.
  unmatched     TEXT,
  language      TEXT,
  status        TEXT NOT NULL DEFAULT 'draft',   -- draft | saved
  tokens        INTEGER DEFAULT 0,
  seconds_taken REAL DEFAULT 0,
  error         TEXT,
  exported_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_records_form ON records(form_id, created_at);

CREATE TABLE IF NOT EXISTS values_ (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id  INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  field_id   INTEGER NOT NULL REFERENCES fields(id) ON DELETE CASCADE,
  value      TEXT,
  start_s    REAL,
  end_s      REAL,
  confidence REAL,
  -- Set when a human changed it. The original stays in `value_model` so the
  -- correction rate is measurable rather than guessed at.
  value_model TEXT,
  corrected  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_values_record ON values_(record_id);
"""

_local = threading.local()


def conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        Path(config.DB_PATH).parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(config.DB_PATH, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("PRAGMA busy_timeout=10000")
        _local.conn = c
    return c


def query(sql: str, args: Iterable = ()) -> list[dict]:
    return [dict(r) for r in conn().execute(sql, tuple(args)).fetchall()]


def one(sql: str, args: Iterable = ()) -> dict | None:
    r = conn().execute(sql, tuple(args)).fetchone()
    return dict(r) if r else None


def execute(sql: str, args: Iterable = ()) -> int:
    c = conn()
    cur = c.execute(sql, tuple(args))
    c.commit()
    return cur.lastrowid


def executemany(sql: str, rows: list[tuple]) -> None:
    c = conn()
    c.executemany(sql, rows)
    c.commit()


# --- Built-in forms -------------------------------------------------------
# Starting points, not the product. The point is that you write your own.

BUILTIN_FORMS: list[dict[str, Any]] = [
    {
        "name": "Damage report",
        "description": "Something is broken, crushed or leaking and somebody needs to know.",
        "vocabulary": "pallet, carton, rack, bay, aisle, shrink wrap, forklift, "
                      "damaged, crushed, leaking, SKU, WH-",
        "fields": [
            {"key": "location", "label": "Location", "kind": "text", "required": 1,
             "hint": "Aisle, bay, zone or area name"},
            {"key": "issue", "label": "What is wrong", "kind": "text", "required": 1},
            {"key": "quantity", "label": "Items affected", "kind": "number"},
            {"key": "severity", "label": "Severity", "kind": "choice",
             "options": ["low", "medium", "high", "critical"]},
            {"key": "due", "label": "Needed by", "kind": "text",
             "hint": "A deadline in any phrasing — 'before the Monday shift', "
                     "'end of day', 'Monday shift se pehle'. Without this hint it "
                     "gets heard but filed as unmatched instead of here."},
            {"key": "reference", "label": "Reference number", "kind": "text",
             "hint": "Often spoken letter by letter, e.g. W H four nine two one"},
        ],
    },
    {
        "name": "Delivery exception",
        "description": "A delivery that did not go to plan.",
        "vocabulary": "consignment, docket, LR number, e-way bill, carton, seal, "
                      "short, damaged, refused, gate, dock",
        "fields": [
            {"key": "reference", "label": "Docket or LR number", "kind": "text", "required": 1},
            {"key": "problem", "label": "What happened", "kind": "text", "required": 1},
            {"key": "shortfall", "label": "Items short or damaged", "kind": "number"},
            {"key": "accepted", "label": "Did the customer accept it", "kind": "bool"},
            {"key": "action", "label": "What happens next", "kind": "text"},
        ],
    },
    {
        "name": "Equipment check",
        "description": "Routine inspection of a machine or vehicle.",
        "vocabulary": "forklift, reach truck, pallet jack, battery, hydraulic, "
                      "hour meter, tyre, brake, charger, service due",
        "fields": [
            {"key": "asset", "label": "Asset ID", "kind": "text", "required": 1},
            {"key": "condition", "label": "Condition", "kind": "choice",
             "options": ["ok", "needs attention", "out of service"]},
            {"key": "faults", "label": "Faults noticed", "kind": "text"},
            {"key": "hours", "label": "Hour meter reading", "kind": "number"},
            {"key": "safe", "label": "Safe to keep using", "kind": "bool"},
        ],
    },
]


def init(seed_builtins: bool = True) -> None:
    conn().executescript(SCHEMA)
    conn().commit()
    if seed_builtins and not one("SELECT 1 AS x FROM forms LIMIT 1"):
        for f in BUILTIN_FORMS:
            fid = execute(
                "INSERT INTO forms (name, description, vocabulary, builtin) VALUES (?,?,?,1)",
                (f["name"], f["description"], f["vocabulary"]),
            )
            executemany(
                "INSERT INTO fields (form_id, key, label, kind, options, hint, required, position) "
                "VALUES (?,?,?,?,?,?,?,?)",
                [
                    (fid, x["key"], x["label"], x["kind"],
                     json.dumps(x["options"]) if x.get("options") else None,
                     x.get("hint"), int(x.get("required", 0)), i)
                    for i, x in enumerate(f["fields"])
                ],
            )


def form_with_fields(form_id: int) -> dict | None:
    f = one("SELECT * FROM forms WHERE id=?", (form_id,))
    if not f:
        return None
    f["fields"] = query("SELECT * FROM fields WHERE form_id=? ORDER BY position, id", (form_id,))
    for x in f["fields"]:
        x["options"] = json.loads(x["options"]) if x["options"] else None
    return f
