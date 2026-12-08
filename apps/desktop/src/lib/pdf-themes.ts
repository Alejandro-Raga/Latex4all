/**
 * Ways to show a PDF page: plain, gentler on the eyes, or dark. Each is a CSS
 * filter over the rendered page; the dark ones invert it, so highlight
 * overlays get the inverse filter to keep their true colours.
 */
export type PdfTheme =
  | "match"
  | "light"
  | "soft"
  | "sepia"
  | "dim"
  | "warm-dark"
  | "dark";

export interface PdfThemeInfo {
  id: PdfTheme;
  label: string;
  /** Filter on the pages, or undefined for none. */
  filter?: string;
  /** Filter that puts overlays (highlights, notes) back to their colours. */
  overlayFilter?: string;
  /** Roughly how a page looks, for the picker: background and text. */
  paper: string;
  ink: string;
  dark: boolean;
  /** Drawn in the app theme's own colors (its background for the paper,
   *  its text for the ink, the greys between), rather than filtered. */
  recolor?: boolean;
}

/**
 * Gentler on the eyes, over any of them: warmer (less blue light), dimmer
 * and softer (black text less stark on a bright page). 0 warmth, 1
 * brightness and 1 contrast leave a page as it is.
 */
export interface PdfComfort {
  warmth: number;
  brightness: number;
  contrast: number;
  /** The light around the pages: below 1 darker than the theme's
   *  background, above 1 lighter (unset: as the theme has it). */
  background?: number;
}

/** The color around the pages, for a Background setting (none at 1). */
export function comfortBackground(
  c: PdfComfort | undefined,
): string | undefined {
  const b = c?.background ?? 1;
  if (Math.abs(b - 1) < 0.005) return undefined;
  return b < 1
    ? `color-mix(in oklab, var(--background) ${Math.round(b * 100)}%, black)`
    : `color-mix(in oklab, var(--background), white ${Math.round(((b - 1) / 0.3) * 70)}%)`;
}

export const PLAIN_COMFORT: PdfComfort = {
  warmth: 0,
  brightness: 1,
  contrast: 1,
  background: 1,
};

/** The comfort settings as a CSS filter (nothing when they're plain). */
export function comfortFilter(c: PdfComfort | undefined): string {
  if (!c) return "";
  const parts: string[] = [];
  if (c.brightness < 0.995) parts.push(`brightness(${c.brightness})`);
  if (c.contrast < 0.995) parts.push(`contrast(${c.contrast})`);
  if (c.warmth > 0.005) {
    parts.push(`sepia(${(c.warmth * 0.55).toFixed(3)})`);
    parts.push(`saturate(${(1 + c.warmth * 0.35).toFixed(3)})`);
  }
  return parts.join(" ");
}

const UNINVERT = "invert(1) hue-rotate(180deg)";

export const PDF_THEMES: PdfThemeInfo[] = [
  {
    id: "match",
    label: "App theme",
    paper: "var(--background)",
    ink: "var(--foreground)",
    dark: false,
    recolor: true,
  },
  {
    id: "light",
    label: "Light",
    paper: "#ffffff",
    ink: "#111111",
    dark: false,
  },
  {
    id: "soft",
    label: "Soft",
    filter: "brightness(0.96) contrast(0.94) sepia(0.08)",
    paper: "#efece6",
    ink: "#1c1b19",
    dark: false,
  },
  {
    id: "sepia",
    label: "Sepia",
    // Black is lifted a little first (invert), or no tint can reach it and
    // the text stays black; then darkened so white paper takes the tint
    // instead of clipping. Ink comes out dark brown, paper a muted
    // parchment (less orange than full saturation, a touch dimmer).
    filter:
      "invert(0.16) brightness(0.89) sepia(1) hue-rotate(-12deg) saturate(0.75)",
    paper: "#f8e2c4",
    ink: "#312b25",
    dark: false,
  },
  {
    id: "dim",
    label: "Dim",
    filter: "invert(0.86) hue-rotate(180deg) contrast(0.9)",
    overlayFilter: UNINVERT,
    paper: "#2d2d2d",
    ink: "#d2d2d2",
    dark: true,
  },
  {
    id: "warm-dark",
    label: "Warm dark",
    filter: "invert(0.88) hue-rotate(180deg) sepia(0.3) contrast(0.9)",
    overlayFilter: UNINVERT,
    paper: "#2e2a24",
    ink: "#dcd2c0",
    dark: true,
  },
  {
    id: "dark",
    label: "Dark",
    filter: UNINVERT,
    overlayFilter: UNINVERT,
    paper: "#000000",
    ink: "#ffffff",
    dark: true,
  },
];

export function pdfTheme(id: PdfTheme | undefined): PdfThemeInfo {
  return PDF_THEMES.find((t) => t.id === id) ?? PDF_THEMES[0];
}

export function isPdfTheme(value: unknown): value is PdfTheme {
  return PDF_THEMES.some((t) => t.id === value);
}
