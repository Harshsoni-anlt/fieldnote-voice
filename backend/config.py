# SPDX-License-Identifier: Apache-2.0
"""Settings, all overridable from .env. No secrets have defaults."""

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent

load_dotenv(ROOT / ".env")
load_dotenv(ROOT.parent / ".env")          # convenience for keys already on this machine


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


# run.sh copies .env.example to .env on first run and load_dotenv does not
# override, so an untouched placeholder would shadow a real key for good — and
# the app would report "API key not valid" rather than "you haven't set one",
# which sends you looking in exactly the wrong place. Learned the hard way.
_PLACEHOLDERS = {"", "your-key-here", "changeme", "xxx", "todo", "none"}


def _first_real(*names: str) -> str:
    for n in names:
        v = (os.getenv(n) or "").strip().strip("\"'")
        if v.lower() not in _PLACEHOLDERS:
            return v
    return ""


# --- Storage ---
DATA_DIR = Path(os.getenv("DATA_DIR", ROOT / "data"))
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = Path(os.getenv("DB_PATH", DATA_DIR / "fieldnote.db"))
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# --- Provider ---
PROVIDER = os.getenv("PROVIDER", "gemini").lower()
GEMINI_API_KEY = _first_real("GEMINI_API_KEY", "GOOGLE_API_KEY")
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
MODEL = os.getenv("MODEL", "gemini-3.5-flash-lite")

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")

# --- Limits ---
# Audio costs ~32 tokens/second, so length is cheap; this is a sanity bound, not
# a cost control. Inline upload has to stay under the request ceiling.
MAX_AUDIO_SECONDS = _int("MAX_AUDIO_SECONDS", 600)
MAX_UPLOAD_MB = _int("MAX_UPLOAD_MB", 25)

# Fill a form automatically on first run so the app opens showing the product
# working rather than an empty page. One API call. Set 0 for a clean install.
SEED_DEMO = os.getenv("SEED_DEMO", "1").lower() not in ("0", "false", "no", "off")

# --- Optional: route finished records downstream --------------------------
# POST saved records as JSON to any endpoint. Deliberately generic: this project
# does not know or care what consumes them.
RECORD_WEBHOOK_URL = os.getenv("RECORD_WEBHOOK_URL", "")
RECORD_WEBHOOK_TOKEN = os.getenv("RECORD_WEBHOOK_TOKEN", "")

CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")


def provider_ready() -> tuple[bool, str]:
    if PROVIDER == "gemini":
        if not GEMINI_API_KEY:
            return False, ("No Gemini API key yet. Get a free one (no card) at "
                           "https://aistudio.google.com/apikey, put it in .env as "
                           "GEMINI_API_KEY=... and restart.")
        return True, ""
    if PROVIDER == "ollama":
        return True, ""
    return False, f"Unknown PROVIDER={PROVIDER!r}. Use 'gemini' or 'ollama'."
