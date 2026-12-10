import { useCallback, useEffect, useState } from "react";
import { api, KIND_LABEL, type Form, type FormField, type Kind } from "../api";
import {
  Button,
  Section as Card,
  Empty,
  ErrorNote,
  Field,
  inputClass,
  inputStyle,
  Spinner,
} from "../components/ui";

type Draft = {
  id?: number;
  name: string;
  description: string;
  vocabulary: string;
  fields: Partial<FormField>[];
};

const blank = (): Draft => ({
  name: "",
  description: "",
  vocabulary: "",
  fields: [{ key: "", label: "", kind: "text", required: 0 }],
});

/** Machine key from a label, so nobody has to think about export column names. */
const keyFrom = (label: string) =>
  label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "field";

export default function Forms() {
  const [forms, setForms] = useState<Form[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const list = await api.forms();
      setForms(await Promise.all(list.map((f) => api.form(f.id))));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return setError("Give the form a name.");
    const fields = draft.fields
      .filter((f) => (f.label ?? "").trim())
      .map((f) => ({
        key: (f.key ?? "").trim() || keyFrom(f.label ?? ""),
        label: (f.label ?? "").trim(),
        kind: (f.kind ?? "text") as Kind,
        options: f.kind === "choice" ? (f.options ?? []) : null,
        hint: f.hint || null,
        required: !!f.required,
      }));
    if (!fields.length) return setError("A form needs at least one field.");

    const keys = fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length)
      return setError("Two fields have the same key. Rename one.");

    try {
      const body = { name: draft.name, description: draft.description, vocabulary: draft.vocabulary, fields };
      if (draft.id) await api.updateForm(draft.id, body as never);
      else await api.createForm(body as never);
      setDraft(null);
      setError("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (f: Form) => {
    if (!confirm(`Delete "${f.name}"? Records already saved against it go too.`)) return;
    try {
      await api.deleteForm(f.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const edit = (f: Form) =>
    setDraft({
      id: f.id,
      name: f.name,
      description: f.description ?? "",
      vocabulary: f.vocabulary ?? "",
      fields: f.fields.map((x) => ({ ...x })),
    });

  const setField = (i: number, patch: Partial<FormField>) => {
    if (!draft) return;
    const fields = draft.fields.map((f, n) => (n === i ? { ...f, ...patch } : f));
    setDraft({ ...draft, fields });
  };

  if (forms === null) return <Spinner label="Loading forms…" />;

  return (
    <div className="space-y-5">
      <header className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Forms</h1>
          <p className="text-sm mt-0.5 max-w-2xl" style={{ color: "var(--ink-muted)" }}>
            The fields you want captured. This is the part you build — inspection today,
            delivery exception tomorrow. No retraining, no labelled data.
          </p>
        </div>
        <Button variant="primary" onClick={() => setDraft(blank())}>
          New form
        </Button>
      </header>

      {error && <ErrorNote onDismiss={() => setError("")}>{error}</ErrorNote>}

      {draft && (
        <Card title={draft.id ? "Edit form" : "New form"}>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Name">
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputClass}
                style={inputStyle}
                placeholder="Damage report"
              />
            </Field>
            <Field label="Description" hint="Only for you — it is not sent to the model">
              <input
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className={inputClass}
                style={inputStyle}
                placeholder="Something is broken and somebody needs to know"
              />
            </Field>
            <div className="md:col-span-2">
              <Field
                label="Site vocabulary"
                hint="Words your site actually uses, such as locations, equipment and code prefixes. This is not decoration: in one test on a synthetic voice, 'pallet' spoken inside a Hindi sentence came back as 'toilet' until the site's words were passed with the audio."
              >
                <textarea
                  value={draft.vocabulary}
                  onChange={(e) => setDraft({ ...draft, vocabulary: e.target.value })}
                  rows={2}
                  className={inputClass}
                  style={inputStyle}
                  placeholder="pallet, carton, rack, bay, aisle, forklift, WH-, SKU"
                />
              </Field>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium">Fields</span>
              <Button
                size="sm"
                onClick={() =>
                  setDraft({ ...draft, fields: [...draft.fields, { key: "", label: "", kind: "text", required: 0 }] })
                }
              >
                Add field
              </Button>
            </div>

            <div className="space-y-2">
              {draft.fields.map((f, i) => (
                <div
                  key={i}
                  className="grid sm:grid-cols-[1fr_150px_auto_auto] gap-2 items-start rounded-lg px-3 py-2.5"
                  style={{ background: "var(--surface-2)" }}
                >
                  <div className="space-y-2">
                    <input
                      value={f.label ?? ""}
                      onChange={(e) => setField(i, { label: e.target.value, key: keyFrom(e.target.value) })}
                      className={inputClass}
                      style={inputStyle}
                      placeholder="What is wrong"
                    />
                    <input
                      value={f.hint ?? ""}
                      onChange={(e) => setField(i, { hint: e.target.value })}
                      style={inputStyle}
                      placeholder="Optional hint for the model, e.g. often spoken letter by letter"
                    />
                    {f.kind === "choice" && (
                      <input
                        value={(f.options ?? []).join(", ")}
                        onChange={(e) =>
                          setField(i, {
                            options: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                          })
                        }
                        style={inputStyle}
                        placeholder="low, medium, high, critical"
                      />
                    )}
                  </div>

                  <select
                    value={f.kind ?? "text"}
                    onChange={(e) => setField(i, { kind: e.target.value as Kind })}
                    className={inputClass}
                    style={inputStyle}
                  >
                    {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-center gap-1.5 text-xs mt-2 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={!!f.required}
                      onChange={(e) => setField(i, { required: e.target.checked ? 1 : 0 })}
                    />
                    Required
                  </label>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, n) => n !== i) })}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-2 mt-5">
            <Button variant="primary" onClick={save}>
              {draft.id ? "Save changes" : "Create form"}
            </Button>
            <Button onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
          </div>
        </Card>
      )}

      {forms.length === 0 ? (
        <Card>
          <Empty title="No forms yet" body="Create one to start capturing notes." />
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {forms.map((f) => (
            <Card
              key={f.id}
              title={f.name}
              aside={
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => edit(f)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(f)}>
                    Delete
                  </Button>
                </div>
              }
            >
              {f.description && (
                <p className="text-xs mb-3 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  {f.description}
                </p>
              )}
              <ul className="space-y-1.5">
                {f.fields.map((x) => (
                  <li key={x.id} className="flex items-center gap-2 text-xs">
                    <span
                      className="px-1.5 py-0.5 rounded shrink-0"
                      style={{ background: "var(--surface-2)", color: "var(--ink-2)" }}
                    >
                      {KIND_LABEL[x.kind]}
                    </span>
                    <span className="flex-1">{x.label}</span>
                    {!!x.required && (
                      <span className="text-[11px]" style={{ color: "var(--sev-critical)" }}>
                        required
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {f.vocabulary && (
                <p
                  className="text-[11px] mt-3 pt-3 border-t leading-relaxed"
                  style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                >
                  <span className="uppercase tracking-wider">Site vocabulary</span>
                  <br />
                  {f.vocabulary}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
