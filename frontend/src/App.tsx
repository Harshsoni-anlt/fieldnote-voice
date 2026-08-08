import { useEffect, useState } from "react";
import { api, type Health } from "./api";
import Dashboard from "./pages/Dashboard";
import Record from "./pages/Record";
import Forms from "./pages/Forms";
import Records from "./pages/Records";
import Landing from "./pages/Landing";
import { ErrorNote } from "./components/ui";

type Page = "landing" | "record" | "dashboard" | "forms" | "records";

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: "record", label: "Record", icon: "M12 5a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 12 5m5 6.5a5 5 0 0 1-4 4.9V19h-2v-2.6a5 5 0 0 1-4-4.9z" },
  { id: "records", label: "Records", icon: "M4 4h16v3H4zm0 5h16v3H4zm0 5h10v3H4z" },
  { id: "forms", label: "Forms", icon: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" },
  { id: "dashboard", label: "Dashboard", icon: "M3 13h4v8H3zM10 3h4v18h-4zM17 9h4v12h-4z" },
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
    <div className="flex h-full">
      <nav className="w-56 shrink-0 border-r flex flex-col"
           style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
        <div className="px-5 py-5">
          <button onClick={() => setPage("landing")}
                  className="flex items-center gap-2 text-left hover:opacity-75 transition-opacity">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--series-1)" aria-hidden>
              <path d="M12 5a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 12 5m5 6.5a5 5 0 0 1-4 4.9V19h-2v-2.6a5 5 0 0 1-4-4.9z" />
            </svg>
            <span className="font-semibold text-sm tracking-tight">FieldNote</span>
          </button>
          <p className="text-[11px] mt-1.5 leading-snug" style={{ color: "var(--ink-muted)" }}>
            Speak the note. Get the record.
          </p>
        </div>

        <ul className="px-2.5 flex-1 space-y-0.5">
          {NAV.map((n) => (
            <li key={n.id}>
              <button onClick={() => setPage(n.id)}
                      aria-current={page === n.id ? "page" : undefined}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors"
                      style={{
                        background: page === n.id ? "var(--surface-2)" : "transparent",
                        color: page === n.id ? "var(--ink)" : "var(--ink-2)",
                        fontWeight: page === n.id ? 600 : 400,
                      }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d={n.icon} />
                </svg>
                {n.label}
              </button>
            </li>
          ))}
        </ul>

        <div className="px-4 py-4 border-t space-y-3" style={{ borderColor: "var(--border)" }}>
          {health && (
            <div className="text-[11px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full"
                      style={{ background: health.status === "ok" ? "var(--good)" : "var(--sev-medium)" }} />
                {health.provider} · {health.model}
              </div>
            </div>
          )}
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                  className="text-[11px] hover:opacity-70 transition-opacity"
                  style={{ color: "var(--ink-muted)" }}>
            Switch to {theme === "dark" ? "light" : "dark"} theme
          </button>
        </div>
      </nav>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[1200px] mx-auto px-8 py-7">
          {health?.status === "needs_key" && (
            <div className="mb-5"><ErrorNote>{health.detail}</ErrorNote></div>
          )}
          <div key={`${page}-${tick}`} className="fade-up">
            {page === "record" && <Record onSaved={() => { setTick((t) => t + 1); setPage("records"); }} />}
            {page === "records" && <Records />}
            {page === "forms" && <Forms />}
            {page === "dashboard" && <Dashboard goto={setPage} />}
          </div>
        </div>
      </main>
    </div>
  );
}
