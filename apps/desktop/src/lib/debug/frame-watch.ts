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

/** Something under way (kept up while it's called; over `ms` after). */
export function activity(name: string, ms = 350): void {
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
