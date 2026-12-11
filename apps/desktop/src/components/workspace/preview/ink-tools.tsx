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
import { getStroke } from "perfect-freehand";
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
      className={cn(
        docked
          ? "flex flex-wrap items-center gap-0.5 px-1.5 py-1"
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
          {/* Any color: the system's own picker. */}
          <label
            title="Another color"
            className="relative flex size-11 cursor-pointer items-center justify-center"
          >
            <span
              className={cn(
                "size-7 rounded-full ring-offset-2 ring-offset-popover",
                !PENS[pen].colors.includes(choice.color[pen]) &&
                  "ring-2 ring-ring",
              )}
              style={{
                background: PENS[pen].colors.includes(choice.color[pen])
                  ? "conic-gradient(#e03e3e, #ffd400, #2f9e44, #2ea8e5, #7c4dff, #e03e3e)"
                  : choice.color[pen],
              }}
            />
            <input
              type="color"
              aria-label="Another color"
              value={choice.color[pen]}
              onChange={(e) =>
                onChange({
                  ...choice,
                  color: { ...choice.color, [pen]: e.target.value },
                })
              }
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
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
      <span className="mx-1 h-7 w-px bg-border" />
      <button
        type="button"
        title="Undo"
        aria-label="Undo"
        onClick={onUndo}
        className="flex size-11 items-center justify-center rounded-xl text-muted-foreground"
      >
        <Undo2Icon className="size-5" />
      </button>
      {onRedo && (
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
    full: 2.4,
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
    easing: pressureCurve(brush.curve),
    smoothing: 0.5,
    // Procreate's StreamLine 0 is the Pencil as it went; a touch here
    // still evens out its samples.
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

/** A line's outline as SVG path data, from its points [x, y, pressure]. */
export function inkOutline(
  points: [number, number, number][],
  tool: InkTool,
  width: number,
): string {
  const outline = getStroke(points, inkOptions(tool, width));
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
