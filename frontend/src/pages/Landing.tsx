import { useEffect, useRef, useState } from "react";

/** The first screen. Answers "what is this and why should I care" before asking
 *  for a click. Depth is CSS perspective and layered shadow — no 3D library for
 *  a page that renders once. */

const SPOKEN = [
  {
    lang: "English",
    text: "Aisle four, bay seven. Damaged pallet, three cartons crushed on the bottom layer. Medium severity, needs replacing before the Monday shift. Reference WH4921.",
    fields: [
      ["Location", "aisle four, bay seven", "1.1s"],
      ["What is wrong", "damaged pallet", "2.7s"],
      ["Items affected", "3", "4.4s"],
      ["Severity", "medium", "11.7s"],
      ["Needed by", "before the Monday shift", "14.3s"],
      ["Reference", "WH4921", "17.5s"],
    ],
  },
  {
    lang: "Hinglish",
    text: "Aisle number chhe mein ek pallet damaged hai. Teen cartons crush ho gaye hain. Severity high rakho, Monday shift se pehle replace karna padega. Reference WH2345.",
    fields: [
      ["Location", "Aisle 6", "0.0s"],
      ["What is wrong", "pallet damaged, cartons crushed", "1.2s"],
      ["Items affected", "3", "3.0s"],
      ["Severity", "high", "5.2s"],
      ["Needed by", "Monday shift", "8.0s"],
      ["Reference", "WH2345", "11.2s"],
    ],
  },
];

const CAPABILITIES = [
  {
    t: "You define the fields",
    b: "A field is a name, a type and whether it's required. Inspection today, delivery exception tomorrow. No retraining, no labelled data, no developer.",
    d: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  },
  {
    t: "Every value cites its audio",
    b: "Click a value, hear the two seconds it came from. A supervisor checks the number without listening to the whole note.",
    d: "M8 5v14l11-7z",
  },
  {
    t: "Speaks how your people speak",
    b: "English, Hindi, or both in one sentence. Site vocabulary tells it what your world is called, so 'pallet' doesn't come back as 'toilet'.",
    d: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 2c1.4 0 3 2.6 3 6H9c0-3.4 1.6-6 3-6M6.3 8H9a17 17 0 0 0 .2 4H5.3a8 8 0 0 1 1-4m-1 6h3.9c.1 1.5.4 2.9.8 4H6.3a8 8 0 0 1-1-4",
  },
  {
    t: "It refuses rather than guesses",
    b: "Too noisy to trust and it says so before spending anything. A field nobody mentioned stays empty instead of being filled with something plausible.",
    d: "M12 2 1 21h22zm0 4.5L18.5 19h-13zM11 10h2v5h-2zm0 6h2v2h-2z",
  },
  {
    t: "Correction rate, measured",
    b: "Every edit is recorded against what the machine originally said. The dashboard shows how often a human had to fix it — a real number, not a claim.",
    d: "M3 13h4v8H3zM10 3h4v18h-4zM17 9h4v12h-4z",
  },
  {
    t: "Runs on a laptop, free",
    b: "No GPU, no monthly bill, no ffmpeg. The browser decodes the audio; the server needs four Python packages.",
    d: "M4 6h16v10H4zm-2 12h20v2H2zM6 8v6h12V8z",
  },
];

function Reveal({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setShown(true), { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      style={{
        opacity: shown ? 1 : 0,
        transform: shown ? "none" : "translateY(16px)",
        transition: `opacity .55s ease ${delay}ms, transform .55s cubic-bezier(.2,.7,.3,1) ${delay}ms`,
      }}
    >
      {children}
    </div>
  );
}

export default function Landing({ onLaunch }: { onLaunch: () => void }) {
  const [i, setI] = useState(0);
  const [step, setStep] = useState(0);

  // Cycle through the examples, revealing fields one at a time — that is the
  // product in one animation: speech on the left, filled form on the right.
  useEffect(() => {
    const t = setInterval(() => {
      setStep((s) => {
        if (s < SPOKEN[i].fields.length) return s + 1;
        setI((n) => (n + 1) % SPOKEN.length);
        return 0;
      });
    }, 900);
    return () => clearInterval(t);
  }, [i]);

  const ex = SPOKEN[i];

  return (
    <div className="min-h-full" style={{ background: "var(--plane)", color: "var(--ink)" }}>
      <style>{`
        @keyframes drift { 0%,100%{transform:translate3d(0,0,0)} 50%{transform:translate3d(0,-16px,0)} }
        .mesh::before,.mesh::after{content:"";position:absolute;border-radius:50%;filter:blur(90px);
          opacity:.28;pointer-events:none;animation:drift 15s ease-in-out infinite}
        .mesh::before{width:520px;height:520px;left:-140px;top:-180px;background:var(--series-1)}
        .mesh::after{width:420px;height:420px;right:-120px;top:60px;background:var(--series-3);animation-delay:-7s}
        @keyframes bars{0%,100%{height:20%}50%{height:90%}}
      `}</style>

      <header className="relative overflow-hidden mesh">
        <nav className="relative max-w-6xl mx-auto px-6 sm:px-8 py-5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--series-1)" aria-hidden>
              <path d="M12 5a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 12 5m5 6.5a5 5 0 0 1-4 4.9V19h-2v-2.6a5 5 0 0 1-4-4.9z" />
            </svg>
            <span className="font-semibold text-sm tracking-tight">FieldNote</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://github.com/Harshsoni-anlt/fieldnote-voice"
              target="_blank"
              rel="noreferrer"
              className="text-xs px-3 py-2 rounded-lg border hover:opacity-75 transition-opacity"
              style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
            >
              View source
            </a>
            <button
              onClick={onLaunch}
              className="text-xs font-medium px-3.5 py-2 rounded-lg text-white hover:opacity-85 transition-opacity"
              style={{ background: "var(--series-1)" }}
            >
              Open the app
            </button>
          </div>
        </nav>

        <div className="relative max-w-6xl mx-auto px-6 sm:px-8 pt-12 pb-20 grid lg:grid-cols-[1fr_1fr] gap-12 items-center">
          <div>
            <span
              className="inline-flex items-center gap-2 text-[11px] px-2.5 py-1 rounded-full border"
              style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--good)" }} />
              Runs on a laptop · free tier · no GPU
            </span>

            <h1 className="mt-5 text-[2.5rem] sm:text-[3.4rem] font-semibold leading-[1.05] tracking-[-0.03em]">
              The person who knows
              <br />
              can't type.
              <br />
              <span style={{ color: "var(--series-1)" }}>The form can't listen.</span>
            </h1>

            <p className="mt-5 text-base leading-relaxed max-w-xl" style={{ color: "var(--ink-2)" }}>
              Gloves on, hands dirty, halfway up a ladder. So the report gets typed later from
              memory, badly — or it stays a voice note in a group chat that nobody can search.
              Speak it instead, and get the record.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                onClick={onLaunch}
                className="text-sm font-medium px-5 py-2.5 rounded-lg text-white transition-transform hover:-translate-y-0.5"
                style={{ background: "var(--series-1)", boxShadow: "0 10px 30px -12px var(--series-1)" }}
              >
                Open the app →
              </button>
              <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                A note is already read and waiting
              </span>
            </div>
          </div>

          <Reveal delay={100}>
            <div style={{ perspective: "1400px" }}>
              <div style={{ transform: "rotateY(-14deg) rotateX(7deg)", transformStyle: "preserve-3d" }}>
                <div
                  className="rounded-2xl border overflow-hidden"
                  style={{
                    borderColor: "var(--border-strong)",
                    background: "var(--surface)",
                    boxShadow: "0 60px 120px -60px rgba(0,0,0,.9)",
                  }}
                >
                  <div
                    className="px-4 py-3 border-b flex items-center gap-2.5"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span className="flex items-end gap-[2px] h-4" aria-hidden>
                      {[0, 1, 2, 3, 4].map((n) => (
                        <span
                          key={n}
                          className="w-[3px] rounded-full"
                          style={{
                            background: "var(--sev-critical)",
                            animation: `bars .9s ease-in-out ${n * 0.12}s infinite`,
                          }}
                        />
                      ))}
                    </span>
                    <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      spoken in {ex.lang}
                    </span>
                  </div>

                  <p className="px-4 py-3 text-xs leading-relaxed" style={{ color: "var(--ink-2)" }}>
                    “{ex.text}”
                  </p>

                  <div className="px-4 pb-4 space-y-1.5">
                    {ex.fields.map(([label, value, at], n) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-all duration-500"
                        style={{
                          background: "var(--surface-2)",
                          opacity: n < step ? 1 : 0.18,
                          transform: n < step ? "none" : "translateX(-6px)",
                        }}
                      >
                        <span className="w-28 shrink-0" style={{ color: "var(--ink-muted)" }}>
                          {label}
                        </span>
                        <span className="flex-1 font-medium">{value}</span>
                        <span className="tnum text-[10px]" style={{ color: "var(--series-1)" }}>
                          {at}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </header>

      <section className="max-w-6xl mx-auto px-6 sm:px-8 py-16">
        <Reveal>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">What it does</h2>
          <p className="mt-3 max-w-2xl leading-relaxed" style={{ color: "var(--ink-2)" }}>
            It is not a fixed set of things it can capture. The form is the configuration, and
            you write it.
          </p>
        </Reveal>

        <div className="mt-9 grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {CAPABILITIES.map((c, n) => (
            <Reveal key={c.t} delay={n * 60}>
              <div
                className="rounded-xl border px-5 py-5 h-full"
                style={{ borderColor: "var(--border)", background: "var(--surface)" }}
              >
                <div
                  className="w-9 h-9 rounded-lg grid place-items-center mb-3.5"
                  style={{ background: "var(--surface-2)" }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="var(--series-1)" aria-hidden>
                    <path d={c.d} />
                  </svg>
                </div>
                <h3 className="text-sm font-semibold">{c.t}</h3>
                <p className="text-xs mt-1.5 leading-relaxed" style={{ color: "var(--ink-2)" }}>
                  {c.b}
                </p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 sm:px-8 pb-16">
        <Reveal>
          <div
            className="rounded-xl border px-6 py-7"
            style={{ borderColor: "var(--border)", background: "var(--surface)" }}
          >
            <h2 className="text-lg font-semibold tracking-tight">
              How noisy can it be before it stops working?
            </h2>
            <p className="mt-2 text-sm leading-relaxed max-w-3xl" style={{ color: "var(--ink-2)" }}>
              Measured rather than assumed. A known note was degraded with machinery-style noise,
              a reverberant room, phone-band limiting and clipping, then re-read.
            </p>
            <div className="mt-5 grid sm:grid-cols-3 gap-3">
              {[
                ["Down to −5 dB", "noise louder than the speech", "6 of 6 fields", "var(--good)"],
                ["−10 dB", "it stops erring and starts inventing", "1 of 6", "var(--sev-critical)"],
                ["So it checks first", "and refuses rather than guessing", "before spending", "var(--series-1)"],
              ].map(([a, b, c, col]) => (
                <div key={a} className="rounded-lg px-4 py-3" style={{ background: "var(--surface-2)" }}>
                  <div className="text-sm font-semibold" style={{ color: col }}>
                    {a}
                  </div>
                  <div className="text-[11px] mt-1" style={{ color: "var(--ink-muted)" }}>
                    {b}
                  </div>
                  <div className="text-xs mt-1.5">{c}</div>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              At −10 dB, “aisle four, bay seven” came back as “apartment 4 day care” — stated as
              confidently as a correct answer. That is why the noise check exists, and why a
              recording it cannot read is refused instead of sent.
            </p>
          </div>
        </Reveal>
      </section>

      <section className="max-w-6xl mx-auto px-6 sm:px-8 pb-24">
        <Reveal>
          <div
            className="relative overflow-hidden rounded-2xl border px-8 py-14 text-center mesh"
            style={{ borderColor: "var(--border)", background: "var(--surface)" }}
          >
            <div className="relative">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                Write your own form. Speak into it.
              </h2>
              <p className="mt-3 max-w-xl mx-auto leading-relaxed" style={{ color: "var(--ink-2)" }}>
                A note is already read and waiting. When you want to try it properly, define the
                fields you actually need and talk.
              </p>
              <button
                onClick={onLaunch}
                className="mt-7 text-sm font-medium px-6 py-3 rounded-lg text-white transition-transform hover:-translate-y-0.5"
                style={{ background: "var(--series-1)", boxShadow: "0 14px 36px -14px var(--series-1)" }}
              >
                Open the app →
              </button>
            </div>
          </div>
        </Reveal>
        <p className="mt-6 text-center text-[11px]" style={{ color: "var(--ink-muted)" }}>
          Apache 2.0 · audio stays on your machine · nothing leaves it but the note you record
        </p>
      </section>
    </div>
  );
}
