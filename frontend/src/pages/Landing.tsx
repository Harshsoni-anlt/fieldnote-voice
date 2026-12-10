import { useEffect, useRef, useState } from "react";

/**
 * Not a hero-and-card-grid page.
 *
 * The previous project's landing was a split hero with a floating panel, a 3x2
 * grid of capability cards, a row of stat boxes and a bordered call to action.
 * That shape is everywhere and it says nothing about what this particular thing
 * does.
 *
 * This page is built out of the product's own idea instead: a note being spoken,
 * and the record it turns into. The artifact sits centre stage and plays; the
 * claims are set as plain type on hairlines, because a sentence someone reads is
 * worth more here than a box with an icon in it.
 */

const NOTE = {
  lang: "Hinglish",
  words:
    "Aisle number chhe mein ek pallet damaged hai. Teen cartons crush ho gaye hain. " +
    "Severity high rakho, Monday shift se pehle replace karna padega. Reference WH2345.",
  fields: [
    { label: "Location", value: "Aisle 6", at: 0.06 },
    { label: "What is wrong", value: "pallet damaged, cartons crushed", at: 0.14 },
    { label: "Items affected", value: "3", at: 0.24 },
    { label: "Severity", value: "high", at: 0.42 },
    { label: "Needed by", value: "before the Monday shift", at: 0.62 },
    { label: "Reference", value: "WH2345", at: 0.86 },
  ],
};

/** A calm, deterministic waveform. Random noise looks like static, not speech. */
const WAVE = Array.from({ length: 150 }, (_, i) => {
  const syllable = Math.abs(Math.sin(i * 0.55)) * 0.7 + Math.abs(Math.sin(i * 0.13)) * 0.3;
  const breath = i % 23 < 3 ? 0.12 : 1;
  return Math.max(0.06, syllable * breath);
});

const CLAIMS: [string, string][] = [
  ["You define the fields",
   "A name, a type, and whether it's required. Damage report today, delivery exception tomorrow. No retraining, no labelled data, nobody to ask."],
  ["Every value cites its audio",
   "Click a value and hear the stretch of audio the model says it came from. That's how somebody checks a number without listening to the whole note."],
  ["It speaks how your people speak",
   "English, Hindi, or both in one sentence. Tell it the words your site uses and 'pallet' stops coming back as 'toilet'."],
  ["It checks the noise first",
   "A local check runs before any API call and refuses audio it classes as unusable. It is coarse: on 20 draws at one noise level, it refused some and passed others with a warning."],
  ["The correction rate is measured",
   "Every edit is kept against what the machine first said, so how often a human had to fix it is a number rather than a claim."],
  ["It runs on a laptop, on a free key",
   "No GPU and no ffmpeg. The browser prepares the audio; the server needs seven Python packages and a free-tier Gemini key."],
];

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setOn(true), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, on] as const;
}

export default function Landing({ onLaunch }: { onLaunch: () => void }) {
  const [t, setT] = useState(0);

  // One slow pass through the note, then hold, then start again.
  useEffect(() => {
    let frame = 0;
    const id = setInterval(() => {
      frame = (frame + 1) % 260;
      setT(Math.min(1, frame / 190));
    }, 40);
    return () => clearInterval(id);
  }, []);

  const shown = NOTE.fields.filter((f) => t > f.at);
  const spokenChars = Math.floor(NOTE.words.length * Math.min(1, t * 1.12));

  return (
    <div style={{ background: "var(--plane)", color: "var(--ink)" }}>
      <style>{`
        @keyframes rise { from { opacity:0; transform: translateY(6px) } to { opacity:1; transform:none } }
        .rise { animation: rise .45s cubic-bezier(.2,.7,.3,1) both }
      `}</style>

      {/* ── Nothing but the sentence and the thing itself ─────────────── */}
      <header className="px-6 pt-8 pb-6">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <span className="flex items-center gap-2">
            <span className="flex items-end gap-[2px] h-4" aria-hidden>
              {[0.5, 1, 0.65, 0.9, 0.4].map((h, i) => (
                <span key={i} className="w-[3px] rounded-full"
                      style={{ height: `${h * 100}%`, background: "var(--series-1)" }} />
              ))}
            </span>
            <span className="font-semibold text-sm">FieldNote</span>
          </span>
          <a href="https://github.com/Harshsoni-anlt/fieldnote-voice" target="_blank" rel="noreferrer"
             className="text-xs hover:opacity-70" style={{ color: "var(--ink-muted)" }}>
            Source
          </a>
        </div>
      </header>

      <section className="px-6 pt-10 pb-24">
        <div className="max-w-3xl mx-auto text-center">
          <h1 className="text-[2.6rem] sm:text-[4rem] font-semibold leading-[1.02] tracking-[-0.035em]">
            The person who knows
            <br />
            <span style={{ color: "var(--ink-muted)" }}>can’t type.</span>
          </h1>
          <p className="mt-7 text-base sm:text-lg leading-relaxed max-w-xl mx-auto"
             style={{ color: "var(--ink-2)" }}>
            Gloves on, hands dirty, halfway up a ladder. So it gets typed later from memory,
            badly — or it stays a voice note nobody can search. Speak it instead.
          </p>
        </div>

        {/* The artifact, centre stage — the page's one visual idea. */}
        <div className="max-w-3xl mx-auto mt-16">
          <div className="flex items-center gap-3 mb-5">
            <span className="flex items-end gap-[3px] h-4" aria-hidden>
              {[0, 1, 2, 3, 4].map((n) => (
                <span key={n} className="w-[3px] rounded-full wave-bar"
                      style={{ height: "100%", background: "var(--sev-critical)",
                               animationDelay: `${n * 0.11}s` }} />
              ))}
            </span>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              spoken in {NOTE.lang}
            </span>
          </div>

          {/* The wave fills in as the note is spoken. */}
          <svg viewBox="0 0 150 40" preserveAspectRatio="none" className="w-full h-16" aria-hidden>
            {WAVE.map((p, i) => {
              const past = i / WAVE.length <= t;
              return (
                <rect key={i} x={i + 0.2} y={20 - (p * 18) / 2} width={0.6} height={p * 18} rx={0.3}
                      fill={past ? "var(--series-1)" : "var(--border-strong)"}
                      style={{ transition: "fill .25s" }} />
              );
            })}
          </svg>

          <p className="mt-6 text-[15px] leading-relaxed min-h-[4.5rem]" style={{ color: "var(--ink-2)" }}>
            {NOTE.words.slice(0, spokenChars)}
            <span style={{ opacity: 0.25 }}>{NOTE.words.slice(spokenChars)}</span>
          </p>

          {/* Fields peel off as they are heard. */}
          <div className="mt-8 border-t" style={{ borderColor: "var(--border)" }}>
            {NOTE.fields.map((f) => {
              const on = shown.includes(f);
              return (
                <div key={f.label}
                     className="grid grid-cols-[140px_1fr_auto] gap-4 items-baseline py-3 border-b transition-all duration-500"
                     style={{ borderColor: "var(--border)",
                              opacity: on ? 1 : 0.16,
                              transform: on ? "none" : "translateX(-6px)" }}>
                  <span className="text-xs" style={{ color: "var(--ink-muted)" }}>{f.label}</span>
                  <span className="text-[15px]">{f.value}</span>
                  <span className="text-[11px] tnum" style={{ color: "var(--series-1)" }}>
                    {on ? "heard" : ""}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-10 flex items-center justify-center gap-5">
            <button onClick={onLaunch}
                    className="text-sm font-semibold px-6 py-3 rounded-full transition-transform hover:-translate-y-0.5"
                    style={{ background: "var(--series-1)", color: "#04201c" }}>
              Open the app
            </button>
            <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
              a note is already read and waiting
            </span>
          </div>
        </div>
      </section>

      {/* ── Claims as type on hairlines, not cards in a grid ──────────── */}
      <Claims />

      {/* ── What the noise sweep measured, and what it does not show ──── */}
      <Noise />

      <footer className="px-6 py-16 text-center">
        <button onClick={onLaunch}
                className="text-sm font-semibold px-6 py-3 rounded-full transition-transform hover:-translate-y-0.5"
                style={{ background: "var(--series-1)", color: "#04201c" }}>
          Open the app
        </button>
        <p className="mt-8 text-[11px]" style={{ color: "var(--ink-muted)" }}>
          Apache 2.0 · the audio and the form it fills go to the Gemini API
        </p>
      </footer>
    </div>
  );
}

function Claims() {
  const [ref, on] = useReveal<HTMLDivElement>();
  return (
    <section className="px-6 py-20" style={{ background: "var(--surface)" }}>
      <div ref={ref} className="max-w-3xl mx-auto">
        {CLAIMS.map(([title, body], i) => (
          <div key={title}
               className="grid sm:grid-cols-[1fr_1.4fr] gap-3 sm:gap-10 py-7 border-b"
               style={{ borderColor: "var(--border)",
                        opacity: on ? 1 : 0,
                        transform: on ? "none" : "translateY(10px)",
                        transition: `opacity .5s ease ${i * 70}ms, transform .5s ease ${i * 70}ms` }}>
            <h3 className="text-[17px] font-medium tracking-tight">{title}</h3>
            <p className="text-sm leading-relaxed" style={{ color: "var(--ink-2)" }}>{body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Noise() {
  const [ref, on] = useReveal<HTMLDivElement>();
  return (
    <section className="px-6 py-24">
      <div ref={ref} className="max-w-3xl mx-auto"
           style={{ opacity: on ? 1 : 0, transform: on ? "none" : "translateY(10px)",
                    transition: "opacity .6s ease, transform .6s ease" }}>
        <h2 className="text-2xl sm:text-[2rem] font-semibold tracking-tight leading-tight">
          How noisy can it get<br />before it stops working?
        </h2>
        <p className="mt-4 text-sm leading-relaxed max-w-xl" style={{ color: "var(--ink-2)" }}>
          Measured once, on one synthetic clip. A known note was degraded with pink noise,
          a synthetic reverberant room, phone-band limiting and clipping, then read again.
        </p>

        <div className="mt-10 grid sm:grid-cols-2 gap-x-12 gap-y-8">
          <div>
            <div className="text-[2.5rem] font-semibold leading-none tracking-tight"
                 style={{ color: "var(--series-1)" }}>1 clip</div>
            <p className="text-sm mt-3 leading-relaxed" style={{ color: "var(--ink-2)" }}>
              One run per condition, so no noise limit is claimed. In the heaviest noise that
              still returned words the model raised no error, and “Aisle four, bay seven” came
              back as <span className="whitespace-nowrap">“the hall”.</span>
            </p>
          </div>
          <div>
            <div className="text-[2.5rem] font-semibold leading-none tracking-tight"
                 style={{ color: "var(--series-1)" }}>20 draws</div>
            <p className="text-sm mt-3 leading-relaxed" style={{ color: "var(--ink-2)" }}>
              The local check, run on 20 draws of the same noise. With noise <em>louder</em> than
              the speech it refused <span className="whitespace-nowrap">12 of 20</span>. Louder
              still, it let <span className="whitespace-nowrap">6 of 20</span> through. It is
              coarse.
            </p>
          </div>
        </div>

        <p className="mt-10 text-sm leading-relaxed max-w-2xl pt-8 border-t"
           style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}>
          It runs that check before sending anything, and refuses a recording that fails it.
          Every score and the <span className="whitespace-nowrap">20-draw</span> spread are in the README.
        </p>
      </div>
    </section>
  );
}
