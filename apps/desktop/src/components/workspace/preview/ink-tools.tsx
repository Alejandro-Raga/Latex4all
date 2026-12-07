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
} from "lucide-react";
import { useState } from "react";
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
}

const CHOICE_KEY = "reader-ink-choice";
const FIRST: InkChoice = {
  tool: "pen",
  color: {
    pen: PENS.pen.colors[0],
    fountain: PENS.fountain.colors[0],
    highlighter: PENS.highlighter.colors[0],
  },
  size: { pen: 1, fountain: 1, highlighter: 1 },
};

/** The pen chosen, kept from one reading to the next. */
export function useInkChoice(): [InkChoice, (next: InkChoice) => void] {
  const [choice, setChoice] = useState<InkChoice>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "null");
      return saved?.tool ? { ...FIRST, ...saved } : FIRST;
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
    return { tool: "eraser" as const, color: "#000000", width: 1 };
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
  pressures: d.tool === "fountain" ? d.pressures : undefined,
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
}: {
  choice: InkChoice;
  onChange: (next: InkChoice) => void;
  onDone: () => void;
}) {
  const pen = choice.tool === "eraser" ? null : choice.tool;
  return (
    <div
      role="toolbar"
      aria-label="Drawing"
      className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-border bg-popover px-2 py-1.5 shadow-xl"
    >
      {TOOLS.map(({ tool, label, icon: Icon }) => (
        <button
          key={tool}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={choice.tool === tool}
          onClick={() => onChange({ ...choice, tool })}
          className={cn(
            "flex size-11 items-center justify-center rounded-xl text-muted-foreground",
            choice.tool === tool && "bg-muted text-foreground",
          )}
        >
          <Icon className="size-5" />
        </button>
      ))}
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
        onClick={onDone}
        className="flex h-11 items-center gap-1.5 rounded-xl px-3 font-medium text-sm"
      >
        <CheckIcon className="size-4" />
        Done
      </button>
    </div>
  );
}
