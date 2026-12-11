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
export type PaperTone = "white" | "cream" | "dark";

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
