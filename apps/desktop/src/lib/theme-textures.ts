/**
 * Faint patterns for the themes, on the side columns only: the app's rail
 * and the sidebars. The bars across the top (the window's bar, the pane
 * headers, the ribbon) stay solid, so they read apart from one another, and
 * the page and the PDF stay plain, so nothing sits under what you read.
 * `var(--tex-base)` is the column's own color, for a layer that fades into it.
 */

/** One background layer: an image and, where it tiles, its tile. */
export interface TextureLayer {
  image: string;
  size?: string;
  position?: string;
  repeat?: string;
}

export interface ThemeTexture {
  /** What it is, in a few words, for Settings. */
  label: string;
  /** On the rail and the sidebars. */
  panel: TextureLayer[];
  /** On the window's top bar, for the few whose bar has one. */
  bar?: TextureLayer[];
}

const svg = (body: string, w: number, h: number) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${body}</svg>`,
  )}")`;

const channels = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3));
};

/** Grain: fractal noise in one color, `alpha` at its densest. */
function noise(hex: string, alpha: number, frequency = 0.9): TextureLayer {
  const [r, g, b] = channels(hex);
  const size = 180;
  return {
    image: svg(
      `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${frequency}' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} 0 0 0 ${alpha} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/>`,
      size,
      size,
    ),
    size: `${size}px ${size}px`,
  };
}

/** Wavy lines that tile: each leaves and arrives at the same height and slope. */
function waves(
  hex: string,
  opacity: number,
  [w, h]: [number, number],
  count: number,
  amplitude: number,
  stroke: number,
): TextureLayer {
  const lines = Array.from({ length: count }, (_, i) => {
    const y = ((i + 0.5) * h) / count;
    const a = amplitude * (0.55 + 0.45 * Math.sin(i * 1.7)) * (i % 2 ? -1 : 1);
    return `<path d='M0 ${y} C${w / 4} ${y - a} ${(3 * w) / 4} ${y + a} ${w} ${y}' fill='none' stroke='${hex}' stroke-opacity='${opacity}' stroke-width='${stroke}'/>`;
  }).join("");
  return { image: svg(lines, w, h), size: `${w}px ${h}px` };
}

const grid = (color: string, step: number): TextureLayer[] => [
  {
    image: `linear-gradient(${color} 1px, transparent 1px)`,
    size: `${step}px ${step}px`,
  },
  {
    image: `linear-gradient(90deg, ${color} 1px, transparent 1px)`,
    size: `${step}px ${step}px`,
  },
];

const dots = (
  color: string,
  step: number,
  radius: number,
  at = step / 2,
): TextureLayer => ({
  image: `radial-gradient(circle at ${at}px ${at}px, ${color} ${radius}px, transparent ${radius + 0.5}px)`,
  size: `${step}px ${step}px`,
});

const stripes = (angle: number, color: string, line: number, gap: number) => ({
  image: `repeating-linear-gradient(${angle}deg, ${color} 0 ${line}px, transparent ${line}px ${gap}px)`,
});

const scanLines = (alpha: number): TextureLayer =>
  stripes(0, `rgb(0 0 0 / ${alpha})`, 1, 3);

const weave = (color: string): TextureLayer[] => [
  stripes(0, color, 1, 3),
  stripes(90, color, 1, 3),
];

const glow = (shape: string, color: string, reach = 70): TextureLayer => ({
  image: `radial-gradient(${shape}, ${color}, transparent ${reach}%)`,
  repeat: "no-repeat",
});

/** Sprocket holes along one edge of a film strip. */
const sprockets = (vertical: boolean, at: string): TextureLayer => ({
  image: `repeating-linear-gradient(${vertical ? 180 : 90}deg, rgb(0 0 0 / 0.6) 0 7px, transparent 7px 15px)`,
  size: vertical ? "4px 100%" : "100% 4px",
  position: at,
  repeat: "no-repeat",
});

export const THEME_TEXTURES: Record<string, ThemeTexture> = {
  paper: { label: "Paper grain", panel: [noise("#5a4020", 0.2)] },
  nord: {
    label: "Frost",
    panel: [
      stripes(135, "rgb(236 239 244 / 0.045)", 1, 8),
      noise("#eceff4", 0.03),
    ],
  },
  solarized: {
    label: "Sun rings",
    panel: [
      {
        image:
          "repeating-radial-gradient(circle at 100% 0, rgb(181 137 0 / 0.11) 0 1px, transparent 1px 15px)",
      },
    ],
  },
  "solarized-dark": {
    label: "Sun rings",
    panel: [
      {
        image:
          "repeating-radial-gradient(circle at 100% 0, rgb(42 161 152 / 0.12) 0 1px, transparent 1px 15px)",
      },
    ],
  },
  rose: {
    label: "Linen",
    panel: [...weave("rgb(156 42 92 / 0.035)"), noise("#9c2a5c", 0.06)],
  },
  mint: {
    label: "Pinstripe",
    panel: [stripes(45, "rgb(15 157 106 / 0.09)", 1, 7)],
  },
  dracula: {
    label: "Diamond lattice",
    panel: [
      stripes(45, "rgb(189 147 249 / 0.08)", 1, 13),
      stripes(-45, "rgb(189 147 249 / 0.08)", 1, 13),
    ],
  },
  seventies: {
    label: "Corduroy",
    panel: [
      {
        image:
          "repeating-linear-gradient(90deg, rgb(90 52 25 / 0.06) 0 3px, rgb(255 255 255 / 0.07) 3px 4px, transparent 4px 7px)",
      },
    ],
  },
  park: {
    label: "Contour lines",
    panel: [waves("#266a57", 0.2, [220, 96], 6, 14, 1.2)],
  },
  beige: {
    label: "Case vents",
    panel: [
      {
        image:
          "repeating-linear-gradient(0deg, rgb(0 0 0 / 0.045) 0 2px, rgb(255 255 255 / 0.2) 2px 3px, transparent 3px 7px)",
      },
    ],
  },
  // The Spectrum's screen: pixels in 8×8 cells, a dot at each cell's corner.
  spectrum: {
    label: "Pixel cells",
    panel: [
      dots("rgb(255 255 255 / 0.16)", 8, 0.8, 0.5),
      stripes(0, "rgb(0 0 0 / 0.22)", 1, 2),
    ],
  },
  arcade: {
    label: "Pixel grid",
    panel: [
      ...grid("rgb(0 0 0 / 0.32)", 4),
      glow("ellipse at 50% 0", "rgb(228 32 46 / 0.16)"),
    ],
  },
  gruvbox: {
    label: "Wood grain",
    panel: [waves("#fe8019", 0.09, [260, 44], 7, 5, 1)],
  },
  synthwave: {
    label: "Neon grid",
    panel: [
      // The grid fades out toward the top, like a floor running to the horizon.
      { image: "linear-gradient(var(--tex-base) 0%, transparent 75%)" },
      ...grid("rgb(255 126 219 / 0.14)", 16),
    ],
  },
  phosphor: {
    label: "Scan lines",
    panel: [scanLines(0.3)],
    bar: [scanLines(0.3)],
  },
  amber: {
    label: "Scan lines",
    panel: [scanLines(0.3)],
    bar: [scanLines(0.3)],
  },
  blueprint: {
    label: "Drafting grid",
    panel: [
      ...grid("rgb(124 196 255 / 0.18)", 70),
      ...grid("rgb(124 196 255 / 0.09)", 14),
    ],
  },
  chalkboard: {
    label: "Eraser sweeps",
    panel: [
      waves("#ffffff", 0.045, [180, 64], 3, 10, 5),
      glow("ellipse 90% 22% at 40% 30%", "rgb(255 255 255 / 0.07)", 75),
      glow("ellipse 80% 20% at 60% 70%", "rgb(255 255 255 / 0.055)", 75),
    ],
  },
  library: {
    label: "Leather and gilt",
    panel: [
      {
        image:
          // At the very edge, inside the rail's padding: a button's
          // highlight never covers it.
          "linear-gradient(270deg, transparent 1px, rgb(214 176 92 / 0.5) 1px 2px, transparent 2px 4px, rgb(214 176 92 / 0.5) 4px 5px, transparent 5px)",
      },
      glow("ellipse 120% 70% at 30% 0", "rgb(255 230 190 / 0.06)"),
    ],
  },
  darkroom: {
    label: "Film strip",
    panel: [
      // In the rail's padding, clear of the buttons' highlights.
      sprockets(true, "1px 0"),
      glow("ellipse 110% 60% at 50% 0", "rgb(255 77 58 / 0.12)"),
    ],
    bar: [sprockets(false, "0 2px"), sprockets(false, "0 calc(100% - 2px)")],
  },
  newsprint: { label: "Halftone", panel: [dots("rgb(0 0 0 / 0.09)", 5, 1)] },
  riso: {
    label: "Riso halftone",
    panel: [
      dots("rgb(255 72 176 / 0.14)", 7, 1.6),
      dots("rgb(0 120 191 / 0.09)", 7, 1.2, 5),
    ],
  },
  lcd: { label: "Dot matrix", panel: [dots("rgb(31 45 26 / 0.12)", 3, 0.7)] },
  nautical: { label: "Sailcloth", panel: weave("rgb(19 35 63 / 0.05)") },
  desert: {
    label: "Dunes",
    panel: [
      waves("#c0582f", 0.14, [240, 54], 4, 9, 1.3),
      noise("#7a4a20", 0.1),
    ],
  },
  // Sunset over the water: a glow from the bottom, printed in halftone.
  "ocean-drive": {
    label: "Sunset halftone",
    panel: [
      // The dots only toward the bottom, where the sun sets.
      { image: "linear-gradient(var(--tex-base) 35%, transparent 85%)" },
      dots("rgb(255 95 162 / 0.22)", 6, 1.3),
      {
        image:
          "linear-gradient(to top, rgb(255 138 61 / 0.18), rgb(255 79 154 / 0.1) 30%, transparent 60%)",
      },
    ],
  },
};

/** The layers as CSS declarations, with any layers `after` them. */
export function textureDeclarations(
  layers: TextureLayer[],
  after: TextureLayer[] = [],
): string {
  const all = [...layers, ...after];
  return [
    `background-image: ${all.map((l) => l.image).join(", ")}`,
    `background-size: ${all.map((l) => l.size ?? "auto").join(", ")}`,
    `background-position: ${all.map((l) => l.position ?? "0 0").join(", ")}`,
    `background-repeat: ${all.map((l) => l.repeat ?? "repeat").join(", ")}`,
  ].join("; ");
}
