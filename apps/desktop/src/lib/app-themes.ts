import { THEME_TEXTURES, textureDeclarations } from "./theme-textures";

/**
 * The app's color themes. Each is a class on <html>. The first six have hand
 * tuned variables in globals.css; the rest (and a custom one) are described by
 * four colors, from which every UI color is blended (see themeStyles).
 */
export interface ThemeColors {
  /** Page and editor background. */
  bg: string;
  /** Sidebar and panels. */
  surface: string;
  /** Text. */
  fg: string;
  /** Buttons, selection, links. */
  accent: string;
  /** Pane headers, tabs and the ribbon; blended from the others if unset. */
  frame?: string;
}

/**
 * The rest of a theme's colors: a second accent for highlights, and the
 * editor's syntax colors.
 */
export interface ThemePalette {
  accent2: string;
  /** \commands, \begin and \end. */
  command: string;
  /** Environment names, labels, links. */
  env: string;
  /** Literal arguments, verbatim, code. */
  string: string;
  /** Math. */
  math: string;
  number: string;
  comment: string;
  /** \section and friends. */
  heading: string;
}

export interface AppTheme {
  id: string;
  label: string;
  dark: boolean;
  colors: ThemeColors;
  palette: ThemePalette;
  /** Colored bands along the top of the window, like a badge on a case. */
  stripes?: string[];
  /** The top bar's own color, where the default (a deep shade) won't do. */
  bar?: string;
  /** The Gradient background's colors, where its stripes' won't do. */
  wash?: string[];
  /** Text that glows faintly, as on a CRT. */
  glow?: boolean;
  /** Styled in globals.css rather than blended from `colors`. */
  handTuned?: boolean;
  group: "Classic" | "Colorful" | "Retro" | "Thematic";
}

export const CUSTOM_THEME = "custom";

type Def = [
  id: string,
  label: string,
  group: AppTheme["group"],
  colors: [
    bg: string,
    surface: string,
    fg: string,
    accent: string,
    frame?: string,
  ],
  palette: [
    accent2: string,
    command: string,
    env: string,
    string: string,
    math: string,
    number: string,
    comment: string,
    heading: string,
  ],
  extra?: Partial<AppTheme>,
];

const HAND_TUNED = new Set(["light", "paper", "sky", "dark", "dim", "nord"]);

// biome-ignore format: one theme per row reads as a table.
const DEFS: Def[] = [
  // Classic, hand tuned in globals.css.
  ["light", "Light", "Classic", ["#ffffff", "#fafafa", "#171717", "#171717"],
    ["#2563eb", "#0550ae", "#8250df", "#0a6e62", "#116329", "#953800", "#6e7781", "#b3261e"]],
  ["paper", "Paper", "Classic", ["#f8f3e8", "#f1e9d8", "#3b2f22", "#6b4f2e"],
    ["#a4572a", "#8f4a1c", "#5b6b2e", "#2f6f6a", "#7a3e6b", "#a8551e", "#9c8b73", "#6b3a1a"]],
  ["sky", "Sky", "Classic", ["#f6f9fd", "#edf2f9", "#1f2a3d", "#2563eb"],
    ["#0ea5e9", "#1d4ed8", "#7c3aed", "#0f766e", "#be185d", "#c2410c", "#7d8aa0", "#1e3a8a"]],
  ["dark", "Dark", "Classic", ["#0a0a0a", "#171717", "#fafafa", "#e5e5e5"],
    ["#60a5fa", "#79c0ff", "#d2a8ff", "#a5d6ff", "#7ee787", "#f2cc60", "#8b949e", "#ffa657"]],
  ["dim", "Dim", "Classic", ["#26282c", "#2d3034", "#e1e3e6", "#d7d9dd"],
    ["#8ab4f8", "#8ab4f8", "#c3a6f5", "#9fd3c7", "#a8d68a", "#f0b37e", "#7d8590", "#e8c07d"]],
  ["nord", "Nord", "Classic", ["#2e3440", "#2a303b", "#eceff4", "#88c0d0"],
    ["#b48ead", "#81a1c1", "#88c0d0", "#a3be8c", "#b48ead", "#d08770", "#6f7b94", "#ebcb8b"]],

  // Colorful.
  ["solarized", "Solarized", "Colorful", ["#fdf6e3", "#eee8d5", "#3b4d56", "#268bd2"],
    ["#d33682", "#268bd2", "#6c7c00", "#1f857d", "#d33682", "#cb4b16", "#93a1a1", "#957100"]],
  ["rose", "Rosé", "Colorful", ["#fff5f7", "#fbe1e9", "#4a2b35", "#d6457a"],
    ["#7c4dff", "#c2185b", "#7c4dff", "#0e8a7a", "#c85a12", "#b8336a", "#b3959d", "#9c2a5c"]],
  ["mint", "Mint", "Colorful", ["#f1fbf5", "#d9f1e3", "#1f3b2c", "#0f9d6a"],
    ["#f0604d", "#0b7d55", "#2563a8", "#b45309", "#d9485f", "#7c3aed", "#86a393", "#0b6e4f"]],
  ["solarized-dark", "Solarized Dark", "Colorful", ["#002b36", "#073642", "#b8c4c4", "#2aa198", "#00212b"],
    ["#d33682", "#268bd2", "#859900", "#2aa198", "#d33682", "#cb4b16", "#5d7a82", "#b58900"]],
  ["dracula", "Dracula", "Colorful", ["#282a36", "#21222c", "#f8f8f2", "#bd93f9", "#191a21"],
    ["#ff79c6", "#ff79c6", "#8be9fd", "#f1fa8c", "#50fa7b", "#bd93f9", "#6272a4", "#ffb86c"]],

  // Retro: the colors of old machines, logos and posters, used sparingly.
  ["seventies", "Seventies", "Retro", ["#fbf0dc", "#f1d9b5", "#4a2c17", "#d9622b"],
    ["#2f7a6e", "#c4501d", "#6f7f1f", "#1f7a72", "#b07317", "#a33a2b", "#a88b6a", "#8a3b12"],
    { stripes: ["#e8a33d", "#d9622b", "#a33a2b", "#5a3419"] }],
  ["park", "Park", "Retro", ["#f7ecd8", "#ecdcbc", "#23302a", "#266a57"],
    ["#cd5733", "#266a57", "#376597", "#9b593f", "#cd5733", "#802729", "#999275", "#1f304a"],
    { stripes: ["#266a57", "#8cbeb1", "#e8c533", "#cd5733"] }],
  ["beige", "Beige", "Retro", ["#f4efe2", "#e7dfca", "#2d2a26", "#009ddc"],
    ["#f5821f", "#0a82b8", "#963d97", "#3f8f2a", "#e03a3e", "#b85f10", "#a39c8a", "#963d97"],
    { stripes: ["#61bb46", "#fdb827", "#f5821f", "#e03a3e", "#963d97", "#009ddc"] }],
  ["spectrum", "Spectrum", "Retro", ["#171717", "#0f0f0f", "#e6e6e6", "#00aeef", "#000000"],
    ["#f7d117", "#00aeef", "#4cb748", "#f7d117", "#ff5ad0", "#ff6b5e", "#7a7a7a", "#ed1c24"],
    { stripes: ["#ed1c24", "#f7d117", "#4cb748", "#00aeef"] }],
  ["arcade", "Arcade", "Retro", ["#1b1613", "#261d17", "#efe6d8", "#e4202e", "#120e0c"],
    ["#e08a3c", "#ff5a4e", "#f0a24a", "#e8c872", "#9cc3d5", "#f07b3f", "#8a7a6a", "#ff7a6e"],
    { stripes: ["#e4202e", "#e08a3c", "#8a5a36"] }],
  ["gruvbox", "Gruvbox", "Retro", ["#282828", "#32302f", "#ebdbb2", "#fe8019", "#1d2021"],
    ["#b8bb26", "#fb4934", "#fabd2f", "#b8bb26", "#83a598", "#d3869b", "#928374", "#8ec07c"]],
  ["synthwave", "Synthwave", "Retro", ["#262335", "#1e1a2b", "#f5e9ff", "#ff7edb", "#171520"],
    ["#36f9f6", "#fede5d", "#36f9f6", "#ff8b39", "#72f1b8", "#f97e72", "#848bbd", "#ff7edb"],
    { stripes: ["#fede5d", "#ff8b39", "#ff7edb", "#36f9f6"] }],
  // Monochrome monitors: every color a shade of the one phosphor, brighter
  // for what matters and dimmer for what doesn't, the text glowing faintly.
  ["phosphor", "Phosphor", "Retro", ["#06120a", "#0a1b0f", "#8cf59a", "#39ff14", "#030a05"],
    ["#b6ff9c", "#39ff14", "#6fdc7a", "#c4ffbf", "#9dff6a", "#d8ffd2", "#3d7a46", "#5dff4a"],
    { stripes: ["#5dff4a", "#2fbf2a", "#1c7a1f"], bar: "#0f2a14", glow: true }],
  ["amber", "Amber CRT", "Retro", ["#120b02", "#1c1306", "#ffbf3d", "#ffb000", "#0b0601"],
    ["#ffd77a", "#ffb000", "#e69a1a", "#ffe2a3", "#ffc94d", "#fff0c9", "#8a5d14", "#ffc23a"],
    { stripes: ["#ffcc4d", "#e09400", "#9a6200"], bar: "#2a1a05", glow: true }],

  // Thematic: a place or a craft, in its own colors.
  ["blueprint", "Blueprint", "Thematic", ["#0f2a4a", "#12345a", "#e8f1fb", "#7cc4ff", "#0b2140"],
    ["#ffd166", "#9fd3ff", "#ffd166", "#b8f2e6", "#ffadad", "#fdffb6", "#7f9fc4", "#ffffff"],
    { stripes: ["#e8f1fb", "#7cc4ff", "#3f7fbf"], bar: "#1d4a7a" }],
  ["chalkboard", "Chalkboard", "Thematic", ["#24332b", "#2b3d33", "#eef0e6", "#f6e27f", "#1c2822"],
    ["#f4a6b8", "#f6e27f", "#9fd8f0", "#c8f0a8", "#f4a6b8", "#ffc48a", "#8aa293", "#ffffff"],
    { stripes: ["#f6e27f", "#f4a6b8", "#9fd8f0", "#eef0e6"], bar: "#5a4130" }],
  // Its sidebar in the brown of a leather binding, apart from the green.
  ["library", "Library", "Thematic", ["#1f2620", "#3a2a1e", "#efe6d2", "#c9a14a", "#171d18"],
    ["#d9826b", "#d9b35e", "#a8c49a", "#e3c99a", "#d98c74", "#c9a0dc", "#86937f", "#f0d58a"],
    { stripes: ["#8a3324", "#c9a14a", "#3f6b48"], bar: "#3b2418" }],
  ["darkroom", "Darkroom", "Thematic", ["#140606", "#1d0909", "#ffb3a7", "#ff4d3a", "#0d0303"],
    ["#ff8a70", "#ff5a45", "#ff9e8a", "#ffd0c4", "#ff7a5c", "#ffe1d8", "#a8473c", "#ff6a50"],
    { stripes: ["#ff4d3a", "#b3261e", "#6b1510"], bar: "#2a0b08", glow: true }],
  ["newsprint", "Newsprint", "Thematic", ["#f2f0ea", "#e6e3da", "#1a1a1a", "#c8102e"],
    ["#1f4e79", "#1f4e79", "#6b3fa0", "#2e6b3a", "#b3261e", "#8a5a00", "#8c877c", "#111111"],
    { stripes: ["#1a1a1a", "#c8102e"], wash: ["#c9bfa4", "#8c877c", "#1f4e79"] }],
  ["riso", "Riso", "Thematic", ["#f7f3ec", "#efe7da", "#232323", "#d6336c"],
    ["#0078bf", "#c2185b", "#0067a3", "#00757c", "#7a4fb3", "#b4501a", "#9a9288", "#d6336c"],
    { stripes: ["#ff48b0", "#00a95c", "#0078bf", "#ffe800"] }],
  ["bauhaus", "Bauhaus", "Thematic", ["#f4efe4", "#e9e2d2", "#1b1b1b", "#d62828"],
    ["#1d4e9e", "#1d4e9e", "#d62828", "#2a7a3a", "#7a3fa0", "#a65500", "#948c7c", "#d62828"],
    { stripes: ["#d62828", "#f2c12e", "#1d4e9e", "#1b1b1b"] }],
  ["lcd", "Handheld LCD", "Thematic", ["#c4cfa1", "#b4c08e", "#1f2d1a", "#3e5a2b", "#a7b382"],
    ["#4f2f6f", "#2f4a1c", "#3d5a26", "#24391a", "#5a2f4f", "#34521f", "#5f7045", "#1b2a14"],
    { stripes: ["#8b2f6f", "#3a3f8f"] }],
  ["nautical", "Nautical", "Thematic", ["#f5f1e6", "#e8e0cc", "#13233f", "#1d3e6e"],
    ["#c0392b", "#1d3e6e", "#b03a2e", "#23716c", "#7d3c98", "#9a5f0a", "#8f8a7a", "#1d3e6e"],
    { stripes: ["#13233f", "#f5f1e6", "#c0392b"] }],
  ["desert", "Desert", "Thematic", ["#f6ece0", "#ecdcc6", "#3a2418", "#c0582f"],
    ["#2f7f86", "#a84422", "#2a6f76", "#5f6d22", "#9b3b6a", "#a15c0f", "#a58e78", "#7a2f14"],
    { stripes: ["#e3a857", "#c0582f", "#2f7f86"] }],
  // A beach town at dusk, after the GTA VI trailers: night water, hot pink
  // neon, a sunset of orange and violet along the top bar.
  ["ocean-drive", "Ocean Drive", "Thematic", ["#11202f", "#162b3e", "#fff0f3", "#ff4f9a", "#0b1622"],
    ["#36e2d4", "#ff5fa2", "#36e2d4", "#ffd27a", "#ff9f5a", "#c792ff", "#7193a8", "#ffb347"],
    { stripes: ["#ffcf5a", "#ff8a3d", "#ff4f9a", "#b44dff"], bar: "#0a1520" }],
];

export const APP_THEMES: AppTheme[] = DEFS.map(
  ([id, label, group, [bg, surface, fg, accent, frame], p, extra]) => ({
    id,
    label,
    group,
    dark: isDarkColor(bg),
    colors: { bg, surface, fg, accent, ...(frame ? { frame } : {}) },
    palette: {
      accent2: p[0],
      command: p[1],
      env: p[2],
      string: p[3],
      math: p[4],
      number: p[5],
      comment: p[6],
      heading: p[7],
    },
    ...(HAND_TUNED.has(id) ? { handTuned: true } : {}),
    ...extra,
  }),
);

export const THEME_IDS = [...APP_THEMES.map((t) => t.id), CUSTOM_THEME];

export const DEFAULT_CUSTOM_COLORS: ThemeColors = {
  bg: "#fdfaf3",
  surface: "#f1ece0",
  fg: "#2b2a28",
  accent: "#7c5cff",
};

/** Relative luminance (0 black … 1 white) of a #rrggbb color. */
export function luminance(hex: string): number {
  const m = hex
    .replace("#", "")
    .match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 1;
  const [r, g, b] = m.slice(1).map((h) => {
    const c = Number.parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isDarkColor(hex: string) {
  return luminance(hex) < 0.2;
}

/** Text color that reads on top of `hex`. */
export const readableOn = (hex: string) =>
  luminance(hex) > 0.45 ? "#111111" : "#ffffff";

let customColors: ThemeColors = DEFAULT_CUSTOM_COLORS;

/** The custom theme's colors, as the app last applied them. */
export function setCustomThemeColors(colors: ThemeColors) {
  customColors = colors;
}

/** A striped theme's Gradient colors (start, middle, end); null for the
 *  others, whose wash is their chart colors. */
export function themeWashColors(id: string): [string, string, string] | null {
  const t = APP_THEMES.find((x) => x.id === id);
  const c = t?.wash ?? t?.stripes;
  if (!c?.length) return null;
  return [c[0], c[Math.round((c.length - 1) / 2)], c[c.length - 1]];
}

/** Whether a next-themes resolved theme is one of the dark ones. */
export function isDarkTheme(resolved: string | undefined): boolean {
  if (resolved === CUSTOM_THEME) return isDarkColor(customColors.bg);
  return APP_THEMES.find((t) => t.id === resolved)?.dark ?? false;
}

/** The four base colors as the CSS variables the blended themes read. */
export function themeVariables(c: ThemeColors): Record<string, string> {
  return {
    "--t-bg": c.bg,
    "--t-surface": c.surface,
    "--t-fg": c.fg,
    "--t-accent": c.accent,
    "--t-on-accent": readableOn(c.accent),
    ...(c.frame ? { "--t-frame": c.frame } : {}),
  };
}

const SYNTAX_KEYS = [
  "command",
  "env",
  "string",
  "math",
  "number",
  "comment",
  "heading",
] as const;

function paletteVariables(p: ThemePalette): string {
  return [
    `--t-accent2: ${p.accent2};`,
    ...SYNTAX_KEYS.map((k) => `--syn-${k}: ${p[k]};`),
  ].join(" ");
}

function stripesRule(t: AppTheme): string {
  if (!t.stripes) return "";
  const n = t.stripes.length;
  const bands = t.stripes
    .map((c, i) => `${c} ${(i * 100) / n}% ${((i + 1) * 100) / n}%`)
    .join(", ");
  // The Gradient background washes a striped theme in its own bands'
  // colors, faintly, one after another across the window (a wash from its
  // syntax colors turned Beige blue). Its frame is its own surface a shade
  // deeper, not tinted with its accent (Beige's blue made its frame blue).
  const { surface, fg } = t.colors;
  // Softer on dark themes, softest on a CRT: its one phosphor floods.
  const strength = t.glow ? 9 : t.dark ? 15 : 16;
  const colors = t.wash ?? t.stripes;
  const last = Math.max(1, colors.length - 1);
  const stops = colors
    .map(
      (c, i) =>
        `color-mix(in oklab, ${c} ${strength}%, transparent) ${Math.round((i * 100) / last)}%`,
    )
    .join(", ");
  // A frame of the theme's own, where it has one: its surface a shade deeper
  // came out the page's shade on the near-black themes, and the rails beside
  // the page ran into it.
  const frame =
    t.colors.frame ??
    `color-mix(in oklab, ${surface} ${t.dark ? 78 : 93}%, ${t.dark ? "#000" : fg})`;
  const wash = `html.${t.id} { --frame-wash: linear-gradient(135deg, ${stops}); --t-frame: ${frame}; }`;
  // Under the wash, on dark themes the header rows lift and the bar above
  // them darkens, so the bar, the headers and the ribbon stay apart.
  const shades = t.dark
    ? "--deep: var(--foreground); --header-tint: 6%; --bar-ink: black; --bar-tint: 30%;"
    : "--header-tint: 5%; --bar-tint: 18%;";
  const flat = `html.${t.id}[data-background="gradient"] { ${shades} }`;
  // The bar across the top of the window: one solid color, a deep shade of
  // the theme's own (apart from the panels below it), with its bands at
  // the right end, slanted steeply (60°) as on old computers' cases (the
  // Spectrum's rainbow). Over the gradient background's wash, which paints every
  // frame-colored bar.
  const base =
    t.bar ??
    (t.dark
      ? `color-mix(in oklab, ${t.colors.bg} 55%, #000)`
      : `color-mix(in oklab, ${fg} 90%, ${surface})`);
  // Each band about as wide as the bar is tall, so the ribbon reads at a glance.
  const width = n * 22;
  const bar = `html.${t.id} .app-titlebar { position: relative; overflow: hidden; background-color: ${base} !important; background-image: none !important; }`;
  const ribbon = `html.${t.id} .app-titlebar::after { content: ""; position: absolute; top: 0; bottom: 0; right: 64px; width: ${width}px; transform: skewX(-30deg); background: linear-gradient(90deg, ${bands}); pointer-events: none; }`;
  // The iPad has no bar across the top: the bands sit at the top of the
  // menu on the left instead: a slanted badge in a strip of its own above
  // the menu's first row, never over it.
  const badge = `html.ipad.${t.id} .app-rail { position: relative; padding-top: 18px; } html.ipad.${t.id} .app-rail::before { content: ""; position: absolute; top: 5px; left: 50%; width: min(${n * 13}px, calc(100% - 14px)); height: 11px; transform: translateX(-50%) skewX(-30deg); background: linear-gradient(90deg, ${bands}); pointer-events: none; }`;
  // A CRT's glow: the text a little soft with its own light.
  const glow = t.glow
    ? `html.${t.id} body { text-shadow: 0 0 3px color-mix(in oklab, ${t.colors.accent} 35%, transparent); }`
    : "";
  return `${wash} ${flat} ${bar} ${ribbon} ${badge} ${glow}`;
}

/**
 * A theme's texture on the rail and the sidebars, under Settings → Texture.
 * Over the Gradient background, the pattern sits on the wash.
 */
function textureRule(t: AppTheme): string {
  const tex = THEME_TEXTURES[t.id];
  if (!tex) return "";
  const on = `html.${t.id}[data-texture="on"]`;
  const columns = ":is(.bg-sidebar, .app-rail, .dock-rail):not(.no-texture)";
  const washed = `${on}[data-background="gradient"] ${columns}:not(:is(.inset-card, .inset-panel) *)`;
  const attachment = [...tex.panel.map(() => "scroll"), "fixed"].join(", ");
  const rules = [
    `${on} ${columns} { ${textureDeclarations(tex.panel)}; }`,
    `${washed} { ${textureDeclarations(tex.panel, [{ image: "var(--frame-wash)" }])}; background-attachment: ${attachment}; }`,
  ];
  if (tex.bar) {
    // The striped themes' bar clears its image with !important.
    const bar = textureDeclarations(tex.bar).split("; ").join(" !important; ");
    rules.push(`${on} .app-titlebar { ${bar} !important; }`);
  }
  return rules.join("\n");
}

/**
 * CSS for the themes: every theme's palette and stripes, each blended theme's
 * four colors, and one rule turning those four into every color the UI uses.
 * A custom theme's palette is turned from its accent around the color wheel.
 */
export function themeStyles(): string {
  const blended = APP_THEMES.filter((t) => !t.handTuned);
  const classes = [...blended.map((t) => `.${t.id}`), `.${CUSTOM_THEME}`].join(
    ", ",
  );
  const light = APP_THEMES[0];
  const perTheme = APP_THEMES.map((t) => {
    const vars = t.handTuned
      ? ""
      : `${Object.entries(themeVariables(t.colors))
          .map(([k, v]) => `${k}: ${v};`)
          .join(" ")} `;
    return `.${t.id} { ${vars}${paletteVariables(t.palette)} }`;
  }).join("\n");
  const stripes = APP_THEMES.map(stripesRule).filter(Boolean).join("\n");
  const textures = APP_THEMES.map(textureRule).filter(Boolean).join("\n");
  const mix = (a: string, pa: number, b: string) =>
    `color-mix(in oklab, var(${a}) ${pa}%, var(${b}))`;
  const turn = (deg: number) =>
    `oklch(from var(--t-accent) var(--syn-l) max(c, 0.12) calc(h + ${deg}))`;
  return `:root { ${paletteVariables(light.palette)} --syn-bracket: color-mix(in oklab, var(--foreground) 55%, var(--background)); }
${perTheme}
${stripes}
${textures}
.${CUSTOM_THEME} {
  --syn-l: 0.5;
  --t-accent2: ${turn(150)};
  --syn-command: ${turn(0)};
  --syn-env: ${turn(70)};
  --syn-string: ${turn(150)};
  --syn-math: ${turn(-70)};
  --syn-number: ${turn(210)};
  --syn-comment: ${mix("--t-fg", 45, "--t-bg")};
  --syn-heading: ${turn(110)};
}
.${CUSTOM_THEME}.theme-dark { --syn-l: 0.8; }
:is(${classes}).theme-dark {
  --frame: var(--t-frame, color-mix(in oklab, color-mix(in oklab, var(--t-surface) 70%, black) 86%, var(--t-accent)));
  --destructive: color-mix(in oklab, oklch(0.72 0.15 24) 82%, var(--t-fg));
  --divider: ${mix("--frame", 82, "--t-fg")};
}
${classes} {
  --background: var(--t-bg);
  --foreground: var(--t-fg);
  --t-tint: ${mix("--t-fg", 70, "--t-accent")};
  --card: ${mix("--t-bg", 94, "--t-tint")};
  --card-foreground: var(--t-fg);
  --popover: ${mix("--t-bg", 95, "--t-tint")};
  --popover-foreground: var(--t-fg);
  --primary: var(--t-accent);
  --primary-foreground: var(--t-on-accent);
  --secondary: ${mix("--t-bg", 90, "--t-tint")};
  --secondary-foreground: var(--t-fg);
  --muted: ${mix("--t-bg", 91, "--t-tint")};
  --muted-foreground: ${mix("--t-fg", 64, "--t-bg")};
  --accent: ${mix("--t-bg", 82, "--t-accent")};
  --accent-foreground: var(--t-fg);
  --border: ${mix("--t-bg", 82, "--t-tint")};
  --input: ${mix("--t-bg", 78, "--t-tint")};
  --ring: ${mix("--t-accent2", 70, "--t-bg")};
  --chart-1: var(--t-accent);
  --chart-2: var(--t-accent2);
  --chart-3: var(--syn-env);
  --chart-4: var(--syn-string);
  --chart-5: var(--syn-math);
  --frame: var(--t-frame, ${mix("--t-surface", 76, "--t-accent")});
  /* An error red that sits with the theme instead of shouting over it. */
  --destructive: color-mix(in oklab, oklch(0.56 0.19 26) 85%, var(--t-fg));
  --divider: ${mix("--frame", 78, "--t-fg")};
  --sidebar: var(--t-surface);
  --sidebar-foreground: var(--t-fg);
  --sidebar-primary: var(--t-accent);
  --sidebar-primary-foreground: var(--t-on-accent);
  --sidebar-accent: ${mix("--t-surface", 82, "--t-accent")};
  --sidebar-accent-foreground: var(--t-fg);
  --sidebar-border: ${mix("--t-surface", 82, "--t-tint")};
  --sidebar-ring: ${mix("--t-accent2", 70, "--t-bg")};
}`;
}
