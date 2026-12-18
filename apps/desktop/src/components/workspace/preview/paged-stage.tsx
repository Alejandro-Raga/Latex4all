/**
 * Pages turned like a book's, instead of scrolled (the iPad's "Pages"
 * layout, as Apple Books does it): upright, one page that slides aside;
 * on its side, an open book whose pages turn over the spine. A finger
 * drags the page along; a tap near either edge turns it.
 *
 * Every page shown is one element, kept while it moves from its place to
 * the turning leaf and back, so nothing is drawn again at the end of a turn.
 */
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

interface PagedStageProps {
  count: number;
  /** The page shown (1-based); in a spread, either of its two. */
  page: number;
  /** A turn ended: the page now shown first. */
  onTurn: (page: number) => void;
  /** A page's size, in points (0-based index). */
  pageSize: (index: number) => { width: number; height: number };
  /** A page drawn at a scale (0-based index). */
  renderPage: (index: number, scale: number) => ReactNode;
  /** Turns are asked for from outside (keys): +1 the next, -1 the last. */
  turnRef?: React.RefObject<((dir: 1 | -1) => void) | null>;
  /** A pen is drawing: it doesn't turn pages (a finger still does). */
  penDraws?: boolean;
}

const PAD = 12;
/** A full turn's time, ms. */
const TURN_MS = 420;
/** Taps this near either edge (a share of the width) turn the page. */
const EDGE = 0.22;

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The first page of the spread a page is in: books open on a right-hand page 1. */
const spreadLeft = (page: number) => page - (page % 2);

export function PagedStage({
  count,
  page,
  onTurn,
  pageSize,
  renderPage,
  turnRef,
  penDraws,
}: PagedStageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // An open book on its side, one page upright.
  const spread = box.width > box.height * 1.1;
  const left = spreadLeft(page);

  // The turn under way: which way, and how far (0 to 1).
  const [turn, setTurn] = useState<{ dir: 1 | -1; p: number } | null>(null);
  const turnNow = useRef(turn);
  turnNow.current = turn;
  const frame = useRef(0);

  const canTurn = (dir: 1 | -1) =>
    spread
      ? dir === 1
        ? left + 2 <= count
        : left >= 2
      : dir === 1
        ? page < count
        : page > 1;

  const land = (dir: 1 | -1) =>
    spread ? Math.max(1, left + 2 * dir) : page + dir;

  /** Runs the turn to its end (to = 1, the page turned) or back (to = 0). */
  const settle = (dir: 1 | -1, from: number, to: 0 | 1) => {
    cancelAnimationFrame(frame.current);
    const time = reducedMotion() ? 0 : TURN_MS * Math.abs(to - from);
    const start = performance.now();
    const step = (now: number) => {
      const t = time ? Math.min(1, (now - start) / time) : 1;
      const eased = 1 - (1 - t) ** 3;
      const p = from + (to - from) * eased;
      if (t < 1) {
        setTurn({ dir, p });
        frame.current = requestAnimationFrame(step);
        return;
      }
      setTurn(null);
      if (to === 1) onTurn(land(dir));
    };
    frame.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const turnPage = (dir: 1 | -1) => {
    if (turnNow.current || !canTurn(dir)) return;
    settle(dir, 0, 1);
  };
  useEffect(() => {
    if (turnRef) turnRef.current = turnPage;
  });

  // The page's scale: what fits the stage, one page or two across.
  const shown = spread ? [left, left + 1] : [page];
  const sizes = shown
    .filter((n) => n >= 1 && n <= count)
    .map((n) => pageSize(n - 1));
  const pw = Math.max(1, ...sizes.map((s) => s.width));
  const ph = Math.max(1, ...sizes.map((s) => s.height));
  const cols = spread ? 2 : 1;
  const scale = Math.max(
    0.05,
    Math.min((box.width - 2 * PAD) / (cols * pw), (box.height - 2 * PAD) / ph),
  );
  const w = pw * scale;
  const h = ph * scale;
  const top = (box.height - h) / 2;
  const spine = box.width / 2;

  // ── The finger ──
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    at: number;
    dir: 1 | -1 | 0;
    moved: boolean;
  } | null>(null);
  const swallowClick = useRef(false);
  const span = spread ? w : box.width;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "pen" && penDraws) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (turnNow.current) return;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      at: Date.now(),
      dir: 0,
      moved: false,
    };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      d.moved = true;
      // Across, and not choosing text: a page being turned.
      const picked = window.getSelection();
      const choosing = picked && !picked.isCollapsed;
      if (Math.abs(dx) < Math.abs(dy) * 1.2 || choosing) {
        drag.current = null;
        return;
      }
      d.dir = dx < 0 ? 1 : -1;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (!d.dir) return;
    // Past the last page: it gives a little, then holds.
    const p = Math.max(0, (-dx * d.dir) / span);
    setTurn({
      dir: d.dir,
      p: canTurn(d.dir) ? Math.min(1, p) : Math.min(0.04, p / 8),
    });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    if (d.dir) {
      const now = turnNow.current;
      const p = now?.p ?? 0;
      const quick = Date.now() - d.at < 250 && p > 0.05;
      const go = canTurn(d.dir) && (p > 0.3 || quick);
      settle(d.dir, p, go ? 1 : 0);
      swallowClick.current = true;
      return;
    }
    // A tap near an edge: the page turns that way (links and highlights
    // in the middle of the page keep their taps).
    if (!d.moved && Date.now() - d.at < 300) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const dir = x > 1 - EDGE ? 1 : x < EDGE ? -1 : 0;
      if (dir && canTurn(dir)) {
        swallowClick.current = true;
        turnPage(dir);
      }
    }
  };
  const onPointerCancel = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.dir) settle(d.dir, turnNow.current?.p ?? 0, 0);
  };

  // ── Where each page goes ──
  type Place = {
    transform: string;
    z: number;
    origin?: string;
    shade?: number;
  };
  const places = new Map<number, Place>();
  const flat = (x: number): Place => ({
    transform: `translate3d(${x}px, ${top}px, 0)`,
    z: 1,
  });

  if (!spread) {
    // A strip of three: the last page, this one, the next; slid along.
    const slot = box.width;
    const shift = turn ? -turn.dir * turn.p * slot : 0;
    for (const n of [page - 1, page, page + 1]) {
      if (n < 1 || n > count) continue;
      const x = (n - page) * slot + (slot - w) / 2 + shift;
      places.set(n, flat(x));
    }
  } else {
    const atLeft = spine - w;
    const atRight = spine;
    const put = (n: number, x: number) => {
      if (n >= 1 && n <= count) places.set(n, flat(x));
    };
    if (!turn || turn.p === 0) {
      put(left, atLeft);
      put(left + 1, atRight);
    } else {
      // The leaf turns about the spine; under it, the pages it uncovers.
      const a = 180 * turn.p;
      const leaf = (n: number, x: number, origin: string, rotate: string) => {
        if (n < 1 || n > count) return;
        places.set(n, {
          transform: `translate3d(${x}px, ${top}px, 0) ${rotate}`,
          origin,
          z: 3,
          shade: Math.sin(turn.p * Math.PI) * 0.25,
        });
      };
      const back = `translateX(${w / 2}px) rotateY(180deg) translateX(${-w / 2}px)`;
      if (turn.dir === 1) {
        put(left, atLeft);
        put(left + 3, atRight);
        leaf(left + 1, atRight, "left center", `rotateY(${-a}deg)`);
        leaf(left + 2, atRight, "left center", `rotateY(${-a}deg) ${back}`);
      } else {
        put(left - 2, atLeft);
        put(left + 1, atRight);
        leaf(left, atLeft, "right center", `rotateY(${a}deg)`);
        leaf(left - 1, atLeft, "right center", `rotateY(${a}deg) ${back}`);
      }
    }
  }

  return (
    <div
      ref={ref}
      className="relative h-full w-full touch-none overflow-hidden"
      style={{ perspective: spread ? `${Math.max(1200, w * 3)}px` : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {box.width > 0 &&
        [...places.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([n, place]) => (
            <div
              key={n}
              className="absolute top-0 left-0"
              style={{
                width: w,
                height: h,
                transform: place.transform,
                transformOrigin: place.origin,
                zIndex: place.z,
                backfaceVisibility: place.origin ? "hidden" : undefined,
                WebkitBackfaceVisibility: place.origin ? "hidden" : undefined,
              }}
            >
              {renderPage(n - 1, scale)}
              {!!place.shade && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ background: `rgba(0,0,0,${place.shade})` }}
                />
              )}
            </div>
          ))}
      {spread && box.width > 0 && (
        // The fold down the middle of an open book.
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-[2]"
          style={{
            left: spine - 14,
            top,
            width: 28,
            height: h,
            background:
              "linear-gradient(to right, transparent, rgba(0,0,0,0.10) 45%, rgba(0,0,0,0.16) 50%, rgba(0,0,0,0.10) 55%, transparent)",
          }}
        />
      )}
    </div>
  );
}
