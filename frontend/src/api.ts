// Typed client for the FastAPI backend. Vite proxies /api in dev.

export type Kind = "text" | "number" | "choice" | "date" | "bool";

export type FormField = {
  id: number;
  key: string;
  label: string;
  kind: Kind;
  options: string[] | null;
  hint: string | null;
  required: number;
  position: number;
};

export type Form = {
  id: number;
  name: string;
  description: string | null;
  vocabulary: string | null;
  builtin: number;
  fields: FormField[];
  field_count?: number;
  record_count?: number;
};

export type Recording = {
  id: number;
  filename: string;
  seconds: number;
  snr_db: number;
  modulation: number;
  quality: "good" | "poor" | "unusable" | "silent";
  warning: string;
};

export type RecordValue = {
  id: number;
  field_id: number;
  key: string;
  label: string;
  kind: Kind;
  options: string[] | null;
  required: number;
  value: string;
  value_model: string;
  start_s: number;
  end_s: number;
  confidence: number;
  corrected: number;
  heard: boolean;
};

export type FieldRecord = {
  id: number;
  recording_id: number;
  form_id: number;
  form_name: string;
  transcript: string;
  unmatched: string;
  language: string;
  status: "draft" | "saved";
  tokens: number;
  seconds_taken: number;
  seconds: number;
  quality: string;
  warning: string;
  snr_db: number;
  created_at: string;
  exported_at: string | null;
  values: RecordValue[];
};

export type RecordSummary = {
  id: number;
  form_id: number;
  form_name: string;
  status: string;
  transcript: string;
  language: string;
  created_at: string;
  seconds: number;
  quality: string;
  values: { key: string; label: string; value: string; corrected: number }[];
};

export type Stats = {
  records: number;
  seconds_of_audio: number;
  tokens: number;
  compute_seconds: number;
  fields_filled: number;
  correction_rate: number;
  not_heard_rate: number;
  by_form: { name: string; records: number }[];
  by_language: { language: string; n: number }[];
  recent: RecordSummary[];
};

export type Health = {
  status: "ok" | "needs_key";
  detail: string;
  provider: string;
  model: string;
  max_seconds: number;
  webhook_configured: boolean;
  seeding: boolean;
  has_sample: boolean;
};

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: init?.body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    // FastAPI puts the human-readable reason in `detail`. These are things a
    // person can act on — "too noisy", "still needed: Location" — so show them
    // rather than a status code.
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail)) detail = body.detail.map((d: any) => d.msg).join("; ");
    } catch {
      /* non-JSON body */
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  health: () => req<Health>("/health"),
  stats: () => req<Stats>("/stats"),

  forms: () => req<Form[]>("/forms"),
  form: (id: number) => req<Form>(`/forms/${id}`),
  createForm: (f: Partial<Form>) => req<Form>("/forms", { method: "POST", body: JSON.stringify(f) }),
  updateForm: (id: number, f: Partial<Form>) =>
    req<Form>(`/forms/${id}`, { method: "PUT", body: JSON.stringify(f) }),
  deleteForm: (id: number) => req<{ deleted: number }>(`/forms/${id}`, { method: "DELETE" }),

  upload: (wav: Blob, name = "note.wav") => {
    const fd = new FormData();
    fd.append("file", wav, name);
    return req<Recording>("/recordings", { method: "POST", body: fd });
  },
  extract: (recording_id: number, form_id: number) =>
    req<FieldRecord>("/extract", { method: "POST", body: JSON.stringify({ recording_id, form_id }) }),

  peaks: (recId: number) => req<{ seconds: number; peaks: number[] }>(`/recordings/${recId}/peaks`),
  record: (id: number) => req<FieldRecord>(`/records/${id}`),
  saveRecord: (id: number, values: { field_id: number; value: string }[], status: "draft" | "saved") =>
    req<FieldRecord>(`/records/${id}`, { method: "PUT", body: JSON.stringify({ values, status }) }),
  deleteRecord: (id: number) => req<{ deleted: number }>(`/records/${id}`, { method: "DELETE" }),
  records: (formId?: number) =>
    req<RecordSummary[]>(`/records${formId ? `?form_id=${formId}&status=saved` : "?status=saved"}`),
  send: (formId?: number) =>
    req<{ sent: number }>(`/records/send${formId ? `?form_id=${formId}` : ""}`, { method: "POST" }),
};

/** Whole recording, or just the window one field was heard in. */
export const audioUrl = (recId: number, start?: number, end?: number) =>
  start !== undefined && end !== undefined
    ? `/api/recordings/${recId}/audio?start_s=${start}&end_s=${end}`
    : `/api/recordings/${recId}/audio`;

export const KIND_LABEL: Record<Kind, string> = {
  text: "Text",
  number: "Number",
  choice: "One of a list",
  date: "Date or time",
  bool: "Yes / no",
};

export const QUALITY_COLOR: Record<string, string> = {
  good: "var(--good)",
  poor: "var(--sev-medium)",
  unusable: "var(--sev-critical)",
  silent: "var(--sev-critical)",
};
