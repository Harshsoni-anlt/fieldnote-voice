import { useEffect, useRef, useState } from "react";

/**
 * The spine of the review screen.
 *
 * The whole claim of this product is that every value cites the audio the model
 * says it came from. Rendering that as small grey text ("heard at 1.2s") makes the most
 * important idea the least visible thing on screen. Here the audio *is* the
 * structure: each field is pinned to the moment it was spoken, so the citation
 * is something you see rather than something you read.
 */

export type Span = {
  id: number;
  label: string;
  start: number;
  end: number;
  heard: boolean;
};

export default function Waveform({
  peaks,
  seconds,
  spans,
  activeId,
  onPick,
  playingId,
  height = 92,
}: {
  peaks: number[];
  seconds: number;
  spans: Span[];
  activeId: number | null;
  onPick: (id: number) => void;
  playingId: number | null;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const raf = useRef<number | null>(null);

  const active = spans.find((s) => s.id === (hover ?? activeId)) ?? null;
  const playing = spans.find((s) => s.id === playingId) ?? null;

  // Sweep a playhead across the span being played. Purely visual — it follows
  // the same window the audio element was handed.
  useEffect(() => {
    if (!playing) {
      setProgress(null);
      return;
    }
    const start = performance.now();
    const dur = Math.max(0.2, playing.end - playing.start + 0.5) * 1000;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      setProgress(k);
      if (k < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [playingId]);

  if (!peaks.length) {
    return <div style={{ height }} className="rounded-xl" />;
  }

  const pct = (t: number) => `${Math.max(0, Math.min(100, (t / (seconds || 1)) * 100))}%`;
  const heard = spans.filter((s) => s.heard).sort((a, b) => a.start - b.start);
  const barW = 100 / peaks.length;

  const head =
    playing && progress !== null
      ? playing.start + (playing.end - playing.start + 0.5) * progress
      : null;

  return (
    <div>
      <div className="relative select-none" style={{ height }}>
        {/* Bars. A bar inside the active span takes the accent; the rest recede. */}
        <svg
          viewBox={`0 0 ${peaks.length} 100`}
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
          aria-hidden
        >
          {peaks.map((p, i) => {
            const t = (i / peaks.length) * seconds;
            const inActive = active && t >= active.start && t <= active.end;
            const h = Math.max(2, p * 92);
            return (
              <rect
                key={i}
                x={i + 0.15}
                y={(100 - h) / 2}
                width={0.7}
                height={h}
                rx={0.35}
                fill={inActive ? "var(--series-1)" : "var(--border-strong)"}
                style={{ transition: "fill .18s" }}
              />
            );
          })}
        </svg>

        {/* One clickable region per field, sitting over the bars. */}
        {heard.map((s) => (
            <button
              key={s.id}
              onMouseEnter={() => setHover(s.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onPick(s.id)}
              title={`${s.label} — ${s.start.toFixed(1)}s`}
              aria-label={`Play the audio for ${s.label}`}
              className="absolute top-0 bottom-0 rounded-md transition-colors"
              style={{
                left: pct(s.start),
                width: `calc(${pct(s.end)} - ${pct(s.start)} + ${barW}%)`,
                background:
                  (hover ?? activeId) === s.id ? "rgba(47,184,166,.14)" : "transparent",
                border:
                  (hover ?? activeId) === s.id
                    ? "1px solid var(--series-1)"
                    : "1px solid transparent",
              }}
            />
          ))}

        {head !== null && (
          <span
            aria-hidden
            className="absolute top-0 bottom-0 w-0.5 pointer-events-none"
            style={{ left: pct(head), background: "var(--ink)" }}
          />
        )}
      </div>

      {/* Field names pinned under the moment they were spoken, on two rows so
          fields spoken close together do not overlap each other. */}
      <div className="relative h-9 mt-1">
        {heard.map((s, i) => {
          const on = (hover ?? activeId) === s.id;
          // Alternate rows in spoken order; adjacent labels can never collide.
          const row = i % 2;
          const mid = (s.start + s.end) / 2;
          return (
            <span key={s.id}>
              <span
                aria-hidden
                className="absolute w-px transition-colors"
                style={{
                  left: pct(mid),
                  top: 0,
                  height: row ? 18 : 6,
                  background: on ? "var(--series-1)" : "var(--border-strong)",
                }}
              />
              <span
                className="absolute text-[10px] whitespace-nowrap -translate-x-1/2 transition-colors"
                style={{
                  left: pct(mid),
                  top: row ? 18 : 6,
                  color: on ? "var(--series-1)" : "var(--ink-muted)",
                }}
              >
                {s.label}
              </span>
            </span>
          );
        })}
      </div>

      <div
        className="flex justify-between text-[10px] tnum mt-0.5"
        style={{ color: "var(--ink-muted)" }}
      >
        <span>0:00</span>
        <span>
          {spans.filter((s) => s.heard).length} of {spans.length} fields located in the audio
        </span>
        <span>
          {Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, "0")}
        </span>
      </div>
    </div>
  );
}
