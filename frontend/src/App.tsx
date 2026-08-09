import { useEffect, useState } from "react";
import { api, type Health } from "./api";
import Dashboard from "./pages/Dashboard";
import Record from "./pages/Record";
import Forms from "./pages/Forms";
import Records from "./pages/Records";
import Landing from "./pages/Landing";
import { ErrorNote } from "./components/ui";

type Page = "landing" | "record" | "records" | "forms" | "dashboard";

/**
 * No sidebar. A left rail full of sections is dashboard furniture — it suits
 * someone monitoring many things at once. This app does one thing, for someone
 * who is standing up and probably wearing gloves, so the chrome is a single
 * slim bar and the screen belongs to the note.
 */
const NAV: { id: Page; label: string }[] = [
  { id: "record", label: "Record" },
  { id: "records", label: "Notes" },
  { id: "forms", label: "Forms" },
  { id: "dashboard", label: "Quality" },
];

function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (localStorage.getItem("theme") as "dark" | "light") ?? "dark");
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

const fromHash = (): Page => {
  const h = location.hash.replace("#", "") as Page;
  if (h === "landing") return "landing";
  return NAV.some((n) => n.id === h) ? h : "landing";
};

export default function App() {
  const [page, setPage] = useState<Page>(fromHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [theme, setTheme] = useTheme();
  const [tick, setTick] = useState(0);

  useEffect(() => { api.health().then(setHealth).catch(() => setHealth(null)); }, []);
  useEffect(() => { if (fromHash() !== page) location.hash = page; }, [page]);
  useEffect(() => {
    const on = () => setPage(fromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  if (page === "landing") {
    return (
      <div className="h-full overflow-y-auto">
        <Landing onLaunch={() => setPage("record")} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto" style={{ background: "var(--plane)" }}>
      <header
        className="sticky top-0 z-20 border-b backdrop-blur-md"
        style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--plane) 86%, transparent)" }}
      >
        <div className="max-w-3xl mx-auto px-5 h-14 flex items-center gap-4">
          <button
            onClick={() => setPage("landing")}
            className="flex items-center gap-2 hover:opacity-75 transition-opacity shrink-0"
            title="Back to the overview"
          >
            {/* The waveform mark — this product's signature, not a play triangle. */}
            <span className="flex items-end gap-[2px] h-4" aria-hidden>
              {[0.5, 1, 0.65, 0.9, 0.4].map((h, i) => (
                <span key={i} className="w-[3px] rounded-full"
                      style={{ height: `${h * 100}%`, background: "var(--series-1)" }} />
              ))}
            </span>
            <span className="font-semibold text-sm tracking-tight">FieldNote</span>
          </button>

          <nav className="flex items-center gap-1 ml-auto">
            {NAV.map((n) => (
              <button
                key={n.id}
                onClick={() => setPage(n.id)}
                aria-current={page === n.id ? "page" : undefined}
                className="text-xs px-3 py-1.5 rounded-lg transition-colors"
                style={{
                  background: page === n.id ? "var(--surface-2)" : "transparent",
                  color: page === n.id ? "var(--ink)" : "var(--ink-muted)",
                  fontWeight: page === n.id ? 600 : 400,
                }}
              >
                {n.label}
              </button>
            ))}
            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              aria-label="Toggle theme"
              className="ml-1 w-7 h-7 rounded-lg grid place-items-center transition-colors"
              style={{ color: "var(--ink-muted)" }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
              </svg>
            </button>
          </nav>
        </div>
      </header>

      {/* One column, centred, generous. The note is the content; nothing competes. */}
      <main className="max-w-3xl mx-auto px-5 py-8">
        {health?.status === "needs_key" && (
          <div className="mb-6"><ErrorNote>{health.detail}</ErrorNote></div>
        )}
        <div key={`${page}-${tick}`} className="fade-up">
          {page === "record" && <Record onSaved={() => { setTick((t) => t + 1); setPage("records"); }} />}
          {page === "records" && <Records />}
          {page === "forms" && <Forms />}
          {page === "dashboard" && <Dashboard goto={setPage} />}
        </div>
      </main>
    </div>
  );
}
