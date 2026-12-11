import { useCallback, useEffect, useState } from "react";
import { api, type Stats } from "../api";
import { Button, Section as Card, Empty, ErrorNote, QualityBadge, Spinner } from "../components/ui";

/** A number and its name. No box — the number's size is the hierarchy. */
function Stat({ label, value, hint, accent }:
  { label: string; value: React.ReactNode; hint?: string; accent?: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--ink-muted)", letterSpacing: ".06em" }}>
        {label}
      </div>
      <div className="text-[28px] font-semibold mt-1.5 leading-none tracking-tight"
           style={{ color: accent ?? "var(--ink)" }}>{value}</div>
      {hint && <div className="text-xs mt-2 leading-relaxed" style={{ color: "var(--ink-muted)" }}>{hint}</div>}
    </div>
  );
}

export default function Dashboard({ goto }: { goto: (p: "record") => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([api.stats(), api.health()]);
      setStats(s);
      setSeeding(h.seeding);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  // On a fresh install the backend fills one form in the background.
  useEffect(() => {
    if (!seeding) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [seeding, load]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!stats) return <Spinner label="Loading…" />;

  if (!stats.records) {
    return (
      <Card>
        {seeding ? (
          <div className="py-12 text-center">
            <div className="flex justify-center"><Spinner label="Reading a sample note…" /></div>
            <p className="text-xs mt-3 max-w-md mx-auto leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              Checking how clearly speech stands out from the noise, then transcribing and filling a form in one pass.
              A real extraction, not a fixture.
            </p>
          </div>
        ) : (
          <Empty
            title="No records yet"
            body="Record a note and save it. The dashboard measures how often a human had to correct the machine — that is the number worth watching."
            action={<Button variant="primary" onClick={() => goto("record")}>Record a note</Button>}
          />
        )}
      </Card>
    );
  }

  const mins = Math.round(stats.seconds_of_audio / 60);
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm mt-0.5" style={{ color: "var(--ink-muted)" }}>
          {stats.records} record{stats.records === 1 ? "" : "s"} ·{" "}
          {mins >= 1 ? `${mins} min` : `${stats.seconds_of_audio}s`} of audio ·{" "}
          {stats.fields_filled} fields filled
        </p>
      </header>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Correction rate"
          value={`${stats.correction_rate}%`}
          hint="How often a human changed what it heard"
          accent={stats.correction_rate <= 10 ? "var(--good)" : "var(--sev-medium)"}
        />
        <Stat label="Not heard" value={`${stats.not_heard_rate}%`}
              hint="Fields the model left empty because it wasn't sure it heard them" />
        <Stat label="Records" value={stats.records} hint="Saved and exportable" />
        <Stat label="Tokens" value={stats.tokens.toLocaleString()}
              hint={`${stats.compute_seconds}s of processing`} />
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Card title="By form">
          {stats.by_form.filter((f) => f.records).length === 0 ? (
            <Empty title="Nothing saved yet" />
          ) : (
            <ul className="space-y-2">
              {stats.by_form.filter((f) => f.records).map((f) => {
                const max = Math.max(...stats.by_form.map((x) => x.records), 1);
                return (
                  <li key={f.name}>
                    <div className="flex justify-between text-xs mb-1">
                      <span>{f.name}</span>
                      <span className="tnum" style={{ color: "var(--ink-muted)" }}>{f.records}</span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-2)" }}>
                      <div className="h-full rounded-full"
                           style={{ width: `${(f.records / max) * 100}%`, background: "var(--series-1)" }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Languages spoken" aside="what people actually spoke">
          {stats.by_language.length === 0 ? <Empty title="No records yet" /> : (
            <ul className="space-y-2">
              {stats.by_language.map((l) => {
                const max = Math.max(...stats.by_language.map((x) => x.n), 1);
                return (
                  <li key={l.language}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="capitalize">{l.language}</span>
                      <span className="tnum" style={{ color: "var(--ink-muted)" }}>{l.n}</span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-2)" }}>
                      <div className="h-full rounded-full"
                           style={{ width: `${(l.n / max) * 100}%`, background: "var(--series-3)" }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Latest records">
        <ul>
          {stats.recent.map((r) => (
            <li key={r.id} className="border-t first:border-t-0 px-5 py-3" style={{ borderColor: "var(--border)" }}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium">{r.form_name}</span>
                <QualityBadge quality={r.quality} small />
                <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {r.language} · {r.seconds}s
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5">
                {r.values.filter((v) => v.value).slice(0, 5).map((v) => (
                  <span key={v.key} className="text-xs">
                    <span style={{ color: "var(--ink-muted)" }}>{v.label}: </span>{v.value}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
