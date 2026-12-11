/**
 * Drawing on a PDF with the Apple Pencil (iPad): the pens, their colors and
 * sizes, the palette to pick them from, and the eraser's arithmetic. The
 * drawings themselves are Zotero ink annotations (zotero-api.ts).
 */
import {
  CheckIcon,
  EraserIcon,
  HighlighterIcon,
  PenLineIcon,
  PenToolIcon,
  Redo2Icon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getStroke, getStrokeOutlinePoints } from "perfect-freehand";
import type { InkTool } from "@/lib/zotero-api";
import { inkBox } from "@/lib/zotero-api";
import { cn } from "@/lib/utils";
import type { PdfAnnotationRect } from "./pdf-viewer";

export type DrawTool = InkTool | "eraser";

/** Each pen: its widths (PDF points, fine to bold) and colors. */
export const PENS: Record<
  InkTool,
  { label: string; sizes: [number, number, number]; colors: string[] }
> = {
  pen: {
    label: "Pen",
    sizes: [0.8, 1.4, 2.4],
    colors: ["#000000", "#2e6fd8", "#e03e3e", "#2f9e44"],
  },
  fountain: {
    label: "Fountain pen",
    sizes: [1.2, 2, 3.2],
    colors: ["#000000", "#1c3f94", "#8b1e1e", "#2f6b3a"],
  },
  highlighter: {
    label: "Highlighter",
    sizes: [8, 12, 18],
    colors: ["#ffd400", "#5fb236", "#2ea8e5", "#ff6666"],
  },
};

/** What's chosen: the tool, and each pen's color and size. */
export interface InkChoice {
  tool: DrawTool;
  color: Record<InkTool, string>;
  size: Record<InkTool, 0 | 1 | 2>;
  /** The eraser: whole lines it touches, or only the part it passes over;
   *  and how wide it is. */
  eraser: { mode: EraserMode; size: 0 | 1 | 2 };
  /** The pen in hand before the eraser (the Pencil's double-tap goes back
   *  to it). */
  lastPen: InkTool;
  /** Each pen's own color (from the system's picker), kept when one of
   *  its set colors is picked, to go back to. */
  custom?: Partial<Record<InkTool, string>>;
}

export type EraserMode = "line" | "part";

/** The eraser's width on screen, fine to wide (pixels across). */
export const ERASER_SIZES = [14, 26, 44] as const;

const CHOICE_KEY = "reader-ink-choice";
const FIRST: InkChoice = {
  tool: "pen",
  color: {
    pen: PENS.pen.colors[0],
    fountain: PENS.fountain.colors[0],
    highlighter: PENS.highlighter.colors[0],
  },
  size: { pen: 1, fountain: 1, highlighter: 1 },
  eraser: { mode: "line", size: 1 },
  lastPen: "pen",
};

/** The pen chosen, kept from one reading to the next. */
export function useInkChoice(
  key = CHOICE_KEY,
): [InkChoice, (next: InkChoice) => void] {
  const [choice, setChoice] = useState<InkChoice>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      return saved?.tool
        ? { ...FIRST, ...saved, eraser: { ...FIRST.eraser, ...saved.eraser } }
        : FIRST;
    } catch {
      return FIRST;
    }
  });
  return [
    choice,
    (next) => {
      setChoice(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // For this session.
      }
    },
  ];
}

/** What the viewer draws with for a choice. */
export function drawingFor(choice: InkChoice) {
  if (choice.tool === "eraser") {
    // Its width on screen, whatever the zoom.
    return {
      tool: "eraser" as const,
      color: "#000000",
      width: ERASER_SIZES[choice.eraser.size],
    };
  }
  const tool = choice.tool;
  return {
    tool,
    color: choice.color[tool],
    width: PENS[tool].sizes[choice.size[tool]],
  };
}

/** Strokes drawn on one page with one pen, as one drawing to save. */
export interface InkDraft {
  pageIndex: number;
  pageHeight: number;
  paths: number[][];
  pressures: number[][];
  color: string;
  width: number;
  tool: InkTool;
}

export const inkAnnotation = (key: string, d: InkDraft): PdfAnnotationRect => ({
  key,
  type: "ink",
  pageIndex: d.pageIndex,
  rects: [inkBox(d.paths)],
  paths: d.paths,
  width: d.width,
  color: d.color,
  tool: d.tool,
  pressures: d.pressures,
});

/** How far a point is from a segment. */
function toSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len
    ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len))
    : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether the eraser at a point touches a stroke (its line's width too). */
export function touches(
  path: number[],
  width: number,
  x: number,
  y: number,
  radius: number,
): boolean {
  const reach = radius + width / 2;
  if (path.length === 2) return Math.hypot(path[0] - x, path[1] - y) <= reach;
  for (let i = 0; i + 3 < path.length; i += 2) {
    if (
      toSegment(x, y, path[i], path[i + 1], path[i + 2], path[i + 3]) <= reach
    )
      return true;
  }
  return false;
}

/**
 * A drawing with only what the eraser passed over taken out: a line it
 * crosses is cut there into the pieces either side (the points within its
 * reach go). Null if it touched nothing.
 */
export function erasePart(
  a: { paths?: number[][]; pressures?: number[][]; width?: number },
  x: number,
  y: number,
  radius: number,
): { paths: number[][]; pressures?: number[][] } | null {
  const reach = radius + (a.width ?? 2) / 2;
  let touched = false;
  const paths: number[][] = [];
  const pressures: number[][] = [];
  (a.paths ?? []).forEach((path, pi) => {
    const p = a.pressures?.[pi];
    let piece: number[] = [];
    let piecePressure: number[] = [];
    const end = () => {
      if (piece.length >= 4) {
        paths.push(piece);
        pressures.push(piecePressure);
      }
      piece = [];
      piecePressure = [];
    };
    for (let i = 0; i + 1 < path.length; i += 2) {
      if (Math.hypot(path[i] - x, path[i + 1] - y) <= reach) {
        touched = true;
        end();
      } else {
        piece.push(path[i], path[i + 1]);
        piecePressure.push(p?.[i / 2] ?? 0.5);
      }
    }
    end();
  });
  if (!touched) return null;
  return { paths, pressures: a.pressures ? pressures : undefined };
}

/**
 * A drawing with the strokes the eraser touched taken out (whole strokes,
 * as the Notes app's object eraser): null if none was touched.
 */
export function erase(
  a: { paths?: number[][]; pressures?: number[][]; width?: number },
  x: number,
  y: number,
  radius: number,
): { paths: number[][]; pressures?: number[][] } | null {
  const paths = a.paths ?? [];
  const keep = paths.map((p) => !touches(p, a.width ?? 2, x, y, radius));
  if (keep.every(Boolean)) return null;
  return {
    paths: paths.filter((_, i) => keep[i]),
    pressures: a.pressures?.filter((_, i) => keep[i]),
  };
}

const TOOLS: { tool: DrawTool; label: string; icon: typeof PenLineIcon }[] = [
  { tool: "pen", label: "Pen", icon: PenLineIcon },
  { tool: "fountain", label: "Fountain pen", icon: PenToolIcon },
  { tool: "highlighter", label: "Highlighter", icon: HighlighterIcon },
  { tool: "eraser", label: "Eraser", icon: EraserIcon },
];

/**
 * The drawing palette, floating at the bottom of the reader: the pens and
 * the eraser, then the chosen pen's colors and sizes, and Done. Sized for a
 * finger.
 */
export function InkPalette({
  choice,
  onChange,
  onDone,
  onUndo,
  onRedo,
  at,
  onAway,
  docked,
  extra,
  extraOn,
  onExtra,
}: {
  choice: InkChoice;
  onChange: (next: InkChoice) => void;
  onDone?: () => void;
  onUndo: () => void;
  onRedo?: () => void;
  /** In a toolbar of its own (a notebook's), rather than floating. */
  docked?: boolean;
  /** Tools of its own after the pens (a notebook's lasso, text), and the
   *  one in hand (the pens then aren't). */
  extra?: { id: string; label: string; icon: typeof PenLineIcon }[];
  extraOn?: string | null;
  onExtra?: (id: string | null) => void;
  /** Brought to the Pencil's tip (squeeze, double-tap): there, centred
   *  above it, until a tool is picked or the page is touched. */
  at?: { x: number; y: number };
  onAway?: () => void;
}) {
  const pen = choice.tool === "eraser" || extraOn ? null : choice.tool;
  const ref = useRef<HTMLDivElement>(null);
  // Back to its place below once the page is touched again.
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onAway?.();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [at, onAway]);
  // The room it takes at the bottom, for what sits there too (Back to
  // Planner, Back, page colors) to stand above it. None while floating.
  useEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    if (at || !el || docked) {
      root.style.removeProperty("--ink-palette-room");
      return;
    }
    const room = () =>
      root.style.setProperty("--ink-palette-room", `${el.offsetHeight + 20}px`);
    room();
    const seen = new ResizeObserver(room);
    seen.observe(el);
    return () => {
      seen.disconnect();
      root.style.removeProperty("--ink-palette-room");
    };
  }, [at, docked]);
  const width = ref.current?.offsetWidth ?? 560;
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Drawing"
      data-floating={at ? "" : undefined}
      data-ink-docked={docked ? "" : undefined}
      className={cn(
        docked
          ? "flex flex-nowrap items-center gap-0.5 overflow-x-auto px-1.5 py-1"
          : "fixed z-40 flex items-center gap-1 rounded-2xl border border-border bg-popover px-2 py-1.5 shadow-xl",
        docked
          ? ""
          : at
            ? "ring-2 ring-primary/40 transition-[left,top] duration-150"
            : // Above a pane at the bottom of the screen (ipad-side-pane).
              "bottom-[var(--ink-palette-bottom,1.5rem)] left-1/2 -translate-x-1/2",
      )}
      style={
        at && !docked
          ? {
              left: Math.max(
                8,
                Math.min(at.x - width / 2, window.innerWidth - width - 8),
              ),
              top: Math.max(8, Math.min(at.y - 80, window.innerHeight - 72)),
            }
          : undefined
      }
    >
      {TOOLS.map(({ tool, label, icon: Icon }) => (
        <button
          key={tool}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={!extraOn && choice.tool === tool}
          onClick={() => {
            onExtra?.(null);
            onChange({
              ...choice,
              tool,
              lastPen: tool === "eraser" ? choice.lastPen : tool,
            });
          }}
          className={cn(
            "flex size-11 items-center justify-center rounded-xl text-muted-foreground",
            !extraOn && choice.tool === tool && "bg-muted text-foreground",
          )}
        >
          <Icon className="size-5" />
        </button>
      ))}
      {extra?.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={extraOn === id}
          onClick={() => onExtra?.(extraOn === id ? null : id)}
          className={cn(
            "flex size-11 items-center justify-center rounded-xl text-muted-foreground",
            extraOn === id && "bg-muted text-foreground",
          )}
        >
          <Icon className="size-5" />
        </button>
      ))}
      {choice.tool === "eraser" && !extraOn && (
        <>
          <span className="mx-1 h-7 w-px bg-border" />
          {(
            [
              ["line", "Whole line"],
              ["part", "Part"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={choice.eraser.mode === mode}
              onClick={() =>
                onChange({ ...choice, eraser: { ...choice.eraser, mode } })
              }
              className={cn(
                "flex h-11 items-center rounded-xl px-3 text-sm",
                choice.eraser.mode === mode
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {label}
            </button>
          ))}
          <span className="mx-1 h-7 w-px bg-border" />
          {([0, 1, 2] as const).map((i) => (
            <button
              key={i}
              type="button"
              title={["Fine", "Medium", "Wide"][i]}
              aria-label={`Eraser ${["fine", "medium", "wide"][i]}`}
              aria-pressed={choice.eraser.size === i}
              onClick={() =>
                onChange({ ...choice, eraser: { ...choice.eraser, size: i } })
              }
              className={cn(
                "flex size-11 items-center justify-center rounded-xl",
                choice.eraser.size === i && "bg-muted",
              )}
            >
              <span
                className="rounded-full border-2 border-foreground/70"
                style={{ width: 8 + i * 7, height: 8 + i * 7 }}
              />
            </button>
          ))}
        </>
      )}
      {pen && (
        <>
          <span className="mx-1 h-7 w-px bg-border" />
          {PENS[pen].colors.map((hex) => (
            <button
              key={hex}
              type="button"
              title="Color"
              aria-label={`Color ${hex}`}
              aria-pressed={choice.color[pen] === hex}
              onClick={() =>
                onChange({ ...choice, color: { ...choice.color, [pen]: hex } })
              }
              className="flex size-11 items-center justify-center"
            >
              <span
                className={cn(
                  "size-7 rounded-full ring-offset-2 ring-offset-popover",
                  choice.color[pen] === hex && "ring-2 ring-ring",
                )}
                style={{ backgroundColor: hex }}
              />
            </button>
          ))}
          {/* The pen's own color: kept in its swatch when a set one is
              picked (a tap brings it back); a tap while it's in use opens
              the system's picker to change it. */}
          <CustomColor pen={pen} choice={choice} onChange={onChange} />
          <span className="mx-1 h-7 w-px bg-border" />
          {([0, 1, 2] as const).map((i) => (
            <button
              key={i}
              type="button"
              title={["Fine", "Medium", "Bold"][i]}
              aria-label={["Fine", "Medium", "Bold"][i]}
              aria-pressed={choice.size[pen] === i}
              onClick={() =>
                onChange({ ...choice, size: { ...choice.size, [pen]: i } })
              }
              className={cn(
                "flex size-11 items-center justify-center rounded-xl",
                choice.size[pen] === i && "bg-muted",
              )}
            >
              <span
                className="rounded-full bg-foreground"
                style={{ width: 6 + i * 6, height: 6 + i * 6 }}
              />
            </button>
          ))}
        </>
      )}
      {!docked && <span className="mx-1 h-7 w-px bg-border" />}
      {!docked && (
        <button
          type="button"
          title="Undo"
          aria-label="Undo"
          onClick={onUndo}
          className="flex size-11 items-center justify-center rounded-xl text-muted-foreground"
        >
          <Undo2Icon className="size-5" />
        </button>
      )}
      {onRedo && !docked && (
        <button
          type="button"
          title="Redo"
          aria-label="Redo"
          onClick={onRedo}
          className="flex size-11 items-center justify-center rounded-xl text-muted-foreground"
        >
          <Redo2Icon className="size-5" />
        </button>
      )}
      {onDone && (
        <button
          type="button"
          onClick={onDone}
          className="flex h-11 items-center gap-1.5 rounded-xl px-3 font-medium text-sm"
        >
          <CheckIcon className="size-4" />
          Done
        </button>
      )}
    </div>
  );
}

/**
 * How each pen's line takes shape (perfect-freehand): its width follows the
 * Pencil's pressure and speed, smoothed, and a fountain pen's thins to a
 * point at its ends, as ink from a nib does. A highlighter is an even band.
 * Sizes are in the drawing's own units (PDF points on a page, pixels on
 * screen while it's drawn).
 */
/**
 * The pens as two Procreate brushes are set, their Brush Studio values read
 * from the brush files: the Pen as Inking › Technical Pen, the fountain pen
 * as Inking › Studio Pen. Size follows pressure fully, along the brush's
 * pressure curve (through its middle point: light pressure already gives
 * most of the width); StreamLine; the Apple Pencil taper at each end (its
 * length, how thin it gets, how sharp the tip is).
 */
const BRUSHES = {
  pen: {
    curve: [0.370281, 0.637051],
    streamline: 0,
    taperStart: 0.166,
    taperEnd: 0.226,
    taperSize: 0.6,
    tipSharpness: 0.233,
    /** The width at full pressure, a share of the pen's size. */
    full: 1.6,
    /** The narrowest it goes, a share of full (a ballpoint's steadiness:
     *  written lightly, small letters came out spidery and uneven). */
    floor: 0.55,
  },
  fountain: {
    curve: [0.289169, 0.552224],
    streamline: 0.378,
    taperStart: 0.25,
    taperEnd: 0.25,
    taperSize: 0.363,
    tipSharpness: 0.622,
    full: 2.9,
  },
} as const;

/** A pressure curve through (0, 0), its middle point and (1, 1). */
function pressureCurve([x, y]: readonly number[]) {
  const power = Math.log(y) / Math.log(x);
  return (p: number) => Math.max(0, Math.min(1, p)) ** power;
}

/** A taper's width along it (0 at the tip, 1 where the line is full). */
function taperEasing(amount: number, sharpness: number) {
  const k = 0.6 + 1.6 * sharpness;
  return (t: number) => 1 - amount + amount * Math.max(0, t) ** k;
}

export function inkOptions(tool: InkTool, width: number) {
  if (tool === "highlighter") {
    return {
      size: width,
      thinning: 0,
      smoothing: 0.5,
      streamline: 0.6,
      simulatePressure: false,
      start: { cap: false },
      end: { cap: false },
    };
  }
  const brush = tool === "fountain" ? BRUSHES.fountain : BRUSHES.pen;
  const full = width * brush.full;
  return {
    // Its radius is size × the curve at full thinning: half the full width.
    size: full / 2,
    thinning: 1,
    easing:
      "floor" in brush
        ? (p: number) =>
            brush.floor + (1 - brush.floor) * pressureCurve(brush.curve)(p)
        : pressureCurve(brush.curve),
    smoothing: 0.5,
    // Procreate's StreamLine 0 is the Pencil as it went; a touch here
    // still evens out its samples. (The line's chop was samples taken
    // twice, freshSamples; more streamline only made it lag and blunted
    // dots.)
    streamline: 0.1 + brush.streamline * 0.75,
    simulatePressure: false,
    start: {
      taper: brush.taperStart * full * 10,
      easing: taperEasing(brush.taperSize, brush.tipSharpness),
      cap: true,
    },
    end: {
      taper: brush.taperEnd * full * 10,
      easing: taperEasing(brush.taperSize, brush.tipSharpness),
      cap: true,
    },
  };
}

/**
 * The Pencil's samples not already taken: WebKit's getCoalescedEvents on
 * the iPad hands back samples an earlier event gave too, and taken again
 * the line went back over itself (choppy). By time; samples timed alike,
 * by where they are (one of the last few is the same one).
 */
export function freshSamples(
  events: PointerEvent[],
  seen: { t: number; recent: string[] },
): PointerEvent[] {
  const out: PointerEvent[] = [];
  for (const ev of events) {
    const at = `${ev.clientX},${ev.clientY}`;
    if (ev.timeStamp < seen.t) continue;
    if (ev.timeStamp === seen.t && seen.recent.includes(at)) continue;
    seen.t = ev.timeStamp;
    seen.recent.push(at);
    if (seen.recent.length > 24) seen.recent.shift();
    out.push(ev);
  }
  return out;
}

/**
 * A line's points with the samples taken twice left out (a point the same
 * as one of the last few before it): lines drawn before freshSamples went
 * back over themselves, and are drawn as they were meant.
 */
export function withoutRepeats(
  pts: [number, number, number][],
): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const p of pts) {
    let repeat = false;
    for (let j = out.length - 1; j >= 0 && j >= out.length - 16; j--) {
      if (
        Math.abs(out[j][0] - p[0]) < 1e-6 &&
        Math.abs(out[j][1] - p[1]) < 1e-6
      ) {
        repeat = true;
        break;
      }
    }
    if (!repeat) out.push(p);
  }
  return out;
}

/**
 * A line's points with the jitter under a pixel taken out: each averaged
 * with its neighbours along the line (a Gaussian, `sigma` wide, in the
 * line's own units), less near its ends, its first and last points kept.
 * The Pencil's positions come in steps of a pixel; joined as they are, a
 * thin pen's line showed every step. Nothing is added after the tip, so
 * the line doesn't lag behind it.
 */
export function denoised(
  pts: [number, number, number][],
  sigma = 1.3,
): [number, number, number][] {
  const n = pts.length;
  if (n < 3) return pts;
  const arc = new Float64Array(n);
  for (let i = 1; i < n; i++)
    arc[i] =
      arc[i - 1] +
      Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const total = arc[n - 1];
  const out: [number, number, number][] = [pts[0]];
  for (let i = 1; i < n - 1; i++) {
    // At least as wide as the samples are apart here (sparse samples, a
    // quick stroke, still reach their neighbours).
    const spacing = (arc[i + 1] - arc[i - 1]) / 2;
    const sg = Math.min(
      Math.max(sigma, spacing * 0.5),
      arc[i] / 2,
      (total - arc[i]) / 2,
    );
    if (sg <= 0.01) {
      out.push(pts[i]);
      continue;
    }
    let wx = 0;
    let wy = 0;
    let w = 0;
    for (let j = i; j >= 0 && arc[i] - arc[j] <= 3 * sg; j--) {
      const d = arc[i] - arc[j];
      const k = Math.exp((-d * d) / (2 * sg * sg));
      wx += pts[j][0] * k;
      wy += pts[j][1] * k;
      w += k;
    }
    for (let j = i + 1; j < n && arc[j] - arc[i] <= 3 * sg; j++) {
      const d = arc[j] - arc[i];
      const k = Math.exp((-d * d) / (2 * sg * sg));
      wx += pts[j][0] * k;
      wy += pts[j][1] * k;
      w += k;
    }
    out.push([wx / w, wy / w, pts[i][2]]);
  }
  out.push(pts[n - 1]);
  return out;
}

/**
 * A line's points with a smooth curve run through them (Catmull-Rom),
 * points added about every `step` along it: the Pencil's samples joined
 * straight left a quick stroke a polygon, its corners showing. The
 * pressure between two samples goes from one to the other.
 */
export function smoothed(
  pts: [number, number, number][],
  step = 1.2,
): [number, number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number, number][] = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const n = Math.min(
      24,
      Math.floor(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step),
    );
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (j: 0 | 1) =>
        0.5 *
        (2 * p1[j] +
          (p2[j] - p0[j]) * t +
          (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 +
          (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3);
      out.push([at(0), at(1), p1[2] + (p2[2] - p1[2]) * t]);
    }
    out.push(p2);
  }
  return out;
}

/**
 * The Pencil's pressure as a line starts: it reports a light touch for its
 * first few samples whatever the hand does (0.05–0.1, rising), which drew
 * every stroke's start as a hairline (an o that didn't close). Over its
 * first couple of units the line takes the pressure it reaches there.
 */
export function steadyStart(
  pts: [number, number, number][],
  reach = 2.5,
): [number, number, number][] {
  if (pts.length < 3) return pts;
  let along = 0;
  let k = 0;
  while (k + 1 < pts.length && along < reach) {
    along += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
    k++;
  }
  const at = pts[k][2];
  return pts.map((p, i) => (i < k && p[2] < at ? [p[0], p[1], at] : p));
}

/** How much larger a line is shaped than it's drawn (see outlineOf). */
const MAGNIFY = 4;

type Shaped = Parameters<typeof getStrokeOutlinePoints>[1] & {
  streamline?: number;
};

/**
 * A line's outline, perfect-freehand's way, without two things it does
 * that suit lines drawn in screen pixels but not a page's units (a pen
 * there is about 3 wide, a small letter's loop 20 round): it leaves out a
 * line's first points until the line is a pen's width long (a small
 * circle began with a straight chord, and didn't close), and it rounds
 * off the outline's last 3 units. Its points are made here with none left
 * out, and the outline is shaped four times larger, then brought back.
 */
function outlineOf(
  pts: [number, number, number][],
  o: Shaped,
  last: boolean,
): number[][] {
  if (pts.length < 3) return getStroke(pts, { ...o, last });
  const k = MAGNIFY;
  const t = 0.15 + (1 - (o.streamline ?? 0.5)) * 0.85;
  type P = {
    point: number[];
    pressure: number;
    vector: number[];
    distance: number;
    runningLength: number;
  };
  const first: P = {
    point: [pts[0][0] * k, pts[0][1] * k],
    pressure: pts[0][2],
    vector: [1, 1],
    distance: 0,
    runningLength: 0,
  };
  const points: P[] = [first];
  let prev = first;
  let running = 0;
  for (let i = 1; i < pts.length; i++) {
    const rx = pts[i][0] * k;
    const ry = pts[i][1] * k;
    const end = last && i === pts.length - 1;
    const x = end ? rx : prev.point[0] + (rx - prev.point[0]) * t;
    const y = end ? ry : prev.point[1] + (ry - prev.point[1]) * t;
    const dx = prev.point[0] - x;
    const dy = prev.point[1] - y;
    const d = Math.hypot(dx, dy);
    if (d === 0) continue;
    running += d;
    prev = {
      point: [x, y],
      pressure: pts[i][2],
      vector: [dx / d, dy / d],
      distance: d,
      runningLength: running,
    };
    points.push(prev);
  }
  if (points.length < 2) return getStroke(pts, { ...o, last });
  first.vector = points[1].vector;
  const grow = (end: Shaped["start"]) =>
    end && typeof end.taper === "number"
      ? { ...end, taper: end.taper * k }
      : end;
  const outline = getStrokeOutlinePoints(points as never, {
    ...o,
    size: (o.size ?? 16) * k,
    start: grow(o.start),
    end: grow(o.end),
    last,
  });
  return outline.map(([x, y]) => [x / k, y / k]);
}

/**
 * A line's outline (perfect-freehand), from its points [x, y, pressure]:
 * evened out and curved through its samples, shaped by its pen. A tap, or
 * a line hardly longer than the pen is wide (the point of an i, a full
 * stop), is a round dot as firm as it was pressed; a short line's tapered
 * ends are no longer than a third of it each (tapers as long as a word's
 * stroke left short ones a faint wisp). A shape is even, round at its
 * ends; a cut end (the eraser's) blunt.
 */
export function penOutline(
  points: [number, number, number][],
  tool: InkTool,
  width: number,
  how: { shape?: boolean; cut?: [boolean, boolean]; last?: boolean } = {},
): number[][] {
  const last = how.last ?? true;
  let pts = how.shape
    ? points
    : steadyStart(
        smoothed(denoised(withoutRepeats(points), 0.45 + width * 0.15)),
      );
  const o = inkOptions(tool, width);
  if (tool === "highlighter" || !("taper" in o.start) || !("taper" in o.end))
    return outlineOf(pts, o, last);
  const blunt = { cap: true };
  let length = 0;
  for (let i = 1; i < pts.length; i++)
    length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (!how.shape && length < o.size * 3) {
    const firm = Math.max(...pts.map((q) => q[2]));
    pts = pts.map(([x, y]) => [x, y, firm]);
    return outlineOf(pts, { ...o, start: blunt, end: blunt }, last);
  }
  return outlineOf(
    pts,
    {
      ...o,
      start:
        how.shape || how.cut?.[0]
          ? blunt
          : { ...o.start, taper: Math.min(o.start.taper ?? 0, length * 0.12) },
      end:
        how.shape || how.cut?.[1]
          ? blunt
          : { ...o.end, taper: Math.min(o.end.taper ?? 0, length * 0.22) },
    },
    last,
  );
}

/** A line's outline as SVG path data, from its points [x, y, pressure]. */
export function inkOutline(
  points: [number, number, number][],
  tool: InkTool,
  width: number,
): string {
  const outline = penOutline(points, tool, width);
  if (outline.length < 2) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  // Through the midpoints between the outline's points: smooth, as drawn.
  let d = `M${f(outline[0][0])} ${f(outline[0][1])}Q`;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d += `${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)} `;
  }
  return `${d}Z`;
}

/**
 * A stroke kept on a page ([x1, y1, x2, y2, …], origin bottom left) with
 * its points' pressures, as points for its outline, top down.
 */
export function strokePoints(
  path: number[],
  pressures: number[] | undefined,
  pageHeight: number,
): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i + 1 < path.length; i += 2) {
    // An older drawing's pressure (a share of the width) reads as 0–1 too;
    // one without (Zotero's own) draws evenly.
    const p = pressures?.[i / 2];
    out.push([
      path[i],
      pageHeight - path[i + 1],
      p === undefined ? 0.5 : Math.min(1, Math.max(0.05, p)),
    ]);
  }
  return out;
}

function CustomColor({
  pen,
  choice,
  onChange,
}: {
  pen: InkTool;
  choice: InkChoice;
  onChange: (next: InkChoice) => void;
}) {
  const own =
    choice.custom?.[pen] ??
    (PENS[pen].colors.includes(choice.color[pen])
      ? undefined
      : choice.color[pen]);
  const inUse = Boolean(own) && choice.color[pen] === own;
  const set = (hex: string) =>
    onChange({
      ...choice,
      color: { ...choice.color, [pen]: hex },
      custom: { ...choice.custom, [pen]: hex },
    });
  return (
    <label
      title={own ? "Your color (tap again to change it)" : "Another color"}
      className="relative flex size-11 cursor-pointer items-center justify-center"
    >
      <span
        className={cn(
          "size-7 rounded-full ring-offset-2 ring-offset-popover",
          inUse && "ring-2 ring-ring",
        )}
        style={{
          background:
            own ??
            "conic-gradient(#e03e3e, #ffd400, #2f9e44, #2ea8e5, #7c4dff, #e03e3e)",
        }}
      />
      <input
        type="color"
        aria-label={own ? "Change your color" : "Another color"}
        value={own ?? choice.color[pen]}
        onChange={(e) => set(e.target.value)}
        // Not in use yet: the tap picks it, the picker isn't opened.
        onClick={(e) => {
          if (own && !inUse) {
            e.preventDefault();
            set(own);
          }
        }}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
    </label>
  );
}
