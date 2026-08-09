import { useCallback, useEffect, useRef, useState } from "react";
import { api, audioUrl, type FieldRecord, type Form, type Recording, type RecordValue } from "../api";
import { mmss, startRecording, toWav, type Recorder } from "../audio";
import Waveform, { type Span } from "../components/Waveform";
import { Button, ErrorNote, inputClass, inputStyle, QualityBadge, Section, Spinner } from "../components/ui";

type Stage = "idle" | "recording" | "checking" | "extracting" | "review";

/**
 * Deliberately almost empty. One thing to do, one thing on screen.
 *
 * The form picker is a line of text rather than a labelled control in a panel:
 * choosing a form is a once-a-day decision, recording is the every-time one, and
 * they should not look equally important.
 */
export default function Record({ onSaved }: { onSaved: () => void }) {
  const [forms, setForms] = useState<Form[]>([]);
  const [formId, setFormId] = useState<number | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [record, setRecord] = useState<FieldRecord | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [picking, setPicking] = useState(false);
  const recorder = useRef<Recorder | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.forms().then((f) => { setForms(f); setFormId((c) => c ?? f[0]?.id ?? null); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (formId == null) return;
    api.form(formId).then(setForm).catch((e) => setError(e.message));
  }, [formId]);
  useEffect(() => {
    if (stage !== "recording") return;
    const t = setInterval(() => { setElapsed((s) => s + 0.1); setLevel(recorder.current?.level() ?? 0); }, 100);
    return () => clearInterval(t);
  }, [stage]);

  const handleAudio = useCallback(async (wav: Blob, name: string) => {
    setStage("checking"); setError("");
    try {
      const rec = await api.upload(wav, name);
      setRecording(rec);
      if (rec.quality === "unusable" || rec.quality === "silent") { setStage("idle"); return; }
      setStage("extracting");
      const r = await api.extract(rec.id, formId!);
      setRecord(r);
      setEdits(Object.fromEntries(r.values.map((v) => [v.field_id, v.value])));
      setStage("review");
    } catch (e) { setError((e as Error).message); setStage("idle"); }
  }, [formId]);

  const begin = async () => {
    setError(""); setRecord(null); setRecording(null); setElapsed(0);
    try { recorder.current = await startRecording(); setStage("recording"); }
    catch (e) { setError((e as Error).message); }
  };

  const finish = async () => {
    if (!recorder.current) return;
    try {
      const wav = await recorder.current.stop();
      recorder.current = null;
      await handleAudio(wav, "recording.wav");
    } catch (e) { setError((e as Error).message); setStage("idle"); }
  };

  const save = async (status: "draft" | "saved") => {
    if (!record) return;
    try {
      await api.saveRecord(record.id,
        record.values.map((v) => ({ field_id: v.field_id, value: edits[v.field_id] ?? "" })), status);
      setStage("idle"); setRecord(null); setRecording(null); onSaved();
    } catch (e) { setError((e as Error).message); }
  };

  if (stage === "review" && record && recording) {
    return <Review record={record} recording={recording} edits={edits} setEdits={setEdits}
                   onSave={save} onDiscard={() => { setStage("idle"); setRecord(null); }} />;
  }

  const blocked = recording && (recording.quality === "unusable" || recording.quality === "silent");

  return (
    <div className="pt-6">
      {error && <div className="mb-10"><ErrorNote onDismiss={() => setError("")}>{error}</ErrorNote></div>}

      <div className="text-center mb-14">
        <p className="text-sm" style={{ color: "var(--ink-muted)" }}>
          Recording a{" "}
          <button onClick={() => setPicking((v) => !v)} disabled={stage === "recording"}
                  className="font-medium underline underline-offset-4 decoration-dotted hover:opacity-70 disabled:no-underline"
                  style={{ color: "var(--ink)" }}>
            {form?.name ?? "…"}
          </button>
        </p>
        {picking ? (
          <div className="mt-4 flex flex-wrap justify-center gap-1.5 fade-up">
            {forms.map((f) => (
              <button key={f.id} onClick={() => { setFormId(f.id); setPicking(false); }}
                      className="text-xs px-3.5 py-1.5 rounded-full transition-colors"
                      style={{ background: f.id === formId ? "var(--series-1)" : "var(--surface-2)",
                               color: f.id === formId ? "#04201c" : "var(--ink-2)" }}>
                {f.name}
              </button>
            ))}
          </div>
        ) : form?.fields ? (
          <p className="text-xs mt-2.5 max-w-md mx-auto leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            {form.fields.map((x) => x.label).join("  ·  ")}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col items-center">
        {stage === "idle" && (
          <>
            <button onClick={begin} aria-label="Start recording"
                    className="w-28 h-28 rounded-full grid place-items-center transition-transform hover:scale-105 active:scale-95"
                    style={{ background: "var(--series-1)", boxShadow: "0 22px 60px -22px var(--series-1)" }}>
              <svg width="38" height="38" viewBox="0 0 24 24" fill="#04201c" aria-hidden>
                <path d="M12 5a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 12 5m5 6.5a5 5 0 0 1-4 4.9V19h-2v-2.6a5 5 0 0 1-4-4.9z" />
              </svg>
            </button>
            <p className="text-sm mt-7" style={{ color: "var(--ink-2)" }}>Tap and speak</p>
            <button onClick={() => fileRef.current?.click()}
                    className="text-xs mt-2 hover:opacity-70 transition-opacity" style={{ color: "var(--ink-muted)" }}>
              or upload a file
            </button>
            <input ref={fileRef} type="file" className="hidden"
                   accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
                   onChange={async (e) => {
                     const f = e.target.files?.[0]; if (!f) return; setError("");
                     try { await handleAudio(await toWav(f), f.name); }
                     catch (err) { setError((err as Error).message); }
                   }} />
          </>
        )}

        {stage === "recording" && (
          <>
            <button onClick={finish} aria-label="Stop recording"
                    className="relative w-28 h-28 rounded-full grid place-items-center"
                    style={{ background: "var(--sev-critical)" }}>
              {/* The ring breathes with your voice — visible proof the mic is live. */}
              <span aria-hidden className="absolute inset-0 rounded-full"
                    style={{ boxShadow: `0 0 0 ${6 + level * 26}px rgba(208,59,59,.13)`,
                             transition: "box-shadow .1s linear" }} />
              <span className="relative w-8 h-8 rounded-lg bg-white" />
            </button>
            <p className="text-4xl font-semibold tnum mt-8 tracking-tight">{mmss(elapsed)}</p>
            <p className="text-xs mt-2" style={{ color: level < 0.02 ? "var(--sev-medium)" : "var(--ink-muted)" }}>
              {level < 0.02 ? "Not hearing anything — check the mic" : "Listening"}
            </p>
            <div className="mt-8">
              <Button variant="ghost"
                      onClick={() => { recorder.current?.cancel(); recorder.current = null; setStage("idle"); }}>
                Discard
              </Button>
            </div>
          </>
        )}

        {(stage === "checking" || stage === "extracting") && (
          <div className="py-16 text-center">
            <div className="flex justify-center">
              <Spinner label={stage === "checking" ? "Checking the recording" : "Reading the note"} />
            </div>
            <p className="text-xs mt-4 max-w-xs mx-auto leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              {stage === "checking"
                ? "Measuring the noise floor before spending anything."
                : "Transcribing and filling the form in one pass."}
            </p>
          </div>
        )}
      </div>

      {blocked && (
        <div className="mt-14 max-w-sm mx-auto text-center">
          <QualityBadge quality={recording!.quality} />
          <p className="text-sm mt-3 leading-relaxed" style={{ color: "var(--ink-2)" }}>{recording!.warning}</p>
          <div className="mt-6"><Button variant="primary" onClick={begin}>Record again</Button></div>
        </div>
      )}
    </div>
  );
}

function Review({ record, recording, edits, setEdits, onSave, onDiscard }: {
  record: FieldRecord; recording: Recording;
  edits: Record<number, string>; setEdits: (e: Record<number, string>) => void;
  onSave: (s: "draft" | "saved") => void; onDiscard: () => void;
}) {
  const [playing, setPlaying] = useState<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    api.peaks(recording.id).then((p) => setPeaks(p.peaks)).catch(() => setPeaks([]));
    return () => audioRef.current?.pause();
  }, [recording.id]);

  const play = (v: RecordValue) => {
    if (!v.heard) return;
    audioRef.current?.pause();
    const a = new Audio(audioUrl(recording.id, v.start_s, v.end_s));
    audioRef.current = a;
    setPlaying(v.field_id); setActive(v.field_id);
    a.onended = () => setPlaying(null);
    a.play().catch(() => setPlaying(null));
  };

  const spans: Span[] = record.values.map((v) => ({
    id: v.field_id, label: v.label, start: v.start_s, end: v.end_s, heard: v.heard }));
  const byField = new Map(record.values.map((v) => [v.field_id, v]));
  const missing = record.values.filter((v) => v.required && !(edits[v.field_id] ?? "").trim());

  return (
    <div className="pt-6">
      <Section title="What you said"
               aside={<span className="flex items-center gap-3">
                 <QualityBadge quality={recording.quality} />
                 <span className="tnum">{recording.seconds}s</span></span>}>
        <Waveform peaks={peaks} seconds={recording.seconds} spans={spans}
                  activeId={active} playingId={playing}
                  onPick={(id) => { const v = byField.get(id); if (v) play(v); }} />
        {recording.warning && (
          <p className="text-xs mt-4" style={{ color: "var(--sev-medium)" }}>{recording.warning}</p>
        )}
        <p className="text-[15px] mt-7 leading-relaxed">{record.transcript}</p>
        <div className="flex items-center gap-2.5 mt-4 text-[11px]" style={{ color: "var(--ink-muted)" }}>
          <span>{record.language}</span><span>·</span><span className="tnum">{record.tokens} tokens</span>
          <audio controls src={audioUrl(recording.id)} className="ml-auto h-7" style={{ maxWidth: 200 }} />
        </div>
      </Section>

      <Section title="The record" aside="Correct anything that is wrong">
        {record.values.map((v) => {
          const on = active === v.field_id;
          return (
            <div key={v.id}
                 onMouseEnter={() => setActive(v.field_id)} onMouseLeave={() => setActive(null)}
                 className="grid grid-cols-[145px_1fr_auto] gap-4 items-center py-3.5 border-b transition-colors"
                 style={{ borderColor: on ? "var(--series-1)" : "var(--border)" }}>
              <div>
                <div className="text-xs" style={{ color: "var(--ink-2)" }}>
                  {v.label}{!!v.required && <span style={{ color: "var(--sev-critical)" }}> *</span>}
                </div>
                <div className="text-[10px] mt-0.5 tnum" style={{ color: "var(--ink-muted)" }}>
                  {v.heard ? `${v.start_s.toFixed(1)}s · ${Math.round(v.confidence * 100)}%` : "not mentioned"}
                </div>
              </div>

              {v.kind === "choice" && v.options ? (
                <select value={edits[v.field_id] ?? ""} className={inputClass} style={inputStyle}
                        onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })}>
                  <option value="">—</option>
                  {v.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : v.kind === "bool" ? (
                <select value={edits[v.field_id] ?? ""} className={inputClass} style={inputStyle}
                        onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })}>
                  <option value="">—</option><option value="true">Yes</option><option value="false">No</option>
                </select>
              ) : (
                <input value={edits[v.field_id] ?? ""} className={inputClass} style={inputStyle}
                       placeholder={v.heard ? "" : "Not mentioned"}
                       onChange={(e) => setEdits({ ...edits, [v.field_id]: e.target.value })} />
              )}

              <button onClick={() => play(v)} disabled={!v.heard}
                      title={v.heard ? `Play the moment "${v.label}" was heard` : "Nothing was heard for this field"}
                      aria-label={`Play the audio for ${v.label}`}
                      className="w-8 h-8 rounded-full grid place-items-center transition-all disabled:opacity-20"
                      style={{ background: playing === v.field_id ? "var(--series-1)" : "transparent",
                               color: playing === v.field_id ? "#04201c" : "var(--ink-muted)" }}>
                {playing === v.field_id
                  ? <span className="w-2 h-2 rounded-[2px]" style={{ background: "#04201c" }} />
                  : <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>}
              </button>
            </div>
          );
        })}

        {record.unmatched && (
          <div className="mt-7">
            <div className="text-[10px] uppercase mb-1.5" style={{ color: "var(--ink-muted)", letterSpacing: ".06em" }}>
              Said, but no field asked for it
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "var(--ink-2)" }}>{record.unmatched}</p>
          </div>
        )}

        <div className="flex items-center gap-3 mt-9 flex-wrap">
          <Button variant="primary" onClick={() => onSave("saved")} disabled={missing.length > 0}>Save record</Button>
          <Button onClick={() => onSave("draft")}>Keep as draft</Button>
          <Button variant="ghost" onClick={onDiscard}>Discard</Button>
          {missing.length > 0 && (
            <span className="text-xs" style={{ color: "var(--sev-medium)" }}>
              Still needed: {missing.map((m) => m.label).join(", ")}
            </span>
          )}
        </div>
      </Section>
    </div>
  );
}
