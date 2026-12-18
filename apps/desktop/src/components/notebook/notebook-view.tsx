/**
 * A notebook open beside a paper (iPad): pages of paper written on with the
 * Apple Pencil, as in GoodNotes. The Pencil writes; fingers scroll, and
 * pinch to zoom; a palm resting on the page does nothing.
 *
 * How it keeps up with the Pencil: every sample the Pencil sends (240 a
 * second, getCoalescedEvents) goes into the line, and where iPadOS expects
 * it next (getPredictedEvents) is drawn ahead of it. The line under way is
 * drawn on a canvas of its own, over the pages, once a frame, shaped by the
 * same pen (perfect-freehand) as the line it becomes; lifted, it's drawn
 * onto its page's canvas in the same moment, so it never blinks or moves.
 * Drawn and held still at its end, it snaps to the shape it was meant to
 * be.
 */
import {
  CopyIcon,
  LassoIcon,
  PlusIcon,
  Trash2Icon,
  TypeIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ERASER_SIZES,
  freshSamples,
  InkPalette,
  PENS,
  touches,
  useInkChoice,
} from "@/components/workspace/preview/ink-tools";
import {
  cutStroke,
  emptyPage,
  moved,
  newId,
  type NotebookMeta,
  PAGE_H,
  PAGE_W,
  type Page,
  recognizeShape,
  type Stroke,
  strokeBox,
  type TextBox,
  lassoed,
  scratchedOut,
  adjustShape,
  type ShapeKind,
} from "@/lib/notebook/model";
import {
  drawPage,
  drawStroke,
  HIGHLIGHT_ALPHA,
  inkOn,
  outline,
  outlinePath,
  paperBackground,
  type Point,
  deskColor,
  paletteOf,
  useThemePaper,
} from "@/lib/notebook/render";
import { pageKey, useNotebooks } from "@/lib/notebook/store";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { activity } from "@/lib/debug/frame-watch";
import { useNav } from "@/stores/nav-store";
import { useIPadPanels } from "@/stores/reader-full-store";

const PAD = 14;
const GAP = 22;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
/** A page's canvas at most this many pixels (memory): sharp to ~2× zoom. */
const MAX_PAGE_PIXELS = 7_000_000;
/** Held this long at the end of a line, it becomes a shape. */
const HOLD_MS = 550;
const TEXT_SIZE = 15;

const EXTRA = [
  { id: "lasso", label: "Lasso", icon: LassoIcon },
  { id: "text", label: "Text", icon: TypeIcon },
];
type Extra = "lasso" | "text" | null;

/**
 * Pages to draw again at a new size, a page a frame (those on the screen
 * first): one frame drawing them all was the hitch after a zoom.
 */
const redraws: { order: number; run: () => void }[] = [];
/** One page drawn at once a frame (zoomed out, several came on screen
 *  together, all drawn in one frame). */
let drawnNow = 0;
function drawNowAllowed(): boolean {
  if (drawnNow === 0) requestAnimationFrame(() => (drawnNow = 0));
  drawnNow++;
  return drawnNow <= 1;
}
let redrawFrame = 0;
function redrawSoon(order: number, run: () => void): () => void {
  const job = { order, run };
  redraws.push(job);
  redraws.sort((a, b) => a.order - b.order);
  const next = () => {
    redrawFrame = 0;
    const j = redraws.shift();
    j?.run();
    if (redraws.length) redrawFrame = requestAnimationFrame(next);
  };
  if (!redrawFrame) redrawFrame = requestAnimationFrame(next);
  return () => {
    const i = redraws.indexOf(job);
    if (i >= 0) redraws.splice(i, 1);
  };
}

/** A page's canvas and what's drawn on it, for strokes to be added at once. */
interface PageHandle {
  canvas: HTMLCanvasElement | null;
  /** Canvas pixels a page unit. */
  bs: number;
  drawn: Page | null;
  hidden: Set<string> | undefined;
  /** The paper's colors it was drawn for. */
  look?: string;
}

interface Selection {
  page: string;
  ids: Set<string>;
}

const dpr = () => window.devicePixelRatio || 1;

/** Scratching out by scribbling over writing (on unless turned off). */
export const SCRATCH_KEY = "notebook-scratch-out";
const scratchOn = () => localStorage.getItem(SCRATCH_KEY) !== "off";
/** Points' x and y, flat (their pressure left out). */
function flatXY(pts: Point[]): number[] {
  const out: number[] = [];
  for (const [x, y] of pts) out.push(x, y);
  return out;
}
const clampPressure = (p: number) => Math.min(1, Math.max(0.05, p || 0.5));

export function NotebookView({
  id,
  header,
  standalone,
}: {
  id: string;
  /** Open on its own (the Notebooks page), not beside a paper. */
  standalone?: boolean;
  /** The bar above the tools (the notebook's name, its paper). */
  header?: ReactNode;
}) {
  const meta = useNotebooks((s) => s.metas[id]);
  // The desk round the pages follows the app theme.
  useThemePaper((st) => st.version);
  const allPages = useNotebooks((s) => s.pages);
  const [choice, setChoice] = useInkChoice("notebook-ink-choice");
  const [extra, setExtra] = useState<Extra>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Last clicked in (a computer's ⌘Z then undoes here).
  const lastHere = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const handles = useRef(new Map<string, PageHandle>());
  // The pane's width the pages are laid out (and drawn) for, and its width
  // now: while it's being resized they're scaled as drawn, and laid out
  // and drawn again, sharp, once it stops a moment.
  const [width, setWidth] = useState(0);
  // The zoom it was written at, kept for the notebook.
  const zoomKey = `notebook-zoom-${id}`;
  const [zoom, setZoomNow] = useState(() => {
    const z = Number(localStorage.getItem(zoomKey));
    return z >= MIN_ZOOM && z <= MAX_ZOOM ? z : 1;
  });
  const setZoom = (z: number) => {
    setZoomNow(z);
    localStorage.setItem(zoomKey, String(Math.round(z * 100) / 100));
  };
  // Beside a paper, the pages fit the pane; on their own, a sheet's width
  // (not stretched across the screen).
  const fitFor = (w: number) =>
    Math.min(w - 2 * PAD, standalone ? 820 : Number.POSITIVE_INFINITY);
  const fit = fitFor(width);
  const s = width ? (fit / PAGE_W) * zoom : 0;
  const pageIds = meta?.pages ?? [];
  useEffect(() => {
    void useNotebooks.getState().open(id);
  }, [id, pageIds.join()]);

  // Its width (the pages fit it at zoom 1), and the live canvas's size.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const live = liveRef.current;
    if (!el || !live) return;
    // While the pane is being resized: the pages as they're laid out,
    // scaled from their left edge to fill it (set here, not through React:
    // nothing is laid out or drawn again at each step, nor do they move
    // sideways); laid out and drawn at the new width once it stops. The
    // canvas for the line under way is resized then too.
    let settle = 0;
    const fitOf = (w: number) =>
      Math.min(w - 2 * PAD, standalone ? 820 : Number.POSITIVE_INFINITY);
    const sizeLive = () => {
      live.width = Math.round(el.clientWidth * dpr());
      live.height = Math.round(el.clientHeight * dpr());
    };
    const size = () => {
      const w = el.clientWidth;
      const content = contentRef.current;
      const laid = laidWidth.current;
      if (content && laid > 0) {
        const k = fitOf(w) / fitOf(laid);
        if (Math.abs(k - 1) > 0.001) {
          content.style.transformOrigin = "0 0";
          content.style.transform = `scale(${k})`;
          content.style.minWidth = "0";
        } else if (content.style.minWidth === "0px") {
          // Back at the width it's laid out for.
          content.style.transform = "";
          content.style.minWidth = "";
        }
      }
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        sizeLive();
        setWidth(w);
      }, 160);
    };
    laidWidth.current = el.clientWidth;
    setWidth(el.clientWidth);
    sizeLive();
    const seen = new ResizeObserver(size);
    seen.observe(el);
    return () => {
      window.clearTimeout(settle);
      seen.disconnect();
    };
  }, [standalone]);
  // The width the pages were last laid out for; the resize's scaling taken
  // off in the frame they're laid out at the new one.
  const laidWidth = useRef(0);
  useLayoutEffect(() => {
    laidWidth.current = width;
    const content = contentRef.current;
    if (content && content.style.minWidth === "0px") {
      content.style.transform = "";
      content.style.minWidth = "";
    }
  }, [width]);

  // What the Pencil's handlers read, kept current.
  const now = useRef({ choice, extra, s, meta, selection, zoom });
  now.current = { choice, extra, s, meta, selection, zoom };

  // Another tool: what was selected isn't any more.
  useEffect(() => {
    if (extra !== "lasso") setSelection(null);
    if (extra !== "text") setEditing(null);
  }, [extra]);

  const edit = useNotebooks((st) => st.edit);
  const getPage = useCallback(
    (page: string) =>
      useNotebooks.getState().pages[pageKey(id, page)] ?? emptyPage(),
    [id],
  );

  // ——— The Pencil ———
  useEffect(() => {
    const scroller = scrollerRef.current;
    const live = liveRef.current;
    const ctx = live?.getContext("2d");
    if (!scroller || !live || !ctx) return;

    type Line = {
      kind: "ink" | "erase" | "lasso" | "text";
      pointerId: number;
      page: string;
      /** The page's box on screen, and the live canvas's, at the start
       *  (nothing scrolls while it's drawn). */
      rect: DOMRect;
      box: DOMRect;
      s: number;
      pts: Point[];
      ahead: Point[];
      tool: Stroke["tool"];
      color: string;
      width: number;
      shape: number[] | null;
      /** The shape as it snapped, its kind, and where the Pencil was then
       *  (moving on from there adjusts it: adjustShape). */
      snapped: {
        kind: ShapeKind;
        base: number[];
        at: [number, number];
      } | null;
      group: string;
      still: { x: number; y: number };
      hold: number | null;
      down: { x: number; y: number };
      moved: boolean;
      /** The eraser: the page as it's being erased (kept when it's
       *  lifted), and its points waiting for the next frame. */
      work: Page | null;
      queue: [number, number][];
      /** The samples taken so far (freshSamples). */
      seen: { t: number; recent: string[] };
    };
    let line: Line | null = null;
    let frame = 0;

    const clearLive = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, live.width, live.height);
    };
    const toPage = (l: Line, x: number, y: number) => [
      (x - l.rect.left) / l.s,
      (y - l.rect.top) / l.s,
    ];
    const paint = () => {
      frame = 0;
      clearLive();
      const l = line;
      if (!l) return;
      const k = dpr();
      ctx.setTransform(
        k * l.s,
        0,
        0,
        k * l.s,
        k * (l.rect.left - l.box.left),
        k * (l.rect.top - l.box.top),
      );
      const tone = now.current.meta?.tone ?? "white";
      if (l.kind === "ink") {
        const pts: Point[] = l.shape
          ? shapePoints(l)
          : l.ahead.length
            ? [...l.pts, ...l.ahead]
            : l.pts;
        ctx.globalAlpha = l.tool === "highlighter" ? HIGHLIGHT_ALPHA : 1;
        ctx.fillStyle = inkOn(l.color, tone);
        ctx.fill(
          outlinePath(
            outline(
              pts,
              { tool: l.tool, width: l.width, shape: Boolean(l.shape) },
              false,
            ),
          ),
        );
        ctx.globalAlpha = 1;
      } else if (l.kind === "lasso" && l.pts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(l.pts[0][0], l.pts[0][1]);
        for (const [x, y] of l.pts) ctx.lineTo(x, y);
        ctx.lineWidth = 1.4 / l.s;
        ctx.setLineDash([5 / l.s, 4 / l.s]);
        ctx.strokeStyle = "#3b82f6";
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (l.kind === "erase" && l.pts.length) {
        const [x, y] = l.pts[l.pts.length - 1];
        ctx.beginPath();
        ctx.arc(x, y, eraserRadius(l.s), 0, Math.PI * 2);
        ctx.lineWidth = 1 / l.s;
        ctx.strokeStyle = tone === "dark" ? "#ffffff99" : "#00000066";
        ctx.stroke();
      }
    };
    const paintSoon = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const shapePoints = (l: Line): Point[] => {
      const p =
        l.pts.reduce((sum, q) => sum + q[2], 0) / Math.max(1, l.pts.length);
      const out: Point[] = [];
      const path = l.shape ?? [];
      for (let i = 0; i + 1 < path.length; i += 2)
        out.push([path[i], path[i + 1], p]);
      return out;
    };
    const eraserRadius = (sc: number) =>
      ERASER_SIZES[now.current.choice.eraser.size] / 2 / sc;

    // The eraser: a frame's points at once, over a copy of the page, drawn
    // onto the page's canvas; the page itself changes when it's lifted (one
    // change, one undo), not at each of the Pencil's 240 samples a second.
    let eraseFrame = 0;
    const eraseNow = () => {
      eraseFrame = 0;
      const l = line;
      if (!l || l.kind !== "erase" || !l.work || !l.queue.length) return;
      const r = eraserRadius(l.s);
      const whole = now.current.choice.eraser.mode === "line";
      let strokes = l.work.strokes;
      let changed = false;
      for (const [x, y] of l.queue) {
        let hit = false;
        const out: Stroke[] = [];
        for (const st of strokes) {
          const [a, b, c, d] = strokeBox(st);
          if (x < a - r || x > c + r || y < b - r || y > d + r) {
            out.push(st);
            continue;
          }
          if (whole) {
            if (touches(st.path, st.width, x, y, r)) hit = true;
            else out.push(st);
            continue;
          }
          const pieces = cutStroke(st, x, y, r);
          if (!pieces) out.push(st);
          else {
            hit = true;
            out.push(...pieces);
          }
        }
        if (hit) {
          strokes = out;
          changed = true;
        }
      }
      l.queue = [];
      if (!changed) return;
      l.work = { ...l.work, strokes };
      const h = handles.current.get(l.page);
      const c = h?.canvas?.getContext("2d");
      if (h && c) {
        drawPage(c, l.work, h.bs, now.current.meta?.tone ?? "white", h.hidden);
        h.drawn = l.work;
      }
    };

    // The Pencil's samples: one kept once it has moved a screen pixel (the
    // hand's tremor below that, kept, made the line lumpy), its pressure
    // evened out over the last few (the width no longer flickers with it).
    const addPoint = (l: Line, e: PointerEvent) => {
      const [x, y] = toPage(l, e.clientX, e.clientY);
      const last = l.pts[l.pts.length - 1];
      // (Lifted, the Pencil says 0: the line ends as pressed.)
      const raw =
        e.pointerType !== "pen"
          ? 0.5
          : e.pressure > 0
            ? clampPressure(e.pressure)
            : (last?.[2] ?? 0.5);
      // Lightly: a quick tap's few samples still reach its pressure.
      const p = last ? last[2] + (raw - last[2]) * 0.6 : raw;
      if (last && Math.hypot(x - last[0], y - last[1]) < 0.6 / l.s) {
        // Still, pressing harder or lighter: the width follows.
        if (l.kind === "ink") last[2] = p;
        return;
      }
      if (l.kind === "erase") {
        // Fast strokes: the points between too, none skipped.
        const r = eraserRadius(l.s);
        if (last) {
          const steps = Math.min(
            40,
            Math.ceil(Math.hypot(x - last[0], y - last[1]) / (r * 0.7)),
          );
          for (let i = 1; i < steps; i++)
            l.queue.push([
              last[0] + ((x - last[0]) * i) / steps,
              last[1] + ((y - last[1]) * i) / steps,
            ]);
        }
        l.queue.push([x, y]);
        if (!eraseFrame) eraseFrame = requestAnimationFrame(eraseNow);
      }
      l.pts.push([x, y, p]);
    };

    const inUi = (t: EventTarget | null) =>
      t instanceof Element && Boolean(t.closest("[data-nb-ui]"));

    const onDown = (e: PointerEvent) => {
      if (line || inUi(e.target)) return;
      const pen = e.pointerType === "pen" || e.pointerType === "mouse";
      const { extra: ex, choice: ch, s: sc, selection: sel } = now.current;
      // Fingers scroll; in the text tool, a finger's tap adds a box too.
      if (!pen && ex !== "text") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const pageEl = (e.target as Element).closest<HTMLElement>(
        "[data-nb-page]",
      );
      const page = pageEl?.dataset.nbPage;
      if (!pageEl || !page || !sc) return;
      if (sel) setSelection(null);
      useIPadPanels.setState({ active: "notebook" });
      const kind: Line["kind"] =
        ex === "lasso"
          ? "lasso"
          : ex === "text"
            ? "text"
            : ch.tool === "eraser"
              ? "erase"
              : "ink";
      const tool = ch.tool === "eraser" ? ch.lastPen : ch.tool;
      line = {
        kind,
        pointerId: e.pointerId,
        page,
        rect: pageEl.getBoundingClientRect(),
        box: live.getBoundingClientRect(),
        s: sc,
        pts: [],
        ahead: [],
        tool,
        color: ch.color[tool],
        width: PENS[tool].sizes[ch.size[tool]],
        shape: null,
        snapped: null,
        group: newId(),
        still: { x: e.clientX, y: e.clientY },
        hold: null,
        down: { x: e.clientX, y: e.clientY },
        moved: false,
        work: kind === "erase" ? getPage(page) : null,
        queue: [],
        seen: { t: e.timeStamp, recent: [`${e.clientX},${e.clientY}`] },
      };
      if (kind === "text") return;
      e.preventDefault();
      try {
        scroller.setPointerCapture(e.pointerId);
      } catch {
        // A pointer already gone.
      }
      // Where the Pencil touched, when its pointer events began a little
      // after its touch did (the line's start isn't lost).
      if (e.pointerType === "pen") {
        const t = performance.now();
        penDownAt = t;
        if (stylus && !stylus.used && t - stylus.at < 250) {
          stylus.used = true;
          const [sx, sy] = toPage(line, stylus.x, stylus.y);
          const [px, py] = toPage(line, e.clientX, e.clientY);
          if (Math.hypot(sx - px, sy - py) > 0.5 / sc)
            line.pts.push([sx, sy, clampPressure(stylus.force)]);
        }
      }
      addPoint(line, e);
      if (kind === "ink") armHold(line);
      paintSoon();
    };

    const armHold = (l: Line) => {
      if (l.hold !== null) window.clearTimeout(l.hold);
      l.hold = window.setTimeout(() => {
        l.hold = null;
        if (line !== l || l.shape) return;
        const flat = flatXY(l.pts);
        const shape = recognizeShape(flat);
        if (shape) {
          l.shape = shape.path;
          const tip = l.pts[l.pts.length - 1];
          l.snapped = {
            kind: shape.kind,
            base: shape.path,
            at: [tip[0], tip[1]],
          };
          l.ahead = [];
          paintSoon();
        }
      }, HOLD_MS);
    };

    const onMove = (e: PointerEvent) => {
      const l = line;
      if (!l || e.pointerId !== l.pointerId) return;
      if (Math.hypot(e.clientX - l.down.x, e.clientY - l.down.y) > 6)
        l.moved = true;
      if (l.kind === "text") return;
      activity(l.kind === "erase" ? "erasing" : "writing", 250);
      // A shape just snapped: the Pencil turns and sizes it as it moves.
      if (l.shape) {
        if (l.snapped) {
          const [x, y] = toPage(l, e.clientX, e.clientY);
          l.shape = adjustShape(l.snapped.kind, l.snapped.base, l.snapped.at, [
            x,
            y,
          ]);
          paintSoon();
        }
        return;
      }
      const samples = e.getCoalescedEvents?.() ?? [];
      for (const ev of freshSamples(samples.length ? samples : [e], l.seen))
        addPoint(l, ev);
      if (l.kind === "ink") {
        // Held still at the end: a shape, soon (a move starts it over).
        if (Math.hypot(e.clientX - l.still.x, e.clientY - l.still.y) > 3) {
          l.still = { x: e.clientX, y: e.clientY };
          armHold(l);
        }
        const predicted =
          (
            e as PointerEvent & { getPredictedEvents?: () => PointerEvent[] }
          ).getPredictedEvents?.() ?? [];
        // One step ahead, no longer than the last real one: further
        // guesses overshot on curves (the line's end swung about the tip).
        const tip = l.pts[l.pts.length - 1];
        const before = l.pts[l.pts.length - 2];
        const guess = predicted[0];
        l.ahead = [];
        if (tip && before && guess) {
          const [x, y] = toPage(l, guess.clientX, guess.clientY);
          const step = Math.hypot(tip[0] - before[0], tip[1] - before[1]);
          const d = Math.hypot(x - tip[0], y - tip[1]);
          const f = d > step && d > 0 ? step / d : 1;
          l.ahead = [
            [tip[0] + (x - tip[0]) * f, tip[1] + (y - tip[1]) * f, tip[2]],
          ];
        }
      }
      paintSoon();
    };

    const onUp = (e: PointerEvent) => {
      const l = line;
      if (!l || e.pointerId !== l.pointerId) return;
      if (l.kind === "erase") eraseNow();
      if (eraseFrame) cancelAnimationFrame(eraseFrame);
      eraseFrame = 0;
      line = null;
      if (l.hold !== null) window.clearTimeout(l.hold);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      const cancelled = e.type === "pointercancel";
      if (l.kind === "text") {
        if (!cancelled && !l.moved) {
          const [x, y] = toPage(l, e.clientX, e.clientY);
          addText(l.page, x, y);
        }
        return;
      }
      if (!cancelled && l.kind !== "erase" && l.kind !== "lasso") {
        addPoint(l, e);
      }
      if (l.kind === "lasso") {
        clearLive();
        const poly = flatXY(l.pts);
        const got = lassoed(getPage(l.page), poly);
        const ids = new Set([...got.strokes, ...got.texts]);
        if (ids.size) setSelection({ page: l.page, ids });
        return;
      }
      if (l.kind === "erase") {
        clearLive();
        if (l.work && l.work !== getPage(l.page)) {
          edit(id, l.page, l.work);
          const h = handles.current.get(l.page);
          if (h) h.drawn = l.work;
        }
        return;
      }
      // A scribble over writing (pen or fountain pen): what's under it is
      // scratched out, the scribble with it, at once (one undo brings it
      // back). On empty paper, or as shading, it's ink as any line is.
      if (!l.shape && l.tool !== "highlighter" && scratchOn()) {
        const page = getPage(l.page);
        const out = scratchedOut(page, flatXY(l.pts), l.width);
        if (out.strokes.length || out.texts.length) {
          const gone = new Set([...out.strokes, ...out.texts]);
          const next = {
            strokes: page.strokes.filter((x) => !gone.has(x.id)),
            texts: page.texts.filter((x) => !gone.has(x.id)),
          };
          edit(id, l.page, next);
          const h = handles.current.get(l.page);
          const c = h?.canvas?.getContext("2d");
          if (h && c) {
            drawPage(
              c,
              next,
              h.bs,
              now.current.meta?.tone ?? "white",
              h.hidden,
            );
            h.drawn = next;
          }
          clearLive();
          return;
        }
      }
      // The line kept, drawn onto its page in the same frame the live one
      // goes.
      const pts = l.shape ? shapePoints(l) : l.pts;
      if (pts.length) {
        const stroke: Stroke = {
          id: newId(),
          tool: l.tool,
          color: l.color,
          width: l.width,
          path: flatXY(pts),
          pressure: pts.map((q) => q[2]),
          ...(l.shape ? { shape: true } : {}),
        };
        const page = getPage(l.page);
        const next = { ...page, strokes: [...page.strokes, stroke] };
        edit(id, l.page, next);
        // Writing at the foot of the last page: the next one is there.
        const order = now.current.meta?.pages ?? [];
        if (
          l.page === order[order.length - 1] &&
          Math.max(...stroke.path.filter((_, i) => i % 2 === 1)) > PAGE_H * 0.82
        )
          useNotebooks.getState().addPage(id);
        const h = handles.current.get(l.page);
        const c = h?.canvas?.getContext("2d");
        if (h && c) {
          const tone = now.current.meta?.tone ?? "white";
          if (stroke.tool === "highlighter") {
            drawPage(c, next, h.bs, tone, h.hidden);
          } else {
            c.setTransform(h.bs, 0, 0, h.bs, 0, 0);
            drawStroke(c, stroke, tone);
          }
          h.drawn = next;
        }
      }
      clearLive();
    };

    const addText = (page: string, x: number, y: number) => {
      const p = getPage(page);
      const box: TextBox = {
        id: newId(),
        x: Math.max(8, Math.min(x - 4, PAGE_W - 120)),
        y: Math.max(8, y - TEXT_SIZE * 0.8),
        w: Math.min(300, PAGE_W - Math.max(8, x - 4) - 16),
        size: TEXT_SIZE,
        color: now.current.choice.color.pen,
        text: "",
      };
      edit(id, page, { ...p, texts: [...p.texts, box] });
      setEditing(box.id);
    };

    // The Pencil doesn't scroll; nothing scrolls while it writes (a palm).
    const isStylus = (t: Touch) =>
      (t as Touch & { touchType?: string }).touchType === "stylus";
    // The Pencil's touch, as touch events have it (see tapDot).
    let stylus: {
      x: number;
      y: number;
      force: number;
      at: number;
      target: EventTarget | null;
      used: boolean;
    } | null = null;
    /** When the Pencil's last pointerdown came. */
    let penDownAt = Number.NEGATIVE_INFINITY;
    const tapDot = (st: NonNullable<typeof stylus>) => {
      const { extra: ex, choice: ch, s: sc } = now.current;
      if (ex || ch.tool === "eraser" || !sc) return;
      const pageEl =
        st.target instanceof Element
          ? st.target.closest<HTMLElement>("[data-nb-page]")
          : null;
      const page = pageEl?.dataset.nbPage;
      if (!pageEl || !page) return;
      const rect = pageEl.getBoundingClientRect();
      const tool = ch.tool;
      const stroke: Stroke = {
        id: newId(),
        tool,
        color: ch.color[tool],
        width: PENS[tool].sizes[ch.size[tool]],
        path: [(st.x - rect.left) / sc, (st.y - rect.top) / sc],
        pressure: [Math.max(0.35, clampPressure(st.force))],
      };
      const cur = getPage(page);
      const next = { ...cur, strokes: [...cur.strokes, stroke] };
      edit(id, page, next);
      const h = handles.current.get(page);
      const c = h?.canvas?.getContext("2d");
      if (h && c) {
        c.setTransform(h.bs, 0, 0, h.bs, 0, 0);
        drawStroke(c, stroke, now.current.meta?.tone ?? "white");
        h.drawn = next;
      }
    };

    // Fingers tapping together, as in GoodNotes: two undo, three redo.
    // A tap: all down within a moment, none moving, all up soon after.
    let tap: {
      at: number;
      most: number;
      starts: Map<number, { x: number; y: number }>;
      moved: boolean;
    } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      if (inUi(e.target)) return;
      const pen = Array.from(e.changedTouches).find(isStylus);
      if (pen) {
        e.preventDefault();
        tap = null;
        stylus = {
          x: pen.clientX,
          y: pen.clientY,
          force: pen.force,
          at: performance.now(),
          target: e.target,
          used: false,
        };
        return;
      }
      const now = performance.now();
      if (!tap || now - tap.at > 200) {
        tap =
          e.touches.length === e.changedTouches.length
            ? { at: now, most: 0, starts: new Map(), moved: false }
            : null;
      }
      if (!tap) return;
      for (const t of Array.from(e.changedTouches))
        tap.starts.set(t.identifier, { x: t.clientX, y: t.clientY });
      tap.most = Math.max(tap.most, e.touches.length);
    };
    // A Pencil stroke from its touch events, when iPadOS sends it no
    // pointer events (it does that for some quick strokes after another:
    // the bowl of a p, the cross of a t went missing). Pointer events are
    // used whenever they come (more samples); this only when they don't.
    let touchLine = false;
    const asPointer = (
      type: string,
      x: number,
      y: number,
      force: number,
      target: EventTarget | null,
    ) =>
      ({
        type,
        clientX: x,
        clientY: y,
        pressure: force || 0.5,
        pointerType: "pen",
        pointerId: -7,
        button: 0,
        target,
        timeStamp: performance.now(),
        preventDefault() {},
      }) as unknown as PointerEvent;
    const onTouchMove = (e: TouchEvent) => {
      const pen = Array.from(e.changedTouches).find(isStylus);
      if (pen && stylus) {
        e.preventDefault();
        const t = performance.now();
        // No pointerdown since it touched, a moment ago: from touches.
        if (
          !line &&
          !touchLine &&
          penDownAt < stylus.at - 100 &&
          t - stylus.at > 30
        ) {
          touchLine = true;
          onDown(
            asPointer(
              "pointerdown",
              stylus.x,
              stylus.y,
              stylus.force,
              stylus.target,
            ),
          );
          if (!line) touchLine = false;
        }
        if (touchLine)
          onMove(
            asPointer("pointermove", pen.clientX, pen.clientY, pen.force, null),
          );
        return;
      }
      if (line && line.kind !== "text") e.preventDefault();
      if (tap) {
        for (const t of Array.from(e.changedTouches)) {
          const s0 = tap.starts.get(t.identifier);
          if (s0 && Math.hypot(t.clientX - s0.x, t.clientY - s0.y) > 12)
            tap.moved = true;
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      // A Pencil tap that came with no pointer events (iPadOS sends none
      // for some quick taps: the dot of an i, a full stop went missing):
      // a dot where it touched.
      const pen = Array.from(e.changedTouches).find(isStylus);
      if (pen && stylus) {
        const st = stylus;
        stylus = null;
        if (touchLine) {
          touchLine = false;
          onUp(asPointer("pointerup", pen.clientX, pen.clientY, 0, null));
          return;
        }
        // A tap: no pointerdown since just before it touched.
        if (penDownAt < st.at - 100 && !line) tapDot(st);
        return;
      }
      if (!tap || e.touches.length) return;
      const t = tap;
      tap = null;
      if (t.moved || performance.now() - t.at > 350 || line) return;
      if (t.most === 2) useNotebooks.getState().undo(id);
      else if (t.most === 3) useNotebooks.getState().redo(id);
    };

    // Pinching: the pages scaled as they are while the fingers move, laid
    // out again at the new size (sharp) when they're lifted.
    let pinch: {
      from: number;
      at: { x: number; y: number };
      k: number;
    } | null = null;
    const content = contentRef.current;
    type Gesture = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      if (line || !content) return;
      const g = e as Gesture;
      const box = content.getBoundingClientRect();
      pinch = {
        from: now.current.zoom,
        at: { x: g.clientX, y: g.clientY },
        k: 1,
      };
      content.style.transformOrigin = `${g.clientX - box.left}px ${g.clientY - box.top}px`;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      activity("notebook pinch");
      if (!pinch || !content) return;
      const z = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, pinch.from * (e as Gesture).scale),
      );
      pinch.k = z / pinch.from;
      content.style.transform = `scale(${pinch.k})`;
    };
    const onGestureEnd = () => {
      if (!pinch || !content) return;
      const { from, at, k } = pinch;
      pinch = null;
      const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, from * k));
      if (Math.abs(to - from) < 0.005) {
        content.style.transform = "";
        return;
      }
      // The point between the fingers stays where it is: which page it's
      // on and where on it, as shown now (stretched).
      const pageEl = document
        .elementFromPoint(at.x, at.y)
        ?.closest<HTMLElement>("[data-nb-page]");
      const r = pageEl?.getBoundingClientRect();
      const box = scroller.getBoundingClientRect();
      zoomAnchor.current = {
        page: pageEl?.dataset.nbPage ?? null,
        u: r ? (at.x - r.left) / r.width : 0,
        v: r ? (at.y - r.top) / r.height : 0,
        at,
        x: scroller.scrollLeft + at.x - box.left,
        y: scroller.scrollTop + at.y - box.top,
        k,
      };
      // The stretch stays until the pages are laid out at the new size (in
      // the same frame: taken off now, they showed a frame at the old size,
      // then jumped).
      setZoom(to);
    };

    // A computer: ⌘ or Ctrl with the wheel zooms, as does a trackpad's
    // pinch (which arrives that way), scaled as it goes and laid out
    // again a moment after it stops, as a pinch is.
    let wheelEnd = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (line || !content) return;
      if (!pinch) {
        const box = content.getBoundingClientRect();
        pinch = {
          from: now.current.zoom,
          at: { x: e.clientX, y: e.clientY },
          k: 1,
        };
        content.style.transformOrigin = `${e.clientX - box.left}px ${e.clientY - box.top}px`;
      }
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const z = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, pinch.from * pinch.k * Math.exp(-step * 0.01)),
      );
      pinch.k = z / pinch.from;
      content.style.transform = `scale(${pinch.k})`;
      window.clearTimeout(wheelEnd);
      wheelEnd = window.setTimeout(onGestureEnd, 160);
    };
    // ⌘Z and ⌘⇧Z (Ctrl on Windows) for the notebook last written in.
    const onAnyDown = (e: PointerEvent) => {
      lastHere.current =
        e.target instanceof Node && scroller.contains(e.target);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!lastHere.current || !(e.metaKey || e.ctrlKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      )
        return;
      const k = e.key.toLowerCase();
      const redo = (k === "z" && e.shiftKey) || (k === "y" && !e.metaKey);
      if (k !== "z" && !redo) return;
      e.preventDefault();
      if (redo) useNotebooks.getState().redo(id);
      else useNotebooks.getState().undo(id);
    };

    // The Apple Pencil's double-tap: the eraser and back, or the pen before.
    const onPencil = (e: Event) => {
      const panels = useIPadPanels.getState();
      if (standalone) {
        if (useNav.getState().section !== "notebooks") return;
      } else if (panels.side !== "notebook" || panels.active !== "notebook")
        return;
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      const c = now.current.choice;
      if (action === "eraser" || action === "previous") {
        setExtra(null);
        setChoice(
          c.tool === "eraser"
            ? { ...c, tool: c.lastPen }
            : { ...c, tool: "eraser", lastPen: c.tool },
        );
      }
    };

    scroller.addEventListener("pointerdown", onDown);
    scroller.addEventListener("pointermove", onMove);
    scroller.addEventListener("pointerup", onUp);
    scroller.addEventListener("pointercancel", onUp);
    scroller.addEventListener("touchstart", onTouchStart, { passive: false });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd);
    scroller.addEventListener("touchcancel", onTouchEnd);
    scroller.addEventListener("gesturestart", onGestureStart, {
      passive: false,
    });
    scroller.addEventListener("gesturechange", onGestureChange, {
      passive: false,
    });
    scroller.addEventListener("gestureend", onGestureEnd);
    if (!IS_IPAD) {
      scroller.addEventListener("wheel", onWheel, { passive: false });
      window.addEventListener("pointerdown", onAnyDown, true);
      window.addEventListener("keydown", onKey);
    }
    window.addEventListener("pencil-double-tap", onPencil);
    window.addEventListener("pencil-squeeze", onPencil);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (eraseFrame) cancelAnimationFrame(eraseFrame);
      scroller.removeEventListener("pointerdown", onDown);
      scroller.removeEventListener("pointermove", onMove);
      scroller.removeEventListener("pointerup", onUp);
      scroller.removeEventListener("pointercancel", onUp);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      scroller.removeEventListener("gesturestart", onGestureStart);
      scroller.removeEventListener("gesturechange", onGestureChange);
      scroller.removeEventListener("gestureend", onGestureEnd);
      scroller.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointerdown", onAnyDown, true);
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(wheelEnd);
      window.removeEventListener("pencil-double-tap", onPencil);
      window.removeEventListener("pencil-squeeze", onPencil);
    };
  }, [id, edit, getPage, setChoice, standalone]);

  // After a pinch: scrolled so the point between the fingers stayed put.
  const zoomAnchor = useRef<{
    page: string | null;
    u: number;
    v: number;
    at: { x: number; y: number };
    x: number;
    y: number;
    k: number;
  } | null>(null);
  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = scrollerRef.current;
    if (!a || !el) return;
    zoomAnchor.current = null;
    const content = contentRef.current;
    if (content) content.style.transform = "";
    const pageEl = a.page
      ? el.querySelector<HTMLElement>(`[data-nb-page="${a.page}"]`)
      : null;
    if (pageEl) {
      const r = pageEl.getBoundingClientRect();
      el.scrollLeft += r.left + a.u * r.width - a.at.x;
      el.scrollTop += r.top + a.v * r.height - a.at.y;
    } else {
      const box = el.getBoundingClientRect();
      el.scrollLeft = a.x * a.k - (a.at.x - box.left);
      el.scrollTop = a.y * a.k - (a.at.y - box.top);
    }
  }, [zoom]);

  const removePage = useNotebooks((st) => st.deletePage);
  const addPage = useNotebooks((st) => st.addPage);

  if (!meta) return null;
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onPointerDownCapture={() =>
        useIPadPanels.setState({ active: "notebook" })
      }
    >
      {header}
      <div className="shrink-0 border-b">
        <InkPalette
          docked
          choice={choice}
          onChange={setChoice}
          onUndo={() => useNotebooks.getState().undo(id)}
          extra={EXTRA}
          extraOn={extra}
          onExtra={(x) => setExtra(x as Extra)}
        />
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollerRef}
          className="nb-scroller absolute inset-0 overflow-auto overscroll-contain"
          style={{ touchAction: "pan-x pan-y", background: deskColor() }}
        >
          <div
            ref={contentRef}
            className="flex flex-col items-center"
            style={{
              width: s ? PAGE_W * s + 2 * PAD : "100%",
              padding: `${PAD}px ${PAD}px 40vh`,
              gap: GAP,
              minWidth: "100%",
            }}
          >
            {s > 0 &&
              pageIds.map((page, i) => (
                <div key={page} className="flex flex-col items-center gap-1.5">
                  <PageView
                    nb={id}
                    page={page}
                    content={allPages[pageKey(id, page)]}
                    meta={meta}
                    s={s}
                    handles={handles.current}
                    scroller={scrollerRef}
                    hidden={
                      selection?.page === page ? selection.ids : undefined
                    }
                    textTool={extra === "text"}
                    editing={editing}
                    onEditing={setEditing}
                  >
                    {selection?.page === page && (
                      <SelectionBox
                        nb={id}
                        page={page}
                        content={allPages[pageKey(id, page)]}
                        ids={selection.ids}
                        s={s}
                        tone={meta.tone}
                        onDone={(ids) =>
                          setSelection(ids ? { page, ids } : null)
                        }
                      />
                    )}
                  </PageView>
                  <div
                    data-nb-ui
                    className="flex items-center gap-3 text-muted-foreground text-xs"
                  >
                    <span>{i + 1}</span>
                    {pageIds.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Delete page ${i + 1}`}
                        title="Delete page"
                        className="flex size-7 items-center justify-center rounded-md"
                        onClick={() => removePage(id, page)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`New page after page ${i + 1}`}
                      title="New page after this one"
                      className="flex size-7 items-center justify-center rounded-md"
                      onClick={() => addPage(id, i)}
                    >
                      <PlusIcon className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
        {/* The line under way, over the pages. */}
        <canvas
          ref={liveRef}
          className="pointer-events-none absolute inset-0 z-10 h-full w-full"
        />
      </div>
    </div>
  );
}

/** One page: its paper, its canvas (while near the screen), its text. */
function PageView({
  nb,
  page,
  content,
  meta,
  s,
  handles,
  scroller,
  hidden,
  textTool,
  editing,
  onEditing,
  children,
}: {
  nb: string;
  page: string;
  content: Page | undefined;
  meta: NotebookMeta;
  s: number;
  handles: Map<string, PageHandle>;
  scroller: React.RefObject<HTMLDivElement | null>;
  hidden: Set<string> | undefined;
  textTool: boolean;
  editing: string | null;
  onEditing: (id: string | null) => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Near the screen: it has a canvas. On it: drawn first (after a resize
  // or a zoom, the pages beside it a moment later).
  const [near, setNear] = useState(false);
  const onScreen = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new IntersectionObserver(
      ([entry]) => setNear(entry.isIntersecting),
      { root: scroller.current, rootMargin: "40% 0px" },
    );
    const shown = new IntersectionObserver(
      ([entry]) => {
        onScreen.current = entry.isIntersecting;
      },
      { root: scroller.current },
    );
    seen.observe(el);
    shown.observe(el);
    return () => {
      seen.disconnect();
      shown.disconnect();
    };
  }, [scroller]);
  // The app theme's paper: drawn again when the theme changes.
  const themeVersion = useThemePaper((st) =>
    meta.tone === "theme" ? st.version : 0,
  );
  const look = `${meta.tone}:${themeVersion}`;

  const bs = Math.min(
    dpr() * s,
    Math.sqrt(MAX_PAGE_PIXELS / (PAGE_W * PAGE_H)),
  );
  useLayoutEffect(() => {
    if (!near) {
      handles.delete(page);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = Math.round(PAGE_W * bs);
    const h = Math.round(PAGE_H * bs);
    // A canvas never drawn yet is sized at once (nothing to keep).
    const fresh = canvas.width === 300 && canvas.height === 150;
    if (fresh) {
      canvas.width = w;
      canvas.height = h;
    }
    const resized = canvas.width !== w || canvas.height !== h;
    const prev = handles.get(page);
    const handle: PageHandle = {
      canvas,
      // Until it's drawn at the new size, strokes added go on at the old.
      bs: resized ? canvas.width / PAGE_W : bs,
      drawn: resized ? null : (prev?.drawn ?? null),
      hidden,
      look,
    };
    handles.set(page, handle);
    const p = content ?? emptyPage();
    // Drawn already, as it was added (the Pencil's lift)?
    if (
      handle.drawn === p &&
      prev?.hidden === hidden &&
      prev?.bs === bs &&
      prev.canvas === canvas &&
      prev.look === look
    )
      return;
    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      drawPage(ctx, p, bs, meta.tone, hidden);
      handle.drawn = p;
    };
    // At a new size (a zoom, the pane resized): drawn again a page a frame,
    // those on the screen first; until then the picture it had is shown
    // stretched (not cleared), so nothing blinks and no frame waits for
    // them all.
    // On the screen: drawn now, in the frame the new size shows (no blurry
    // frame first); the rest a page a frame after.
    if (resized && onScreen.current && drawNowAllowed()) {
      canvas.width = w;
      canvas.height = h;
      handle.bs = bs;
      draw();
      return;
    }
    if (resized) {
      return redrawSoon(onScreen.current ? 0 : 1, () => {
        canvas.width = w;
        canvas.height = h;
        handle.bs = bs;
        // The page as it is now (a stroke may have come meanwhile).
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const now = useNotebooks.getState().pages[pageKey(nb, page)] ?? p;
        drawPage(ctx, now, bs, meta.tone, handle.hidden);
        handle.drawn = now;
      });
    }
    // First drawn (the notebook opened, scrolled near): the page on the
    // screen now, the rest a page a frame, those on the screen first.
    // Drawing every page near at once held opening up to almost a second.
    // A page drawn already that changed (a stroke) is drawn at once.
    if (!prev?.drawn) {
      const box = canvas.getBoundingClientRect();
      const view = scroller.current?.getBoundingClientRect();
      const inView = view
        ? box.bottom > view.top && box.top < view.bottom
        : box.bottom > 0 && box.top < window.innerHeight;
      if (!(inView && drawNowAllowed())) {
        return redrawSoon(inView ? 0 : 1, () => {
          const now = useNotebooks.getState().pages[pageKey(nb, page)] ?? p;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          drawPage(ctx, now, bs, meta.tone, handle.hidden);
          handle.drawn = now;
        });
      }
    }
    draw();
  }, [near, content, bs, meta.tone, hidden, page, handles, look]);
  useEffect(() => () => void handles.delete(page), [handles, page]);

  const paper = paletteOf(meta.tone);
  const style: CSSProperties = useMemo(
    () => ({
      width: PAGE_W * s,
      height: PAGE_H * s,
      backgroundColor: paper.paper,
      backgroundImage: paperBackground(meta.paper, meta.tone),
      backgroundSize: "100% 100%",
    }),
    [s, paper.paper, meta.paper, meta.tone, themeVersion],
  );
  return (
    <div
      ref={ref}
      data-nb-page={page}
      className="relative shrink-0 overflow-hidden rounded-sm shadow-[0_2px_12px_rgba(0,0,0,0.28)] ring-1 ring-black/10 dark:ring-white/10"
      style={style}
    >
      {near && (
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      )}
      {(content?.texts ?? []).map((t) =>
        hidden?.has(t.id) ? null : (
          <TextView
            key={t.id}
            nb={nb}
            page={page}
            box={t}
            s={s}
            tone={meta.tone}
            live={textTool}
            editing={editing === t.id}
            onEditing={onEditing}
          />
        ),
      )}
      {children}
    </div>
  );
}

function TextView({
  nb,
  page,
  box,
  s,
  tone,
  live,
  editing,
  onEditing,
}: {
  nb: string;
  page: string;
  box: TextBox;
  s: number;
  tone: NotebookMeta["tone"];
  live: boolean;
  editing: boolean;
  onEditing: (id: string | null) => void;
}) {
  const style: CSSProperties = {
    left: box.x * s,
    top: box.y * s,
    width: box.w * s,
    fontSize: box.size * s,
    lineHeight: 1.3,
    color: inkOn(box.color, tone),
  };
  const [text, setText] = useState(box.text);
  useEffect(() => setText(box.text), [box.text]);
  // Kept as it's typed (one undo for the whole box); left empty, it goes.
  const save = (value: string) => {
    const st = useNotebooks.getState();
    const p = st.pages[pageKey(nb, page)] ?? emptyPage();
    st.edit(
      nb,
      page,
      {
        ...p,
        texts: p.texts.map((t) =>
          t.id === box.id ? { ...t, text: value } : t,
        ),
      },
      `text-${box.id}`,
    );
  };
  const dropIfEmpty = useCallback(() => {
    const st = useNotebooks.getState();
    const p = st.pages[pageKey(nb, page)] ?? emptyPage();
    if (p.texts.some((t) => t.id === box.id && !t.text.trim()))
      st.edit(
        nb,
        page,
        { ...p, texts: p.texts.filter((t) => t.id !== box.id) },
        `text-${box.id}`,
      );
  }, [nb, page, box.id]);
  useEffect(() => {
    if (editing) return dropIfEmpty;
  }, [editing, dropIfEmpty]);
  if (editing) {
    return (
      <textarea
        data-nb-ui
        // biome-ignore lint/a11y/noAutofocus: a box just placed is typed in
        autoFocus
        value={text}
        rows={Math.max(1, text.split("\n").length)}
        onChange={(e) => {
          setText(e.target.value);
          save(e.target.value);
        }}
        onBlur={() => onEditing(null)}
        className="absolute resize-none overflow-hidden rounded-sm bg-transparent p-0 outline outline-1 outline-primary/50"
        style={{ ...style, fontFamily: "inherit" }}
      />
    );
  }
  return (
    <div
      data-nb-ui={live ? "" : undefined}
      role={live ? "button" : undefined}
      tabIndex={live ? 0 : undefined}
      onClick={live ? () => onEditing(box.id) : undefined}
      className={cn(
        "absolute whitespace-pre-wrap break-words",
        live
          ? "rounded-sm outline-dashed outline-1 outline-primary/30"
          : "pointer-events-none",
      )}
      style={style}
    >
      {box.text}
    </div>
  );
}

/**
 * What the lasso took: drawn in a box of its own over the page (hidden on
 * the page itself), dragged to move it, its corner to size it; and what
 * can be done with it.
 */
function SelectionBox({
  nb,
  page,
  content,
  ids,
  s,
  tone,
  onDone,
}: {
  nb: string;
  page: string;
  content: Page | undefined;
  ids: Set<string>;
  s: number;
  tone: NotebookMeta["tone"];
  onDone: (ids: Set<string> | null) => void;
}) {
  const p = content ?? emptyPage();
  const strokes = p.strokes.filter((st) => ids.has(st.id));
  const texts = p.texts.filter((t) => ids.has(t.id));
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const st of strokes) {
    const [a, c, d, e] = strokeBox(st);
    l = Math.min(l, a);
    t = Math.min(t, c);
    r = Math.max(r, d);
    b = Math.max(b, e);
  }
  for (const x of texts) {
    l = Math.min(l, x.x);
    t = Math.min(t, x.y);
    r = Math.max(r, x.x + x.w);
    b = Math.max(
      b,
      x.y + x.size * 1.3 * Math.max(1, x.text.split("\n").length),
    );
  }
  // Room round it (a thin line's box is easy to miss with a finger).
  const room = 10 / s;
  l -= room;
  t -= room;
  r += room;
  b += room;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const w = Math.max(1, r - l);
  const h = Math.max(1, b - t);
  useLayoutEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const k = dpr() * s;
    c.width = Math.ceil(w * k);
    c.height = Math.ceil(h * k);
    ctx.setTransform(k, 0, 0, k, -l * k, -t * k);
    for (const pass of [true, false])
      for (const st of strokes)
        if ((st.tool === "highlighter") === pass) drawStroke(ctx, st, tone);
  });

  const drag = (e: React.PointerEvent, scaling: boolean) => {
    e.stopPropagation();
    e.preventDefault();
    const el = boxRef.current;
    if (!el) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const from = { x: e.clientX, y: e.clientY };
    let move = { tx: 0, ty: 0, k: 1 };
    const target = e.currentTarget as HTMLElement;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - from.x;
      const dy = ev.clientY - from.y;
      move = scaling
        ? {
            tx: 0,
            ty: 0,
            k: Math.max(
              0.2,
              ((w * s + dx) / (w * s) + (h * s + dy) / (h * s)) / 2,
            ),
          }
        : { tx: dx, ty: dy, k: 1 };
      el.style.transform = `translate(${move.tx}px, ${move.ty}px) scale(${move.k})`;
    };
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      el.style.transform = "";
      if (move.tx === 0 && move.ty === 0 && move.k === 1) return;
      const st = useNotebooks.getState();
      const cur = st.pages[pageKey(nb, page)] ?? emptyPage();
      st.edit(
        nb,
        page,
        moved(cur, ids, {
          k: move.k,
          dx: l * (1 - move.k) + move.tx / s,
          dy: t * (1 - move.k) + move.ty / s,
        }),
      );
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  const change = (f: (p: Page) => Page) => {
    const st = useNotebooks.getState();
    st.edit(nb, page, f(st.pages[pageKey(nb, page)] ?? emptyPage()));
  };
  const recolor = (color: string) =>
    change((cur) => ({
      strokes: cur.strokes.map((x) =>
        ids.has(x.id) && x.tool !== "highlighter" ? { ...x, color } : x,
      ),
      texts: cur.texts.map((x) => (ids.has(x.id) ? { ...x, color } : x)),
    }));
  const remove = () => {
    change((cur) => ({
      strokes: cur.strokes.filter((x) => !ids.has(x.id)),
      texts: cur.texts.filter((x) => !ids.has(x.id)),
    }));
    onDone(null);
  };
  const duplicate = () => {
    const copies = new Set<string>();
    const shift = 14;
    change((cur) => ({
      strokes: [
        ...cur.strokes,
        ...cur.strokes
          .filter((x) => ids.has(x.id))
          .map((x) => {
            const id = newId();
            copies.add(id);
            return { ...x, id, path: x.path.map((n) => n + shift) };
          }),
      ],
      texts: [
        ...cur.texts,
        ...cur.texts
          .filter((x) => ids.has(x.id))
          .map((x) => {
            const id = newId();
            copies.add(id);
            return { ...x, id, x: x.x + shift, y: x.y + shift };
          }),
      ],
    }));
    onDone(copies);
  };
  if (!Number.isFinite(l)) return null;
  const menuAbove = t * s > 56;
  return (
    <>
      <div
        ref={boxRef}
        data-nb-ui
        className="absolute z-10 touch-none rounded-sm border border-primary border-dashed bg-primary/5"
        style={{
          left: l * s,
          top: t * s,
          width: w * s,
          height: h * s,
          transformOrigin: "0 0",
        }}
        onPointerDown={(e) => drag(e, false)}
      >
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
        {texts.map((x) => (
          <div
            key={x.id}
            className="pointer-events-none absolute whitespace-pre-wrap break-words"
            style={{
              left: (x.x - l) * s,
              top: (x.y - t) * s,
              width: x.w * s,
              fontSize: x.size * s,
              lineHeight: 1.3,
              color: inkOn(x.color, tone),
            }}
          >
            {x.text}
          </div>
        ))}
        <div
          role="slider"
          aria-label="Resize"
          aria-valuenow={1}
          tabIndex={-1}
          className="absolute -right-3 -bottom-3 size-6 rounded-full border-2 border-primary bg-background"
          onPointerDown={(e) => drag(e, true)}
        />
      </div>
      <div
        data-nb-ui
        className="absolute z-20 flex items-center gap-0.5 rounded-xl border bg-popover px-1 py-0.5 shadow-lg"
        style={{
          left: Math.max(4, l * s),
          top: menuAbove ? t * s - 50 : b * s + 10,
        }}
      >
        {PENS.pen.colors.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Color ${c}`}
            className="flex size-10 items-center justify-center"
            onClick={() => recolor(c)}
          >
            <span className="size-6 rounded-full" style={{ background: c }} />
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-border" />
        <button
          type="button"
          title="Duplicate"
          aria-label="Duplicate"
          className="flex size-10 items-center justify-center rounded-lg text-muted-foreground"
          onClick={duplicate}
        >
          <CopyIcon className="size-5" />
        </button>
        <button
          type="button"
          title="Delete"
          aria-label="Delete"
          className="flex size-10 items-center justify-center rounded-lg text-muted-foreground"
          onClick={remove}
        >
          <Trash2Icon className="size-5" />
        </button>
      </div>
    </>
  );
}
