import { useCallback, useEffect, useState } from "react";
import { api, type Form, type RecordSummary } from "../api";
import { Button, Section as Card, Empty, ErrorNote, QualityBadge, Spinner } from "../components/ui";

export default function Records() {
  const [rows, setRows] = useState<RecordSummary[] | null>(null);
  const [forms, setForms] = useState<Form[]>([]);
  const [formId, setFormId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    try {
      setRows(await api.records(formId ?? undefined));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [formId]);

  useEffect(() => {
    api.forms().then(setForms).catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const send = async () => {
    setError(""); setNote("");
    try {
      const r = await api.send(formId ?? undefined);
      setNote(`Sent ${r.sent} record${r.sent === 1 ? "" : "s"} to the webhook.`);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (id: number) => {
    if (!confirm("Delete this record and its audio?")) return;
    try {
      await api.deleteRecord(id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (rows === null) return <Spinner label="Loading records…" />;

  // Columns come from whatever fields these records actually carry.
  const cols: { key: string; label: string }[] = [];
  for (const r of rows)
    for (const v of r.values)
      if (!cols.some((c) => c.key === v.key)) cols.push({ key: v.key, label: v.label });

  return (
    <div className="space-y-5">
      <header className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Records</h1>
          <p className="text-sm mt-0.5" style={{ color: "var(--ink-muted)" }}>
            Everything saved. Export it, or push it wherever it needs to go.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={formId ?? ""}
            onChange={(e) => setFormId(e.target.value ? Number(e.target.value) : null)}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ background: "var(--surface-2)", borderColor: "var(--border)", color: "var(--ink)" }}
          >
            <option value="">All forms</option>
            {forms.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
          <a href={`/api/records/export.csv${formId ? `?form_id=${formId}` : ""}`} download>
            <Button size="sm">Export CSV</Button>
          </a>
          <a href={`/api/records/export.json${formId ? `?form_id=${formId}` : ""}`} download>
            <Button size="sm">Export JSON</Button>
          </a>
          <Button size="sm" variant="primary" onClick={send} title="POST the unsent records in this list to the configured endpoint">
            Send to webhook
          </Button>
        </div>
      </header>

      {error && <ErrorNote onDismiss={() => setError("")}>{error}</ErrorNote>}
      {note && (
        <div className="rounded-lg border px-3.5 py-2.5 text-sm"
             style={{ borderColor: "var(--good)", background: "var(--surface-2)" }}>{note}</div>
      )}

      {rows.length === 0 ? (
        <Card>
          <Empty title="Nothing saved yet" body="Record a note and save it, and it will show up here." />
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left" style={{ color: "var(--ink-muted)" }}>
                  <th className="font-medium text-xs px-5 py-2.5">When</th>
                  <th className="font-medium text-xs px-3 py-2.5">Form</th>
                  {cols.map((c) => (
                    <th key={c.key} className="font-medium text-xs px-3 py-2.5 whitespace-nowrap">{c.label}</th>
                  ))}
                  <th className="font-medium text-xs px-3 py-2.5">Spoken</th>
                  <th className="font-medium text-xs px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t align-top" style={{ borderColor: "var(--border)" }}>
                    <td className="px-5 py-3 whitespace-nowrap text-xs" style={{ color: "var(--ink-2)" }}>
                      {r.created_at.replace("T", " ").slice(0, 16)}
                      <div className="mt-1"><QualityBadge quality={r.quality} small /></div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs">{r.form_name}</td>
                    {cols.map((c) => {
                      const v = r.values.find((x) => x.key === c.key);
                      return (
                        <td key={c.key} className="px-3 py-3">
                          {v?.value || <span style={{ color: "var(--ink-muted)" }}>—</span>}
                          {v?.corrected ? (
                            <span className="block text-[10px] mt-0.5" style={{ color: "var(--sev-medium)" }}>
                              corrected
                            </span>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="px-3 py-3 text-xs" style={{ color: "var(--ink-muted)" }}>
                      {r.language || "—"} · {r.seconds}s
                    </td>
                    <td className="px-3 py-3 text-right">
                      <Button size="sm" variant="ghost" onClick={() => remove(r.id)}>Delete</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
