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
export function useInkChoice(): [InkChoice, (next: InkChoice) => void] {
  const [choice, setChoice] = useState<InkChoice>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "null");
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
        localStorage.setItem(CHOICE_KEY, JSON.stringify(next));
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
  at,
  onAway,
}: {
  choice: InkChoice;
  onChange: (next: InkChoice) => void;
  onDone: () => void;
  onUndo: () => void;
  /** Brought to the Pencil's tip (squeeze, double-tap): there, centred
   *  above it, until a tool is picked or the page is touched. */
  at?: { x: number; y: number };
  onAway?: () => void;
}) {
  const pen = choice.tool === "eraser" ? null : choice.tool;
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
  const width = ref.current?.offsetWidth ?? 560;
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Drawing"
      className={cn(
        "fixed z-40 flex items-center gap-1 rounded-2xl border border-border bg-popover px-2 py-1.5 shadow-xl",
        at
          ? "ring-2 ring-primary/40 transition-[left,top] duration-150"
          : // Above a pane at the bottom of the screen (ipad-side-pane).
            "bottom-[var(--ink-palette-bottom,1.5rem)] left-1/2 -translate-x-1/2",
      )}
      style={
        at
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
          aria-pressed={choice.tool === tool}
          onClick={() =>
            onChange({
              ...choice,
              tool,
              lastPen: tool === "eraser" ? choice.lastPen : tool,
            })
          }
          className={cn(
            "flex size-11 items-center justify-center rounded-xl text-muted-foreground",
            choice.tool === tool && "bg-muted text-foreground",
          )}
        >
          <Icon className="size-5" />
        </button>
      ))}
      {choice.tool === "eraser" && (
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
      <button
        type="button"
        onClick={onDone}
        className="flex h-11 items-center gap-1.5 rounded-xl px-3 font-medium text-sm"
      >
        <CheckIcon className="size-4" />
        Done
      </button>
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
export function inkOptions(tool: InkTool, width: number) {
  switch (tool) {
    case "fountain":
      return {
        size: width * 1.8,
        thinning: 0.66,
        smoothing: 0.62,
        streamline: 0.45,
        simulatePressure: false,
        start: { taper: width * 6, cap: true },
        end: { taper: width * 9, cap: true },
      };
    case "highlighter":
      return {
        size: width,
        thinning: 0,
        smoothing: 0.5,
        streamline: 0.6,
        simulatePressure: false,
        start: { cap: false },
        end: { cap: false },
      };
    default:
      return {
        size: width * 1.7,
        thinning: 0.38,
        smoothing: 0.6,
        streamline: 0.4,
        simulatePressure: false,
        start: { taper: width * 1.5, cap: true },
        end: { taper: width * 2.5, cap: true },
      };
  }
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
