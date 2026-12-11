/**
 * Handwritten notebooks (iPad): notepads beside a paper, written in with
 * the Apple Pencil. A notebook is pages of strokes and text boxes, in page
 * units (an A4 page is 595 × 842, as a PDF page is, so the pens' widths are
 * the same as on a paper), origin top left.
 */
import type { InkTool } from "@/lib/zotero-api";

export const PAGE_W = 595;
export const PAGE_H = 842;

export type PaperStyle = "blank" | "lined" | "grid" | "dotted";
export type PaperTone = "theme" | "white" | "cream" | "dark";

export interface Stroke {
  id: string;
  tool: InkTool;
  color: string;
  width: number;
  /** [x1, y1, x2, y2, …] in page units, top down. */
  path: number[];
  /** Each point's pressure, 0–1. */
  pressure: number[];
  /** Snapped to a shape: drawn evenly, without the pen's tapered ends. */
  shape?: boolean;
  /** Its start and end cut by the eraser: blunt, not tapered. */
  cut?: [boolean, boolean];
}

export interface TextBox {
  id: string;
  x: number;
  y: number;
  /** Its width (it wraps there). */
  w: number;
  size: number;
  color: string;
  text: string;
}

export interface Page {
  strokes: Stroke[];
  texts: TextBox[];
}

export interface NotebookMeta {
  id: string;
  title: string;
  /** The paper (Zotero item) it belongs to, for a paper's own notebook. */
  itemKey?: string;
  paper: PaperStyle;
  tone: PaperTone;
  /** Its pages' ids, in order (each page is a file of its own). */
  pages: string[];
  created: number;
  updated: number;
}

export const emptyPage = (): Page => ({ strokes: [], texts: [] });

export const newId = () =>
  Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 7);

/** A paper's own notebook's id. */
export const paperNotebookId = (itemKey: string) =>
  `paper-${itemKey.toLowerCase()}`;

const round = (n: number, d: number) => Math.round(n * d) / d;

/**
 * A page as its file holds it: one stroke or text box per line, so that
 * strokes added on two devices merge as lines (app-data-sync).
 */
export function pageText(page: Page): string {
  const strokes = page.strokes.map((s) =>
    JSON.stringify({
      ...s,
      width: round(s.width, 100),
      path: s.path.map((n) => round(n, 10)),
      pressure: s.pressure.map((n) => round(n, 100)),
    }),
  );
  const texts = page.texts.map((t) => JSON.stringify(t));
  const list = (items: string[]) =>
    items.length ? `[\n${items.join(",\n")}\n]` : "[]";
  return `{"strokes": ${list(strokes)},\n"texts": ${list(texts)}}\n`;
}

export function parsePage(text: string): Page {
  const data = JSON.parse(text);
  return {
    strokes: Array.isArray(data?.strokes)
      ? data.strokes.filter(
          (s: Stroke) => Array.isArray(s?.path) && s.path.length >= 2,
        )
      : [],
    texts: Array.isArray(data?.texts) ? data.texts : [],
  };
}

/** A stroke's box: [left, top, right, bottom], its width included. */
export function strokeBox(s: Stroke): [number, number, number, number] {
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (let i = 0; i + 1 < s.path.length; i += 2) {
    l = Math.min(l, s.path[i]);
    r = Math.max(r, s.path[i]);
    t = Math.min(t, s.path[i + 1]);
    b = Math.max(b, s.path[i + 1]);
  }
  const pad = s.width * 2;
  return [l - pad, t - pad, r + pad, b + pad];
}

// ——— Lasso ———

/** Whether a point is inside a polygon ([x, y] pairs, flat). */
export function inside(poly: number[], x: number, y: number): boolean {
  let hit = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i];
    const yi = poly[2 * i + 1];
    const xj = poly[2 * j];
    const yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      hit = !hit;
  }
  return hit;
}

/** What a lasso takes: strokes mostly inside it, text boxes whose middle is. */
export function lassoed(
  page: Page,
  poly: number[],
): { strokes: string[]; texts: string[] } {
  if (poly.length < 6) return { strokes: [], texts: [] };
  const strokes = page.strokes
    .filter((s) => {
      let n = 0;
      let inn = 0;
      for (let i = 0; i + 1 < s.path.length; i += 2) {
        n++;
        if (inside(poly, s.path[i], s.path[i + 1])) inn++;
      }
      return n > 0 && inn / n >= 0.6;
    })
    .map((s) => s.id);
  const texts = page.texts
    .filter((t) => inside(poly, t.x + t.w / 2, t.y + t.size * 0.7))
    .map((t) => t.id);
  return { strokes, texts };
}

/** Moving and resizing what's selected: x' = x·k + dx (about the origin). */
export interface Move {
  k: number;
  dx: number;
  dy: number;
}

export function moved(page: Page, ids: Set<string>, m: Move): Page {
  const at = (n: number, d: number) => n * m.k + d;
  return {
    strokes: page.strokes.map((s) =>
      ids.has(s.id)
        ? {
            ...s,
            width: s.width * m.k,
            path: s.path.map((n, i) => at(n, i % 2 ? m.dy : m.dx)),
          }
        : s,
    ),
    texts: page.texts.map((t) =>
      ids.has(t.id)
        ? {
            ...t,
            x: at(t.x, m.dx),
            y: at(t.y, m.dy),
            w: t.w * m.k,
            size: t.size * m.k,
          }
        : t,
    ),
  };
}

// ——— Shapes ———

/** Points along a polyline, about `step` apart (an even line to draw). */
function sampled(corners: [number, number][], step = 4): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j < n; j++) {
      out.push(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n);
    }
  }
  const last = corners[corners.length - 1];
  out.push(last[0], last[1]);
  return out;
}

function pathLength(pts: [number, number][]) {
  let len = 0;
  for (let i = 1; i < pts.length; i++)
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

/** Ramer–Douglas–Peucker: the corners a line keeps at tolerance `eps`. */
export function simplify(
  pts: [number, number][],
  eps: number,
): [number, number][] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, by - ay);
  let far = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = len
      ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len
      : Math.hypot(px - ax, py - ay);
    if (d > far) {
      far = d;
      at = i;
    }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplify(pts.slice(0, at + 1), eps);
  const right = simplify(pts.slice(at), eps);
  return [...left.slice(0, -1), ...right];
}

/** An angle snapped to the nearest multiple of 45° when within `tol`. */
function snapAngle(a: number, tol = (8 * Math.PI) / 180) {
  const q = Math.PI / 4;
  const near = Math.round(a / q) * q;
  return Math.abs(a - near) < tol ? near : a;
}

export type ShapeKind =
  | "line"
  | "ellipse"
  | "triangle"
  | "rectangle"
  | "polygon";

/**
 * A stroke drawn and held at its end, as the shape it was meant to be (a
 * straight line, a circle or ellipse, a triangle, a rectangle or other
 * four-sided figure), as GoodNotes and Notes do: null if it's none of
 * them. `path` flat [x, y, …]; returns the shape's points, flat, and its
 * kind.
 */
export function recognizeShape(
  path: number[],
): { kind: ShapeKind; path: number[] } | null {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < path.length; i += 2) pts.push([path[i], path[i + 1]]);
  if (pts.length < 4) return null;
  const len = pathLength(pts);
  if (len < 12) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const l = Math.min(...xs);
  const r = Math.max(...xs);
  const t = Math.min(...ys);
  const b = Math.max(...ys);
  const w = r - l;
  const h = b - t;
  const size = Math.max(w, h);
  const [fx, fy] = pts[0];
  const [ex, ey] = pts[pts.length - 1];
  const chord = Math.hypot(ex - fx, ey - fy);

  // A straight line: from where it began to where it ended, along a level,
  // upright or 45° line when it's near one.
  if (chord / len > 0.94) {
    const a = snapAngle(Math.atan2(ey - fy, ex - fx));
    const end: [number, number] = [
      fx + Math.cos(a) * chord,
      fy + Math.sin(a) * chord,
    ];
    return { kind: "line", path: sampled([[fx, fy], end]) };
  }

  // A closed figure: its ends meet (or nearly).
  if (chord > size * 0.3) return null;
  const closed: [number, number][] = [...pts, pts[0]];

  // Ellipse: every point about as far round as the box's ellipse says.
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const rx = Math.max(w / 2, 1);
  const ry = Math.max(h / 2, 1);
  let err = 0;
  for (const [x, y] of pts) {
    err += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
  }
  err /= pts.length;

  const corners = simplify(closed, size * 0.09);
  // The start and end of a closed figure are one corner (when not a
  // corner of its own, the point between its neighbours goes).
  let poly = corners.slice(0, -1);
  if (poly.length >= 4) {
    const prev = poly[poly.length - 1];
    const next = poly[1];
    const here = poly[0];
    const turn = Math.abs(
      Math.atan2(here[1] - prev[1], here[0] - prev[0]) -
        Math.atan2(next[1] - here[1], next[0] - here[0]),
    );
    const bend = Math.min(turn, 2 * Math.PI - turn);
    if (bend < (30 * Math.PI) / 180) poly = poly.slice(1);
  }

  if (err < 0.1 && (poly.length > 4 || err < 0.06)) {
    const round = Math.abs(rx - ry) / Math.max(rx, ry) < 0.15;
    const ex2 = round ? (rx + ry) / 2 : rx;
    const ey2 = round ? (rx + ry) / 2 : ry;
    const n = 72;
    const ring: [number, number][] = [];
    // From where the pen began, round the same way it went.
    const a0 = Math.atan2((fy - cy) / ey2, (fx - cx) / ex2);
    let area = 0;
    for (let i = 0; i < pts.length - 1; i++)
      area += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
    const dir = area >= 0 ? 1 : -1;
    for (let i = 0; i <= n; i++) {
      const a = a0 + (dir * 2 * Math.PI * i) / n;
      ring.push([cx + ex2 * Math.cos(a), cy + ey2 * Math.sin(a)]);
    }
    return { kind: "ellipse", path: sampled(ring, 3) };
  }

  if (poly.length === 3) {
    return { kind: "triangle", path: sampled([...poly, poly[0]]) };
  }
  if (poly.length === 4) {
    // Upright and level (sides within ~12° of the axes): the box itself.
    const level = poly.every((p, i) => {
      const q = poly[(i + 1) % 4];
      const a = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0])) % (Math.PI / 2);
      return Math.min(a, Math.PI / 2 - a) < (12 * Math.PI) / 180;
    });
    if (level) {
      return {
        kind: "rectangle",
        path: sampled([
          [l, t],
          [r, t],
          [r, b],
          [l, b],
          [l, t],
        ]),
      };
    }
    return { kind: "polygon", path: sampled([...poly, poly[0]]) };
  }
  return null;
}

/**
 * A stroke with what the eraser passed over (within `r` of x, y) taken
 * out: the pieces either side, their cut ends blunt (not tapered as a pen
 * line's own ends are). Null if it wasn't touched.
 */
export function cutStroke(
  s: Stroke,
  x: number,
  y: number,
  r: number,
): Stroke[] | null {
  const reach = r + s.width / 2;
  const n = s.path.length / 2;
  const pieces: Stroke[] = [];
  let from = -1;
  let touched = false;
  const end = (to: number) => {
    // [from, to): a piece of two points or more.
    if (from >= 0 && to - from >= 2) {
      const was = s.cut ?? [false, false];
      pieces.push({
        ...s,
        id: newId(),
        path: s.path.slice(from * 2, to * 2),
        pressure: s.pressure.slice(from, to),
        cut: [from === 0 ? was[0] : true, to === n ? was[1] : true],
      });
    }
    from = -1;
  };
  for (let i = 0; i < n; i++) {
    if (Math.hypot(s.path[2 * i] - x, s.path[2 * i + 1] - y) <= reach) {
      touched = true;
      end(i);
    } else if (from < 0) {
      from = i;
    }
  }
  end(n);
  return touched ? pieces : null;
}

// ——— Scratching out ———

/** Points' convex hull (Andrew's monotone chain), [x, y] pairs. */
export function hull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0
    )
      lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0
    )
      upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const polyArea = (h: [number, number][]) => {
  let a = 0;
  for (let i = 0; i < h.length; i++) {
    const [x1, y1] = h[i];
    const [x2, y2] = h[(i + 1) % h.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
};

/**
 * Whether a line is a scribble: back and forth along one direction, at
 * least three times, each swing a good part of its length (a wavy line,
 * a loop, a letter, a circle round something aren't).
 */
export function isScribble(path: number[]): boolean {
  const n = path.length / 2;
  if (n < 8) return false;
  // Its main direction (principal axis).
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += path[2 * i];
    my += path[2 * i + 1];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = path[2 * i] - mx;
    const dy = path[2 * i + 1] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Turns back along a direction, each after a swing of at least 40% of
  // the line's extent that way; and that extent.
  const turns = (ux: number, uy: number) => {
    const along: number[] = [];
    for (let i = 0; i < n; i++)
      along.push((path[2 * i] - mx) * ux + (path[2 * i + 1] - my) * uy);
    const extent = Math.max(...along) - Math.min(...along);
    const swing = Math.max(4, extent * 0.4);
    let reversals = 0;
    let dir = 0;
    let pivot = along[0];
    for (const a of along) {
      if (dir === 0) {
        if (Math.abs(a - pivot) > swing) {
          dir = a > pivot ? 1 : -1;
          pivot = a;
        }
      } else if ((dir > 0 && a > pivot) || (dir < 0 && a < pivot)) {
        pivot = a;
      } else if (Math.abs(a - pivot) > swing) {
        reversals++;
        dir = -dir;
        pivot = a;
      }
    }
    return { reversals, extent };
  };
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const major = turns(ux, uy);
  if (major.extent < 6) return false;
  // Back and forth along its length (over a word, side to side).
  if (major.reversals >= 3) return true;
  // Or across it, a tall zigzag drawn along the word (/\/\/\): more
  // turns, and ink doubling back densely (writing "www" doesn't).
  const minor = turns(-uy, ux);
  let length = 0;
  for (let i = 1; i < n; i++)
    length += Math.hypot(
      path[2 * i] - path[2 * i - 2],
      path[2 * i + 1] - path[2 * i - 1],
    );
  return (
    minor.extent >= 6 &&
    minor.reversals >= 5 &&
    length >= 1.8 * (major.extent + minor.extent)
  );
}

/**
 * What a scribble drawn over the page scratches out, as GoodNotes does: the
 * strokes and text mostly under it (60% of a stroke's points within the
 * area it covers). Nothing when it's no scribble, when there's nothing
 * under it (a scribble on empty paper is shading, kept), or when it covers
 * far more paper than what's under it (shading over writing, kept).
 */
export function scratchedOut(
  page: Page,
  path: number[],
  width: number,
): { strokes: string[]; texts: string[] } {
  const none = { strokes: [], texts: [] };
  if (!isScribble(path)) return none;
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < path.length; i += 2) pts.push([path[i], path[i + 1]]);
  // The area it covers, a little wider (its line's width).
  const h = hull(pts);
  if (h.length < 3) return none;
  let cx = 0;
  let cy = 0;
  for (const [x, y] of h) {
    cx += x;
    cy += y;
  }
  cx /= h.length;
  cy /= h.length;
  const grow = width * 1.5 + 2;
  const area: number[] = [];
  for (const [x, y] of h) {
    const d = Math.hypot(x - cx, y - cy) || 1;
    area.push(x + ((x - cx) / d) * grow, y + ((y - cy) / d) * grow);
  }
  const strokes: string[] = [];
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const s of page.strokes) {
    let n = 0;
    let inn = 0;
    for (let i = 0; i + 1 < s.path.length; i += 2) {
      n++;
      if (inside(area, s.path[i], s.path[i + 1])) inn++;
    }
    if (n && inn / n >= 0.6) {
      strokes.push(s.id);
      const [a, c, d, e] = strokeBox(s);
      l = Math.min(l, a);
      t = Math.min(t, c);
      r = Math.max(r, d);
      b = Math.max(b, e);
    }
  }
  const texts = page.texts
    .filter(
      (x) => x.text.trim() && inside(area, x.x + x.w / 2, x.y + x.size * 0.7),
    )
    .map((x) => x.id);
  for (const x of page.texts.filter((x) => texts.includes(x.id))) {
    l = Math.min(l, x.x);
    t = Math.min(t, x.y);
    r = Math.max(r, x.x + x.w);
    b = Math.max(b, x.y + x.size * 1.3);
  }
  if (!strokes.length && !texts.length) return none;
  // Shading over writing: it covers far more than what it would take.
  const covered = Math.max(1, (r - l) * (b - t));
  if (polyArea(h) > covered * 3) return none;
  return { strokes, texts };
}

/**
 * A shape just snapped, adjusted as the Pencil (still down) moves on from
 * where it was when it snapped, as GoodNotes does: a line keeps its start
 * and its end follows the Pencil (turned and lengthened; level, upright or
 * at 45° when near); any other shape turns and grows about its middle, by
 * how far round and how far out the Pencil has gone.
 */
export function adjustShape(
  kind: ShapeKind,
  base: number[],
  from: [number, number],
  to: [number, number],
): number[] {
  if (kind === "line") {
    const sx = base[0];
    const sy = base[1];
    const len = Math.hypot(to[0] - sx, to[1] - sy);
    const a = snapAngle(
      Math.atan2(to[1] - sy, to[0] - sx),
      (5 * Math.PI) / 180,
    );
    return sampled([
      [sx, sy],
      [sx + Math.cos(a) * len, sy + Math.sin(a) * len],
    ]);
  }
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (let i = 0; i + 1 < base.length; i += 2) {
    l = Math.min(l, base[i]);
    r = Math.max(r, base[i]);
    t = Math.min(t, base[i + 1]);
    b = Math.max(b, base[i + 1]);
  }
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const d0 = Math.hypot(from[0] - cx, from[1] - cy);
  const d1 = Math.hypot(to[0] - cx, to[1] - cy);
  // The Pencil right on the middle: nothing to turn by.
  if (d0 < 2 || d1 < 2) return base;
  const k = Math.max(0.15, d1 / d0);
  const turn =
    Math.atan2(to[1] - cy, to[0] - cx) - Math.atan2(from[1] - cy, from[0] - cx);
  const cos = Math.cos(turn) * k;
  const sin = Math.sin(turn) * k;
  const out: number[] = [];
  for (let i = 0; i + 1 < base.length; i += 2) {
    const x = base[i] - cx;
    const y = base[i + 1] - cy;
    out.push(cx + x * cos - y * sin, cy + x * sin + y * cos);
  }
  return out;
}
