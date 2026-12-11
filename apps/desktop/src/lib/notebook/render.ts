/**
 * Drawing a notebook's pages: each stroke shaped by its pen as in the
 * reader (ink-tools: Procreate's Technical and Studio pens, the
 * highlighter), on the screen's canvases and as the SVG the vault keeps.
 * The line drawn while the Pencil is down and the line kept are shaped by
 * the same function in the same units, so nothing shifts when it's lifted.
 */
import { create } from "zustand";
import { penOutline } from "@/components/workspace/preview/ink-tools";
import {
  PAGE_H,
  PAGE_W,
  type Page,
  type PaperStyle,
  type PaperTone,
  type Stroke,
} from "./model";

export type Point = [number, number, number];

interface Palette {
  paper: string;
  line: string;
  margin: string;
  /** Dark paper: dark ink is shown light on it. */
  dark: boolean;
  /** The ink dark ink becomes on dark paper. */
  light: string;
}

const FIXED: Record<Exclude<PaperTone, "theme">, Palette> = {
  white: {
    paper: "#ffffff",
    line: "#cfd8e3",
    margin: "#f0b8b8",
    dark: false,
    light: "#ececec",
  },
  cream: {
    paper: "#fbf6e8",
    line: "#ddd2b8",
    margin: "#e9b9a6",
    dark: false,
    light: "#ececec",
  },
  dark: {
    paper: "#1e1f22",
    line: "#3a3c42",
    margin: "#5a3a3a",
    dark: true,
    light: "#ececec",
  },
};

export const TONE_LABELS: Record<PaperTone, string> = {
  theme: "App theme",
  white: "White",
  cream: "Cream",
  dark: "Dark",
};

const hexRgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbHex = (c: number[]) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: string, b: string, t: number) => {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x.map((v, i) => v + (y[i] - v) * t));
};
const luminance = (hex: string) => {
  const [r, g, b] = hexRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

/**
 * The app theme's paper: its background, lines from its text color, the
 * margin from its accent; read from the page's CSS (any color a theme is
 * written in, through a canvas), and again whenever the theme changes.
 */
let themePalette: Palette = FIXED.white;
/** Round the pages: a surface they stand out from, in the app's theme. */
let desk = "#eeeeee";
export const deskColor = () => desk;
export const useThemePaper = create<{ version: number }>(() => ({
  version: 0,
}));
function readThemePalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const hex = (name: string, fallback: string) => {
    if (!ctx) return fallback;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = fallback;
    ctx.fillStyle = style.getPropertyValue(name).trim() || fallback;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return rgbHex([r, g, b]);
  };
  const background = hex("--background", "#ffffff");
  const ink = hex("--foreground", "#111111");
  const accent = hex("--primary", "#e05252");
  const dark = luminance(background) < 0.45;
  // The sheet stands out from the desk round it: on a dark theme, lifted
  // toward its text color, the desk darker; on a light one, the desk a
  // shade below the paper.
  const paper = dark ? mix(background, ink, 0.08) : background;
  desk = dark ? mix(background, "#000000", 0.35) : mix(background, ink, 0.07);
  return {
    paper,
    line: mix(paper, ink, dark ? 0.16 : 0.13),
    margin: mix(paper, accent, 0.35),
    dark,
    light: ink,
  };
}
if (typeof document !== "undefined") {
  const refresh = () => {
    themePalette = readThemePalette();
    useThemePaper.setState((s) => ({ version: s.version + 1 }));
  };
  refresh();
  new MutationObserver(refresh).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-background", "data-theme"],
  });
}

/** A tone's colors (the app theme's as they are now). */
export function paletteOf(tone: PaperTone): Palette {
  return tone === "theme" ? themePalette : (FIXED[tone] ?? FIXED.white);
}

export const PAPER_LABELS: Record<PaperStyle, string> = {
  blank: "Blank",
  lined: "Lined",
  grid: "Grid",
  dotted: "Dotted",
};

/**
 * Ink as it shows on the paper. On dark paper, black and grey ink shows in
 * the paper's light ink; a dark color (the fountain pen's red or blue)
 * keeps its hue, made light enough to read (taking every dark ink for
 * black turned them white).
 */
export function inkOn(color: string, tone: PaperTone): string {
  const p = paletteOf(tone);
  if (!p.dark) return color;
  if (!/^#?[0-9a-f]{6}$/i.test(color)) return color;
  const hex = color.startsWith("#") ? color : `#${color}`;
  const [r, g, b] = hexRgb(hex);
  const grey = Math.max(r, g, b) - Math.min(r, g, b) < 40;
  const lum = luminance(hex);
  if (grey) return lum < 0.35 ? p.light : color;
  return lum < 0.25 ? mix(hex, "#ffffff", 0.3) : color;
}

export const HIGHLIGHT_ALPHA = 0.38;

type Shaping = {
  tool: Stroke["tool"];
  width: number;
  shape?: boolean;
  cut?: [boolean, boolean];
};

/** The stroke's outline (perfect-freehand), in page units. */
export function outline(
  points: Point[],
  s: Shaping,
  last: boolean,
): number[][] {
  return penOutline(points, s.tool, s.width, {
    shape: s.shape,
    cut: s.cut,
    last,
  });
}

/** An outline as a path to fill: through the midpoints, smooth. */
export function outlinePath(o: number[][]): Path2D {
  const p = new Path2D();
  if (o.length < 2) return p;
  p.moveTo(o[0][0], o[0][1]);
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  p.closePath();
  return p;
}

export function outlineSvg(o: number[][]): string {
  if (o.length < 2) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  let d = `M${f(o[0][0])} ${f(o[0][1])}Q`;
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    d += `${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)} `;
  }
  return `${d}Z`;
}

export function strokePoints(s: Stroke): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < s.path.length; i += 2) {
    out.push([s.path[i], s.path[i + 1], s.pressure[i / 2] ?? 0.5]);
  }
  return out;
}

const shapes = new WeakMap<Stroke, Path2D>();
function strokePath(s: Stroke): Path2D {
  let p = shapes.get(s);
  if (!p) {
    p = outlinePath(outline(strokePoints(s), s, true));
    shapes.set(s, p);
  }
  return p;
}

/** One stroke onto a canvas already set to page units. */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  tone: PaperTone,
) {
  ctx.globalAlpha = s.tool === "highlighter" ? HIGHLIGHT_ALPHA : 1;
  ctx.fillStyle = inkOn(s.color, tone);
  ctx.fill(strokePath(s));
  ctx.globalAlpha = 1;
}

/**
 * A page's strokes onto its canvas (`scale` canvas pixels a page unit):
 * the highlighter's under the pens', as on paper. `hidden` are left out
 * (being moved, drawn above).
 */
export function drawPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  scale: number,
  tone: PaperTone,
  hidden?: Set<string>,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  for (const pass of [true, false]) {
    for (const s of page.strokes) {
      if ((s.tool === "highlighter") !== pass || hidden?.has(s.id)) continue;
      drawStroke(ctx, s, tone);
    }
  }
}

/** The paper's lines, as SVG drawn over the page's 595 × 842. */
export function paperLines(style: PaperStyle, tone: PaperTone): string {
  const { line, margin } = paletteOf(tone);
  const parts: string[] = [];
  if (style === "lined") {
    for (let y = 96; y < PAGE_H - 30; y += 24) {
      parts.push(`M0 ${y}H${PAGE_W}`);
    }
    return `<path d="${parts.join("")}" stroke="${line}" stroke-width="0.6" fill="none"/><path d="M64 0V${PAGE_H}" stroke="${margin}" stroke-width="0.8" fill="none"/>`;
  }
  if (style === "grid") {
    for (let y = 21; y < PAGE_H; y += 20) parts.push(`M0 ${y}H${PAGE_W}`);
    for (let x = 17.5; x < PAGE_W; x += 20) parts.push(`M${x} 0V${PAGE_H}`);
    return `<path d="${parts.join("")}" stroke="${line}" stroke-width="0.5" fill="none"/>`;
  }
  if (style === "dotted") {
    const dots: string[] = [];
    for (let y = 21; y < PAGE_H; y += 20)
      for (let x = 17.5; x < PAGE_W; x += 20) dots.push(`M${x} ${y}h0.01`);
    return `<path d="${dots.join("")}" stroke="${line}" stroke-width="1.8" stroke-linecap="round" fill="none"/>`;
  }
  return "";
}

/** The paper as a background (an SVG the size of the page). */
export function paperBackground(style: PaperStyle, tone: PaperTone): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_W} ${PAGE_H}" preserveAspectRatio="none">${paperLines(style, tone)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A page as an SVG for the vault: its paper, ink and text. */
export function pageSvg(
  page: Page,
  style: PaperStyle,
  asTone: PaperTone,
  /** In the app (the shelf): in the app theme's colors, as it's shown. */
  asShown = false,
): string {
  // The vault's copy on white paper (read elsewhere, in other themes).
  const tone = asTone === "theme" && !asShown ? "white" : asTone;
  const ink: string[] = [];
  for (const pass of [true, false]) {
    for (const s of page.strokes) {
      if ((s.tool === "highlighter") !== pass) continue;
      const d = outlineSvg(outline(strokePoints(s), s, true));
      if (!d) continue;
      const alpha =
        s.tool === "highlighter" ? ` fill-opacity="${HIGHLIGHT_ALPHA}"` : "";
      ink.push(`<path d="${d}" fill="${inkOn(s.color, tone)}"${alpha}/>`);
    }
  }
  const texts = page.texts
    .filter((t) => t.text.trim())
    .map(
      (t) =>
        `<foreignObject x="${t.x}" y="${t.y}" width="${t.w}" height="${PAGE_H - t.y}"><div xmlns="http://www.w3.org/1999/xhtml" style="font: ${t.size}px/1.3 -apple-system, Helvetica, sans-serif; color: ${inkOn(t.color, tone)}; white-space: pre-wrap; overflow-wrap: break-word">${esc(t.text)}</div></foreignObject>`,
    );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_W} ${PAGE_H}" width="${PAGE_W}" height="${PAGE_H}"><rect width="100%" height="100%" fill="${paletteOf(tone).paper}"/>${paperLines(style, tone)}${ink.join("")}${texts.join("")}</svg>\n`;
}

/** Whether a page has anything on it. */
export const hasInk = (page: Page | undefined) =>
  Boolean(
    page && (page.strokes.length || page.texts.some((t) => t.text.trim())),
  );
