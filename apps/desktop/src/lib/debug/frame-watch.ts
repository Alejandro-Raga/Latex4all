/**
 * How smooth the app is as it's used (iPad): while something happens (a
 * pinch, a scroll, writing, a pane resized, a part of the app opened), each
 * frame's time is kept, and when it's over the log says how many frames
 * came late (over 12 ms: at 120 a second, one is due every 8) and the
 * worst. What feels slow, measured, to know where to look.
 */
import { IS_IPAD } from "@/lib/platform";
import { createLogger } from "./logger";

const log = createLogger("perf");
const SLOW_MS = 12;

interface Watch {
  until: number;
  frames: number;
  slow: number;
  worst: number;
  total: number;
}

const watching = new Map<string, Watch>();
let frame = 0;
let last = 0;

function tick(t: number) {
  const dt = t - last;
  last = t;
  for (const [name, w] of watching) {
    w.frames++;
    w.total += dt;
    if (dt > SLOW_MS) w.slow++;
    w.worst = Math.max(w.worst, dt);
    if (t > w.until) {
      watching.delete(name);
      if (w.frames >= 6)
        log.warn(
          `${name}: ${w.frames} frames, ${w.slow} late (${Math.round(
            (100 * w.slow) / w.frames,
          )}%), worst ${Math.round(w.worst)} ms, ${Math.round(
            (1000 * w.frames) / Math.max(1, w.total),
          )} a second`,
        );
    }
  }
  frame = watching.size ? requestAnimationFrame(tick) : 0;
}

let lastActivity = 0;

/** When something was last under way (a scroll, a pinch, a stroke, a turn), ms since the epoch. */
export function lastActivityAt(): number {
  return lastActivity;
}

/** Something under way (kept up while it's called; over `ms` after). */
export function activity(name: string, ms = 350): void {
  lastActivity = Date.now();
  if (!IS_IPAD) return;
  const now = performance.now();
  const w = watching.get(name);
  if (w) {
    w.until = Math.max(w.until, now + ms);
  } else {
    watching.set(name, {
      until: now + ms,
      frames: 0,
      slow: 0,
      worst: 0,
      total: 0,
    });
  }
  if (!frame) {
    last = now;
    frame = requestAnimationFrame((t) => {
      last = t;
      frame = requestAnimationFrame(tick);
    });
  }
}

/** Scrolling anywhere, by what scrolls. */
export function watchScrolling(): void {
  if (!IS_IPAD) return;
  document.addEventListener(
    "scroll",
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      const what = el?.closest(".nb-scroller")
        ? "notebook"
        : el?.querySelector(".mupdf-page")
          ? "paper"
          : "other";
      activity(`scroll (${what})`, 250);
    },
    { capture: true, passive: true },
  );
}

/**
 * How long a kind of work takes (a page drawn by MuPDF, a sync pass): every
 * 30 of them, or 30 s after the first, the log says how many, the median,
 * the slowest tenth and the worst, and the average `size` if one is given
 * (megapixels drawn, say).
 */
const timings = new Map<
  string,
  { ms: number[]; sizes: number[]; since: number }
>();
export function noteDuration(name: string, ms: number, size?: number): void {
  if (!IS_IPAD) return;
  const now = performance.now();
  let t = timings.get(name);
  if (!t) {
    t = { ms: [], sizes: [], since: now };
    timings.set(name, t);
  }
  t.ms.push(ms);
  if (size !== undefined) t.sizes.push(size);
  if (t.ms.length < 30 && now - t.since < 30_000) return;
  const sorted = [...t.ms].sort((a, b) => a - b);
  const at = (q: number) =>
    Math.round(
      sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))],
    );
  const avgSize = t.sizes.length
    ? `, ${(t.sizes.reduce((a, b) => a + b, 0) / t.sizes.length).toFixed(1)} on average`
    : "";
  log.warn(
    `${name}: ${sorted.length} took ${at(0.5)} ms (median), ${at(0.9)} ms (slowest tenth), ${Math.round(sorted[sorted.length - 1])} ms worst${avgSize}`,
  );
  timings.delete(name);
}
