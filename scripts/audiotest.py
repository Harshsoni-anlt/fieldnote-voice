import base64, json, os, sys, time
sys.path.insert(0, "/Users/admin-01/Desktop/Harsh_git and posts/10_repos/video-incident-intel")
import httpx
from backend import config

MODEL = "gemini-3.5-flash-lite"
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"

# A schema the *user* defined — this is the whole product idea.
FIELDS = [
    {"key": "location",  "label": "Location",        "type": "text"},
    {"key": "issue",     "label": "What is wrong",   "type": "text"},
    {"key": "quantity",  "label": "Items affected",  "type": "number"},
    {"key": "severity",  "label": "Severity",        "type": "choice", "options": ["low","medium","high","critical"]},
    {"key": "due",       "label": "Needed by",       "type": "text"},
    {"key": "reference", "label": "Reference number","type": "text"},
    {"key": "colour",    "label": "Paint colour",    "type": "text"},   # deliberately absent from the audio
]

props = {}
for f in FIELDS:
    props[f["key"]] = {
        "type": "OBJECT",
        "properties": {
            "value": {"type": "STRING"},
            "start_s": {"type": "NUMBER"},
            "end_s": {"type": "NUMBER"},
            "confidence": {"type": "NUMBER"},
        },
        "required": ["value", "start_s", "end_s", "confidence"],
    }

schema = {"type": "OBJECT", "properties": {
    "transcript": {"type": "STRING"},
    "fields": {"type": "OBJECT", "properties": props, "required": list(props)},
}, "required": ["transcript", "fields"]}

lines = []
for f in FIELDS:
    hint = f"one of: {', '.join(f['options'])}" if f.get("options") else f["type"]
    lines.append(f"  - {f['key']} ({f['label']}): {hint}")

prompt = (
    "Transcribe this spoken note, then fill in the fields below from what was said.\n\n"
    "Fields:\n" + "\n".join(lines) + "\n\n"
    "For every field give start_s and end_s: the timestamps in the audio where that "
    "information was spoken, so a person can play back the exact moment and check it.\n"
    'If the note does not mention a field, set value to "" and confidence to 0.'
)

payload = {
    "contents": [{"role": "user", "parts": [
        {"text": prompt},
        {"inline_data": {"mime_type": "audio/wav",
                         "data": base64.b64encode(open("note.wav","rb").read()).decode()}},
    ]}],
    "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json",
                         "responseSchema": schema},
}

t = time.monotonic()
r = httpx.post(URL, json=payload, headers={"x-goog-api-key": config.GEMINI_API_KEY}, timeout=120)
took = time.monotonic() - t
print(f"HTTP {r.status_code} in {took:.1f}s")
if r.status_code != 200:
    print(r.text[:600]); raise SystemExit(1)
d = r.json()
u = d.get("usageMetadata", {})
print(f"tokens: {u.get('promptTokenCount')} in / {u.get('totalTokenCount')} total  (19.3s of audio)")
out = json.loads(d["candidates"][0]["content"]["parts"][0]["text"])
print("\nTRANSCRIPT:", out["transcript"][:150], "...\n")
print(f"{'field':11s} {'value':34s} {'window':>13s}  conf")
for k, v in out["fields"].items():
    win = f"{v['start_s']:.1f}-{v['end_s']:.1f}s" if v["confidence"] else "—"
    print(f"{k:11s} {str(v['value'])[:34]:34s} {win:>13s}  {v['confidence']}")
