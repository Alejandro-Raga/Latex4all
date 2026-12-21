/**
 * Pages turned like a book's, instead of scrolled (the iPad's "Pages"
 * layout, as Apple Books does it): upright, one page that slides aside;
 * on its side, an open book whose page is lifted by its corner and folds
 * over to the other side, as paper does. A finger drags the page along; a
 * tap near either edge turns it. Two fingers zoom in, one then moves
 * around; pinched back out, the pages fit again and turn.
 *
 * The pages either side are kept drawn (hidden) so a turn never waits for
 * MuPDF. While a page turns, nothing goes through React: the slide moves the
 * pages' elements; the fold is drawn on one canvas from the pages' own
 * pictures, frame by frame.
 */
import { activity } from "@/lib/debug/frame-watch";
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
  /** A page drawn at a scale (0-based index), shown `zoom` times larger
   *  (zoomed in: drawn sharper where it's in view). */
  renderPage: (index: number, scale: number, zoom?: number) => ReactNode;
  /** Turns are asked for from outside (keys): +1 the next, -1 the last. */
  turnRef?: React.RefObject<((dir: 1 | -1) => void) | null>;
  /** A turn begun by hand, by tap or by key (the reader hides its controls). */
  onTurnStart?: () => void;
}

type Pt = { x: number; y: number };
type Box = { x: number; y: number; w: number; h: number };

const PAD = 12;
/** A whole turn's time, ms. */
const TURN_MS = 480;
/** Taps this near either edge (a share of the width) turn the page. */
const EDGE = 0.22;

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The first page of the spread a page is in: books open on a right-hand page 1. */
const spreadLeft = (page: number) => page - (page % 2);

const ease = (t: number) => 1 - (1 - t) ** 3;

/** How far in two fingers zoom the pages. */
const MAX_ZOOM = 5;
type Zoom = { k: number; x: number; y: number };
const FIT: Zoom = { k: 1, x: 0, y: 0 };

/** The part of a convex polygon where `side` ≥ 0. */
function clip(poly: Pt[], side: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa >= 0 !== sb >= 0) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function path(ctx: CanvasRenderingContext2D, poly: Pt[]) {
  ctx.beginPath();
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

export function PagedStage({
  count,
  page,
  onTurn,
  pageSize,
  renderPage,
  turnRef,
  onTurnStart,
}: PagedStageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** The shadow down the spine at rest (the turn draws its own, under the
   *  page lifted over it). */
  const spineRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  /** The pages zoomed: how much, and where (moved by its top left). */
  const zoomRef = useRef<HTMLDivElement>(null);
  const zoom = useRef<Zoom>(FIT);
  /** The zoom the pages in view are drawn sharp for (set once fingers lift). */
  const [sharp, setSharp] = useState(1);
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

  // ── Zoom ──
  const applyZoom = () => {
    const { k, x, y } = zoom.current;
    const el = zoomRef.current;
    if (el)
      el.style.transform =
        k === 1 ? "" : `translate(${x}px, ${y}px) scale(${k})`;
  };
  /** Within reach: never smaller than fitted, nor moved off the stage. */
  const within = (z: Zoom): Zoom => {
    const k = Math.min(MAX_ZOOM, Math.max(1, z.k));
    return {
      k,
      x: Math.min(0, Math.max(box.width * (1 - k), z.x)),
      y: Math.min(0, Math.max(box.height * (1 - k), z.y)),
    };
  };
  const unzoom = () => {
    zoom.current = FIT;
    applyZoom();
    setSharp(1);
  };
  /** The pages in view drawn again for where they are now. */
  const sharpen = () => {
    setSharp(zoom.current.k);
    // The detail of a page (mupdf-page.tsx) follows scrolls: moved here.
    requestAnimationFrame(() => document.dispatchEvent(new Event("scroll")));
  };
  // Another page, or the stage resized: fitted again.
  useEffect(() => {
    if (zoom.current.k !== 1) unzoom();
  }, [page, box.width, box.height]);

  // The pages kept: the ones shown first (drawn first), then either side.
  const kept = (
    spread
      ? [left, left + 1, left + 2, left + 3, left - 1, left - 2]
      : [page, page + 1, page - 1]
  ).filter((n) => n >= 1 && n <= count);

  /** Where a page sits at rest, and whether it shows. */
  const restOf = (n: number): { x: number; visible: boolean } => {
    if (!spread) {
      return { x: (n - page) * box.width + (box.width - w) / 2, visible: true };
    }
    return {
      x: n % 2 === 0 ? spine - w : spine,
      visible: n === left || n === left + 1,
    };
  };

  // ── Turning (none of it through React) ──
  const turning = useRef<{
    dir: 1 | -1;
    /** The slide: how far, 0 to 1. */
    p: number;
    /** The fold: the corner lifted, and where it's held now. */
    corner: Pt;
    at: Pt;
  } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** Everything back in its place at rest (after a turn, a resize). */
  const placeAll = () => {
    for (const [n, el] of pageEls.current) {
      const r = restOf(n);
      el.style.transform = `translate3d(${r.x}px, ${top}px, 0)`;
      el.style.visibility = r.visible ? "" : "hidden";
    }
    if (canvasRef.current) canvasRef.current.style.display = "none";
    if (spineRef.current) spineRef.current.style.display = "";
  };
  useLayoutEffect(() => {
    if (!turning.current) placeAll();
  });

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

  /** The slide: each page moved along. */
  const slide = (dir: 1 | -1, p: number) => {
    const shift = -dir * p * box.width;
    for (const [n, el] of pageEls.current) {
      el.style.transform = `translate3d(${restOf(n).x + shift}px, ${top}px, 0)`;
    }
  };

  // ── The fold ──
  const picture = (n: number) =>
    pageEls.current
      .get(n)
      ?.querySelector<HTMLCanvasElement>("canvas[data-page-picture]");
  const rectOf = (onLeft: boolean): Box => ({
    x: onLeft ? spine - w : spine,
    y: top,
    w,
    h,
  });

  /** The book with the page lifted by `corner`, held at `at`. */
  const drawFold = (dir: 1 | -1, corner: Pt, at: Pt) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(box.width * dpr)) {
      canvas.width = Math.round(box.width * dpr);
      canvas.height = Math.round(box.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);

    // The page turned (its front and back), the one it uncovers, and
    // the one across the spine, which stays.
    const forward = dir === 1;
    const front = forward ? left + 1 : left;
    const back = forward ? left + 2 : left - 1;
    const under = forward ? left + 3 : left - 2;
    const stays = forward ? left : left + 1;
    const sheet = rectOf(!forward);
    const draw = (n: number, r: Box) => {
      if (n < 1 || n > count) return;
      const pic = picture(n);
      if (pic && pic.width > 0) ctx.drawImage(pic, r.x, r.y, r.w, r.h);
      else {
        ctx.fillStyle = "#fff";
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
    };
    draw(stays, rectOf(forward));
    draw(under, sheet);
    // The spine's shadow, on the pages lying flat: the page lifted over it
    // hides it, as paper does.
    const spineShade = () => {
      const g = ctx.createLinearGradient(spine - 14, 0, spine + 14, 0);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.45, "rgba(0,0,0,0.10)");
      g.addColorStop(0.5, "rgba(0,0,0,0.16)");
      g.addColorStop(0.55, "rgba(0,0,0,0.10)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(spine - 14, top, 28, h);
    };

    // Paper doesn't stretch: the corner stays within reach of the spine.
    let p = { ...at };
    const keep = (o: Pt, reach: number) => {
      const d = Math.hypot(p.x - o.x, p.y - o.y);
      if (d > reach) {
        p = {
          x: o.x + ((p.x - o.x) * reach) / d,
          y: o.y + ((p.y - o.y) * reach) / d,
        };
      }
    };
    const low = corner.y > top + h / 2;
    keep({ x: spine, y: corner.y }, w);
    keep({ x: spine, y: low ? top : top + h }, Math.hypot(w, h));
    const dx = corner.x - p.x;
    const dy = corner.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) {
      draw(front, sheet);
      spineShade();
      return;
    }
    const sheetPoly: Pt[] = [
      { x: sheet.x, y: sheet.y },
      { x: sheet.x + w, y: sheet.y },
      { x: sheet.x + w, y: sheet.y + h },
      { x: sheet.x, y: sheet.y + h },
    ];
    // The fold: the line halfway between the corner and where it's held.
    const n = { x: dx / len, y: dy / len };
    const m = { x: (corner.x + p.x) / 2, y: (corner.y + p.y) / 2 };
    const side = (q: Pt) => (q.x - m.x) * n.x + (q.y - m.y) * n.y;
    const flat = clip(sheetPoly, (q) => -side(q));
    const lifted = clip(sheetPoly, side);
    const flap = lifted.map((q) => {
      const s = 2 * side(q);
      return { x: q.x - s * n.x, y: q.y - s * n.y };
    });
    const shadowLen = Math.min(70, len / 2 + 10);

    // The shadow the lifted page casts on the one it uncovers.
    if (lifted.length > 2) {
      ctx.save();
      path(ctx, lifted);
      ctx.clip();
      const g = ctx.createLinearGradient(
        m.x,
        m.y,
        m.x + n.x * shadowLen,
        m.y + n.y * shadowLen,
      );
      g.addColorStop(0, "rgba(0,0,0,0.32)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(sheet.x, sheet.y, w, h);
      ctx.restore();
    }
    // What's still flat of the page turned, a little darker where it lifts.
    if (flat.length > 2) {
      ctx.save();
      path(ctx, flat);
      ctx.clip();
      draw(front, sheet);
      const g = ctx.createLinearGradient(
        m.x,
        m.y,
        m.x - n.x * 30,
        m.y - n.y * 30,
      );
      g.addColorStop(0, "rgba(0,0,0,0.12)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(sheet.x, sheet.y, w, h);
      ctx.restore();
    }
    spineShade();
    if (flap.length > 2) {
      // The lifted part shows its back: the next page as it will lie once
      // turned (mirrored over the spine), folded over.
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.28)";
      ctx.shadowBlur = 18;
      path(ctx, flap);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.restore();
      ctx.save();
      path(ctx, flap);
      ctx.clip();
      // Reflected over the fold ∘ mirrored over the spine:
      // R·(S·X + s) + t, R = I − 2nnᵀ, S = diag(−1, 1), s = (2·spine, 0).
      const a = 1 - 2 * n.x * n.x;
      const b = -2 * n.x * n.y;
      const d = 1 - 2 * n.y * n.y;
      const k = 2 * (n.x * m.x + n.y * m.y);
      ctx.setTransform(
        dpr * -a,
        dpr * -b,
        dpr * b,
        dpr * d,
        dpr * (a * 2 * spine + k * n.x),
        dpr * (b * 2 * spine + k * n.y),
      );
      draw(back, rectOf(forward));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Paper's curve: dark in the fold, a sheen, then the edge.
      const g = ctx.createLinearGradient(m.x, m.y, p.x, p.y);
      g.addColorStop(0, "rgba(0,0,0,0.22)");
      g.addColorStop(0.12, "rgba(0,0,0,0.04)");
      g.addColorStop(0.3, "rgba(255,255,255,0.14)");
      g.addColorStop(0.7, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.10)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, box.width, box.height);
      ctx.restore();
    }
  };

  /** The fold takes over from the two pages' elements for the turn. */
  const startFold = (dir: 1 | -1, corner: Pt) => {
    turning.current = { dir, p: 0, corner, at: corner };
    drawFold(dir, corner, corner);
    if (canvasRef.current) canvasRef.current.style.display = "block";
    if (spineRef.current) spineRef.current.style.display = "none";
    for (const n of [left, left + 1]) {
      const el = pageEls.current.get(n);
      if (el) el.style.visibility = "hidden";
    }
  };

  /** Runs the turn on to its end (`done`), or back to the start. */
  const settle = (done: boolean, tap = false) => {
    const t0 = turning.current;
    if (!t0) return;
    cancelAnimationFrame(frame.current);
    const { dir } = t0;
    const ok = done && canTurn(dir);
    const finish = () => {
      turning.current = null;
      if (ok) onTurn(land(dir));
      else placeAll();
    };
    const start = performance.now();
    if (spread) {
      const from = t0.at;
      // Turned: the corner over the spine, on the other page.
      const to = ok
        ? { x: t0.corner.x - dir * 2 * w, y: t0.corner.y }
        : t0.corner;
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      const time = reducedMotion()
        ? 0
        : TURN_MS * Math.min(1, dist / (2 * w) + 0.25);
      // A tap lifts the corner a little on its way over, as a hand does.
      const up = t0.corner.y > top + h / 2 ? 1 : -1;
      const step = (now: number) => {
        const t = time ? Math.min(1, (now - start) / time) : 1;
        const e = ease(t);
        const lift = tap ? Math.sin(t * Math.PI) * h * 0.12 * up : 0;
        t0.at = {
          x: from.x + (to.x - from.x) * e,
          y: from.y + (to.y - from.y) * e - lift,
        };
        drawFold(dir, t0.corner, t0.at);
        activity("page turn", 150);
        if (t < 1) frame.current = requestAnimationFrame(step);
        else finish();
      };
      frame.current = requestAnimationFrame(step);
      return;
    }
    const from = t0.p;
    const to = ok ? 1 : 0;
    const time = reducedMotion() ? 0 : TURN_MS * Math.abs(to - from);
    const step = (now: number) => {
      const t = time ? Math.min(1, (now - start) / time) : 1;
      t0.p = from + (to - from) * ease(t);
      slide(dir, t0.p);
      activity("page slide", 150);
      if (t < 1) frame.current = requestAnimationFrame(step);
      else finish();
    };
    frame.current = requestAnimationFrame(step);
  };

  const noFold = { x: 0, y: 0 };

  /** A turn by tap or key: the bottom corner lifted and carried over. */
  const turnPage = (dir: 1 | -1) => {
    if (turning.current || !canTurn(dir)) return;
    if (zoom.current.k !== 1) unzoom();
    onTurnStart?.();
    if (spread) {
      startFold(dir, { x: dir === 1 ? spine + w : spine - w, y: top + h });
    } else {
      turning.current = { dir, p: 0, corner: noFold, at: noFold };
    }
    settle(true, true);
  };
  useEffect(() => {
    if (turnRef) turnRef.current = turnPage;
  });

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
  /** Fingers down, where they are now. */
  const fingers = useRef(new Map<number, Pt>());
  /** Two fingers zooming: how far apart and where they began, the zoom then. */
  const pinch = useRef<{ d: number; m: Pt; z: Zoom } | null>(null);
  /** One finger moving the pages about, zoomed in. */
  const pan = useRef<{
    id: number;
    x: number;
    y: number;
    z: Zoom;
    moved: boolean;
  } | null>(null);
  const local = (x: number, y: number): Pt => {
    const r = ref.current?.getBoundingClientRect();
    return r ? { x: x - r.left, y: y - r.top } : { x, y };
  };
  const twoFingers = () => {
    const [a, b] = [...fingers.current.values()];
    return {
      d: Math.hypot(b.x - a.x, b.y - a.y),
      m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // A finger turns pages; the Pencil writes and chooses text.
    if (e.pointerType === "pen") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, local(e.clientX, e.clientY));
      if (fingers.current.size === 2) {
        // A second finger: a zoom, not a turn.
        const d = drag.current;
        drag.current = null;
        pan.current = null;
        if (d?.dir && turning.current) settle(false);
        if (turning.current) return;
        const { d: dist, m } = twoFingers();
        pinch.current = { d: dist, m, z: zoom.current };
        swallowClick.current = true;
        return;
      }
      if (fingers.current.size > 2) return;
    }
    if (turning.current) return;
    // Zoomed in, one finger moves the pages about.
    if (zoom.current.k > 1) {
      pan.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        z: zoom.current,
        moved: false,
      };
      return;
    }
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
    if (fingers.current.has(e.pointerId)) {
      fingers.current.set(e.pointerId, local(e.clientX, e.clientY));
    }
    const pi = pinch.current;
    if (pi) {
      if (fingers.current.size < 2) return;
      const { d: dist, m } = twoFingers();
      if (pi.d <= 0) return;
      // The point first between the fingers stays between them.
      const k = Math.min(MAX_ZOOM, Math.max(1, (pi.z.k * dist) / pi.d));
      const cx = (pi.m.x - pi.z.x) / pi.z.k;
      const cy = (pi.m.y - pi.z.y) / pi.z.k;
      zoom.current = within({ k, x: m.x - cx * k, y: m.y - cy * k });
      applyZoom();
      activity("paper pinch", 150);
      return;
    }
    const pn = pan.current;
    if (pn && pn.id === e.pointerId) {
      const dx = e.clientX - pn.x;
      const dy = e.clientY - pn.y;
      if (!pn.moved && Math.hypot(dx, dy) < 6) return;
      pn.moved = true;
      zoom.current = within({ k: pn.z.k, x: pn.z.x + dx, y: pn.z.y + dy });
      applyZoom();
      activity("paper pan", 150);
      return;
    }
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
      onTurnStart?.();
      if (spread) {
        // Lifted by the corner nearest where the finger came down.
        const r = ref.current?.getBoundingClientRect();
        const y = r ? d.y - r.top : top + h;
        startFold(d.dir, {
          x: d.dir === 1 ? spine + w : spine - w,
          y: y < top + h / 2 ? top : top + h,
        });
      } else {
        turning.current = { dir: d.dir, p: 0, corner: noFold, at: noFold };
      }
    }
    const t = turning.current;
    if (!d.dir || !t) return;
    const open = canTurn(d.dir);
    if (spread) {
      // Past the last page: it lifts a little, then holds.
      const give = open ? 1 : 0.08;
      t.at = { x: t.corner.x + dx * give, y: t.corner.y + dy * give * 0.6 };
      drawFold(d.dir, t.corner, t.at);
      activity("page turn", 150);
      return;
    }
    const p = Math.max(0, (-dx * d.dir) / box.width);
    t.p = open ? Math.min(1, p) : Math.min(0.04, p / 8);
    slide(d.dir, t.p);
    activity("page slide", 150);
  };
  /** Fingers lifting from a zoom or a move: fitted again, or sharpened. */
  const liftZoom = (e: React.PointerEvent): boolean => {
    fingers.current.delete(e.pointerId);
    if (pinch.current) {
      if (fingers.current.size > 0) return true;
      pinch.current = null;
      // Barely zoomed: fitted, to turn pages again.
      if (zoom.current.k < 1.08) unzoom();
      else sharpen();
      return true;
    }
    const pn = pan.current;
    if (pn && pn.id === e.pointerId) {
      pan.current = null;
      if (pn.moved) {
        swallowClick.current = true;
        sharpen();
      }
      return true;
    }
    return false;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (liftZoom(e)) return;
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    const t = turning.current;
    if (d.dir && t) {
      const moved = spread ? Math.abs(t.at.x - t.corner.x) / (2 * w) : t.p;
      const quick = Date.now() - d.at < 250 && moved > 0.05;
      settle(moved > 0.3 || quick);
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
  const onPointerCancel = (e: React.PointerEvent) => {
    if (liftZoom(e)) return;
    const d = drag.current;
    drag.current = null;
    if (d?.dir && turning.current) settle(false);
  };

  return (
    <div
      ref={ref}
      className="relative h-full w-full touch-none overflow-hidden"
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
      <div
        ref={zoomRef}
        className="absolute inset-0"
        style={{ transformOrigin: "0 0" }}
      >
        {box.width > 0 &&
          kept.map((n) => (
            <div
              key={n}
              ref={(el) => {
                if (el) pageEls.current.set(n, el);
                else pageEls.current.delete(n);
              }}
              className="absolute top-0 left-0"
              style={{ width: w, height: h, willChange: "transform" }}
            >
              {renderPage(n - 1, scale, shown.includes(n) ? sharp : 1)}
            </div>
          ))}
        {spread && (
          // The turning page, drawn from the pages' pictures, with the
          // pages' colors (the viewer's filter) as on them.
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 z-[3]"
            style={{
              display: "none",
              width: "100%",
              height: "100%",
              filter: "var(--page-filter, none)",
            }}
          />
        )}
        {spread && box.width > 0 && (
          // The fold down the middle of an open book.
          <div
            ref={spineRef}
            aria-hidden="true"
            className="pointer-events-none absolute z-[4]"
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
    </div>
  );
}
