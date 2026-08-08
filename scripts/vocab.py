import base64, json, sys
sys.path.insert(0, "/Users/admin-01/Desktop/Harsh_git and posts/10_repos/video-incident-intel")
import httpx
from backend import config
URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
F = ["location","issue","quantity","severity","due","reference"]
props = {k:{"type":"OBJECT","properties":{"value":{"type":"STRING"},"start_s":{"type":"NUMBER"},
       "end_s":{"type":"NUMBER"},"confidence":{"type":"NUMBER"}},
       "required":["value","start_s","end_s","confidence"]} for k in F}
schema={"type":"OBJECT","properties":{"transcript":{"type":"STRING"},
        "fields":{"type":"OBJECT","properties":props,"required":F}},"required":["transcript","fields"]}

VOCAB = ["pallet", "carton", "shrink wrap", "forklift", "aisle", "bay", "rack",
         "damaged", "crushed", "WH-", "shift"]

def run(label, vocab):
    extra = ""
    if vocab:
        extra = ("\n\nExpected vocabulary for this site — these words are likely to appear, "
                 "including inside Hindi speech, so prefer them over similar-sounding words:\n"
                 + ", ".join(vocab))
    payload={"contents":[{"role":"user","parts":[
     {"text":"Transcribe this note, then fill these fields IN ENGLISH regardless of the spoken "
             "language: location, issue, quantity (a number), severity, due, reference.\n"
             "start_s/end_s = where in the audio that information was spoken." + extra},
     {"inline_data":{"mime_type":"audio/wav","data":base64.b64encode(open("hinglish.wav","rb").read()).decode()}}]}],
     "generationConfig":{"temperature":0.0,"responseMimeType":"application/json","responseSchema":schema}}
    r=httpx.post(URL,json=payload,headers={"x-goog-api-key":config.GEMINI_API_KEY},timeout=120)
    out=json.loads(r.json()["candidates"][0]["content"]["parts"][0]["text"])
    print("=== %s ===" % label)
    print("  transcript:", out["transcript"][:120])
    print("  issue     :", out["fields"]["issue"]["value"])
    print("  location  :", out["fields"]["location"]["value"])
    ok = "pallet" in json.dumps(out).lower()
    print("  -> 'pallet' recovered:", "YES" if ok else "NO")
    print()

run("WITHOUT site vocabulary", None)
run("WITH site vocabulary", VOCAB)
