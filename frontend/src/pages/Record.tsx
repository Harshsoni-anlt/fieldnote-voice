import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  audioUrl,
  type FieldRecord,
  type Form,
  type Recording,
  type RecordValue,
} from "../api";
import { mmss, startRecording, toWav, type Recorder } from "../audio";
import {
  Button,
  Card,
  ErrorNote,
  Field,
  inputClass,
  inputStyle,
  QualityBadge,
  Spinner,
} from "../components/ui";

type Stage = "idle" | "recording" | "checking" | "extracting" | "review";

export default function Record({ onSaved }: { onSaved: () => void }) {
  const [forms, setForms] = useState<Form[]>([]);
  const [formId, setFormId] = useState<number | null>(null);
  // The list endpoint returns field_count but not the fields themselves, so the
  // selected form is fetched in full. Reading forms.find(...).fields off the
  // list was undefined and took the whole page down.
  const [form, setForm] = useState<Form | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [record, setRecord] = useState<FieldRecord | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const recorder = useRef<Recorder | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.forms().then((f) => {
      setForms(f);
      setFormId((cur) => cur ?? f[0]?.id ?? null);
    }).catch((e) => setError(e.message));
  }, []);

  // Timer and level meter while recording. The meter matters: without it people
  // talk for a minute into a muted mic and only find out afterwards.
  useEffect(() => {
    if (stage !== "recording") return;
    const t = setInterval(() => {
      setElapsed((s) => s + 0.1);
      setLevel(recorder.current?.level() ?? 0);
    }, 100);
    return () => clearInterval(t);
  }, [stage]);

  useEffect(() => {
    if (formId == null) return;
    api.form(formId).then(setForm).catch((e) => setError(e.message));
  }, [formId]);

  const handleAudio = useCallback(
    async (wav: Blob, name: string) => {
      setStage("checking");
      setError("");
      try {
        const rec = await api.upload(wav, name);
        setRecording(rec);
        // A recording the gate calls unusable never reaches the model: it would
        // come back with confident invented values and no way to tell.
        if (rec.quality === "unusable" || rec.quality === "silent") {
          setStage("idle");
          return;
        }
        setStage("extracting");
        const r = await api.extract(rec.id, formId!);
        setRecord(r);
        setEdits(Object.fromEntries(r.values.map((v) => [v.field_id, v.value])));
        setStage("review");
      } catch (e) {
        setError((e as Error).message);
        setStage("idle");
      }
    },
    [formId],
  );

  const begin = async () => {
    setError("");
    setRecord(null);
    setRecording(null);
    setElapsed(0);
    try {
      recorder.current = await startRecording();
      setStage("recording");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const finish = async () => {
    if (!recorder.current) return;
    const blob = await recorder.current.stop();
    recorder.current = null;
    try {
      await handleAudio(await toWav(blob), "recording.wav");
    } catch (e) {
      setError((e as Error).message);
      setStage("idle");
    }
  };

  const discard = () => {
    recorder.current?.cancel();
    recorder.current = null;
    setStage("idle");
    setElapsed(0);
  };

  const save = async (status: "draft" | "saved") => {
    if (!record) return;
    try {
      await api.saveRecord(
        record.id,
        record.values.map((v) => ({ field_id: v.field_id, value: edits[v.field_id] ?? "" })),
        status,
      );
      setStage("idle");
      setRecord(null);
      setRecording(null);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Record a note</h1>
        <p className="text-sm mt-0.5" style={{ color: "var(--ink-muted)" }}>
          Speak normally. Say the things the form asks for, in any order, in any language.
        </p>
      </header>

      {error && <ErrorNote onDismiss={() => setError("")}>{error}</ErrorNote>}

      {stage !== "review" && (
        <Card>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Form" hint="Which set of fields to fill in">
              <select
                value={formId ?? ""}
                onChange={(e) => setFormId(Number(e.target.value))}
                className={inputClass}
                style={inputStyle}
                disabled={stage === "recording"}
              >
                {forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.field_count} fields)
                  </option>
                ))}
              </select>
            </Field>
            {form?.fields && (
              <div>
                <span className="text-xs font-medium">It will listen for</span>
                <div className="flex flex-wrap gap-1 mt-2">
                  {form.fields.map((x) => (
                    <span
                      key={x.id}
                      className="text-[11px] px-2 py-1 rounded-md"
                      style={{ background: "var(--surface-2)", color: "var(--ink-2)" }}
                      title={x.hint ?? undefined}
                    >
                      {x.label}
                      {x.required ? " *" : ""}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-col items-center py-6">
            {stage === "idle" && (
              <>
                <button
                  onClick={begin}
                  aria-label="Start recording"
                  className="w-20 h-20 rounded-full grid place-items-center transition-transform hover:scale-105"
                  style={{ background: "var(--series-1)", boxShadow: "0 12px 36px -14px var(--series-1)" }}
                >
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="#fff" aria-hidden>
                    <path d="M12 5a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 12 5m5 6.5a5 5 0 0 1-4 4.9V19h-2v-2.6a5 5 0 0 1-4-4.9z" />
                  </svg>
                </button>
                <p className="text-xs mt-3" style={{ color: "var(--ink-muted)" }}>
                  Tap to record, or{" "}
                  <button
                    className="underline hover:opacity-70"
                    onClick={() => fileRef.current?.click()}
                  >
                    upload a file
                  </button>
                </p>
                <input
                  ref={fileRef}
                  type="file"
                  accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setError("");
                    try {
                      // The browser decodes mp3/m4a/webm too, so the server
                      // never needs a codec.
                      await handleAudio(await toWav(f), f.name);
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                />
              </>
            )}

            {stage === "recording" && (
              <>
                <div className="relative">
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-full"
                    style={{
                      background: "var(--sev-critical)",
                      opacity: 0.25,
                      transform: `scale(${1 + level * 0.9})`,
                      transition: "transform .1s linear",
                    }}
                  />
                  <button
                    onClick={finish}
                    aria-label="Stop recording"
                    className="relative w-20 h-20 rounded-full grid place-items-center"
                    style={{ background: "var(--sev-critical)" }}
                  >
                    <span className="w-6 h-6 rounded-[4px] bg-white" />
                  </button>
                </div>
                <p className="text-2xl font-semibold tnum mt-4">{mmss(elapsed)}</p>
                <p className="text-xs mt-1" style={{ color: "var(--ink-muted)" }}>
                  {level < 0.02 ? "Not hearing anything — check the mic" : "Listening…"}
                </p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="primary" onClick={finish}>
                    Stop and read it
                  </Button>
                  <Button size="sm" onClick={discard}>
                    Discard
                  </Button>
                </div>
              </>
            )}

            {(stage === "checking" || stage === "extracting") && (
              <div className="py-6 text-center">
                <div className="flex justify-center">
                  <Spinner
                    label={stage === "checking" ? "Checking the recording…" : "Reading the note…"}
                  />
                </div>
                <p className="text-xs mt-3 max-w-sm" style={{ color: "var(--ink-muted)" }}>
                  {stage === "checking"
                    ? "Measuring the noise floor before spending anything."
                    : "Transcribing and filling the form in one pass."}
                </p>
              </div>
            )}
          </div>

          {recording && (recording.quality === "unusable" || recording.quality === "silent") && (
            <div
              className="rounded-lg border px-4 py-3 text-sm"
              style={{ borderColor: "var(--sev-critical)", background: "var(--surface-2)" }}
            >
              <div className="flex items-center gap-2 mb-1">
                <QualityBadge quality={recording.quality} small />
                <span className="text-xs tnum" style={{ color: "var(--ink-muted)" }}>
                  {recording.seconds}s · {recording.snr_db} dB
                </span>
              </div>
              <p className="leading-relaxed">{recording.warning}</p>
              <div className="mt-3">
                <Button size="sm" variant="primary" onClick={begin}>
                  Record again
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {stage === "review" && record && recording && (
        <Review
          record={record}
          recording={recording}
          edits={edits}
          setEdits={setEdits}
          onSave={save}
          onDiscard={() => {
            setStage("idle");
            setRecord(null);
          }}
        />
      )}
    </div>
  );
}

function Review({
  record,
  recording,
  edits,
  setEdits,
  onSave,
  onDiscard,
}: {
  record: FieldRecord;
  recording: Recording;
  edits: Record<number, string>;
  setEdits: (e: Record<number, string>) => void;
  onSave: (s: "draft" | "saved") => void;
  onDiscard: () => void;
}) {
  const [playing, setPlaying] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  /** Play just the seconds this value was heard in — the point of the whole thing. */
  const play = (v: RecordValue) => {
    audioRef.current?.pause();
    const a = new Audio(audioUrl(recording.id, v.start_s, v.end_s));
    audioRef.current = a;
    setPlaying(v.field_id);
    a.onended = () => setPlaying(null);
    a.play().catch(() => setPlaying(null));
  };

  const missing = record.values.filter((v) => v.required && !(edits[v.field_id] ?? "").trim());

  return (
    <div className="space-y-5">
      <Card
        title="Check it, then save"
        subtitle="Every value says where it was heard. Play it and correct anything that is wrong."
        actions={<QualityBadge quality={recording.quality} small />}
      >
        {recording.warning && (
          <p className="text-xs mb-4 leading-relaxed" style={{ color: "var(--sev-medium)" }}>
            {recording.warning}
          </p>
        )}

        <div className="space-y-3">
          {record.values.map((v) => (
            <div
              key={v.id}
              className="grid sm:grid-cols-[190px_1fr_auto] gap-3 items-start rounded-lg px-3 py-2.5"
              style={{ background: "var(--surface-2)" }}
            >
              <div className="pt-2">
                <div className="text-xs font-medium">
                  {v.label}
                  {v.required ? <span style={{ color: "var(--sev-critical)" }}> *</span> : null}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
                  {v.heard ? (
                    <>
                      heard at {v.start_s.toFixed(1)}s · {Math.round(v.confidence * 100)}%
                    </>
                  ) : (
                    "not mentioned"
                  )}
                </div>
              </div>

              {v.kind === "choice" && v.options ? (
                <select
                  value={edits[v.field_id] ?? ""}
                  onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })}
                  className={inputClass}
                  style={inputStyle}
                >
                  <option value="">—</option>
                  {v.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : v.kind === "bool" ? (
                <select
                  value={edits[v.field_id] ?? ""}
                  onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })}
                  className={inputClass}
                  style={inputStyle}
                >
                  <option value="">—</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : (
                <input
                  value={edits[v.field_id] ?? ""}
                  onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })}
                  placeholder={v.heard ? "" : "Not mentioned in the note"}
                  className={inputClass}
                  style={inputStyle}
                />
              )}

              <button
                onClick={() => play(v)}
                disabled={!v.heard}
                title={v.heard ? "Play the moment this was heard" : "Nothing was heard for this field"}
                className="mt-0.5 w-9 h-9 rounded-lg grid place-items-center transition-colors disabled:opacity-25"
                style={{ background: "var(--surface)", color: "var(--ink-2)" }}
              >
                {playing === v.field_id ? (
                  <span className="w-2.5 h-2.5 rounded-[2px]" style={{ background: "var(--series-1)" }} />
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </button>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 mt-5 flex-wrap">
          <Button variant="primary" onClick={() => onSave("saved")} disabled={missing.length > 0}>
            Save record
          </Button>
          <Button onClick={() => onSave("draft")}>Keep as draft</Button>
          <Button variant="ghost" onClick={onDiscard}>
            Discard
          </Button>
          {missing.length > 0 && (
            <span className="text-xs" style={{ color: "var(--sev-medium)" }}>
              Still needed: {missing.map((m) => m.label).join(", ")}
            </span>
          )}
        </div>
      </Card>

      <Card title="What was said" subtitle={`${record.language || "unknown"} · ${recording.seconds}s · ${record.tokens} tokens`}>
        <audio controls src={audioUrl(recording.id)} className="w-full mb-3" />
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{record.transcript}</p>
        {record.unmatched && (
          <div className="mt-4 pt-3 border-t" style={{ borderColor: "var(--border)" }}>
            <div className="text-[11px] uppercase tracking-wider mb-1" style={{ color: "var(--ink-muted)" }}>
              Said, but no field asked for it
            </div>
            <p className="text-sm leading-relaxed">{record.unmatched}</p>
          </div>
        )}
      </Card>
    </div>
  );
}
