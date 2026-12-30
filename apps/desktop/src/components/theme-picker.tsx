import { CheckIcon, MonitorIcon, PipetteIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useState } from "react";
import { readUiSize, setUiSize, UI_SIZES } from "@/lib/app-zoom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  APP_THEMES,
  type AppTheme,
  CUSTOM_THEME,
  type ThemeColors,
  themeWashColors,
} from "@/lib/app-themes";
import { APP_ICONS, appIconSrc } from "@/lib/app-icon";
import { IS_IPAD } from "@/lib/platform";
import { THEME_TEXTURES, textureDeclarations } from "@/lib/theme-textures";
import { cn } from "@/lib/utils";
import {
  BACKGROUND_STYLES,
  GLASS_LEVELS,
  type GlassLevel,
  useSettingsStore,
} from "@/stores/settings-store";

const GROUPS: AppTheme["group"][] = [
  "Classic",
  "Colorful",
  "Retro",
  "Thematic",
];

/** A little picture of a theme: its sidebar, page, text and accent. */
function Swatch({
  colors,
  accents,
  className,
}: {
  colors: ThemeColors;
  /** A theme's other colors, drawn after its accent. */
  accents?: string[];
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 overflow-hidden rounded border border-black/10",
        className,
      )}
      style={{ backgroundColor: colors.bg }}
      aria-hidden="true"
    >
      <span
        className="h-full w-1/3"
        style={{ backgroundColor: colors.surface }}
      />
      <span className="flex flex-1 flex-col justify-center gap-[3px] px-[18%]">
        <span
          className="h-[2px] w-full rounded-full"
          style={{ backgroundColor: colors.fg }}
        />
        <span className="flex h-[2px] w-2/3 gap-[2px]">
          {[colors.accent, ...(accents ?? [])].map((c, i) => (
            <span
              key={i}
              className="h-full flex-1 rounded-full"
              style={{ backgroundColor: c }}
            />
          ))}
        </span>
      </span>
    </span>
  );
}

const swatchAccents = (t: AppTheme) =>
  t.stripes ?? [t.palette.accent2, t.palette.env];

const COLOR_FIELDS: { key: keyof ThemeColors; label: string }[] = [
  { key: "bg", label: "Background" },
  { key: "surface", label: "Sidebar" },
  { key: "fg", label: "Text" },
  { key: "accent", label: "Accent" },
];

/** The color themes, picked straight from a button (the app's menu). */
export function ThemeMenu({
  children,
  onEditCustom,
}: {
  /** The button that opens it. */
  children: ReactNode;
  onEditCustom: () => void;
}) {
  const { theme = "system", setTheme } = useTheme();
  const custom = useSettingsStore((s) => s.customTheme);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="end"
        className="max-h-[70vh] w-48 overflow-y-auto"
      >
        <DropdownMenuItem onSelect={() => setTheme("system")}>
          <MonitorIcon className="size-4" />
          <span className="flex-1">System</span>
          {theme === "system" && <CheckIcon className="size-3.5" />}
        </DropdownMenuItem>
        {GROUPS.map((group) => (
          <div key={group}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="py-1 text-muted-foreground text-xs">
              {group}
            </DropdownMenuLabel>
            {APP_THEMES.filter((t) => t.group === group).map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => setTheme(t.id)}>
                <Swatch
                  colors={t.colors}
                  accents={swatchAccents(t)}
                  className="h-4 w-6"
                />
                <span className="flex-1">{t.label}</span>
                {theme === t.id && <CheckIcon className="size-3.5" />}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setTheme(CUSTOM_THEME)}>
          <Swatch colors={custom} className="h-4 w-6" />
          <span className="flex-1">Custom</span>
          {theme === CUSTOM_THEME && <CheckIcon className="size-3.5" />}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onEditCustom}>
          <PipetteIcon className="size-4" />
          Edit custom colors…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The custom theme's four colors, applied as they're picked. */
function CustomThemeEditor() {
  const { setTheme } = useTheme();
  const custom = useSettingsStore((s) => s.customTheme);
  const setCustom = useSettingsStore((s) => s.setCustomTheme);
  const change = (colors: ThemeColors) => {
    setCustom(colors);
    setTheme(CUSTOM_THEME);
  };

  return (
    <div className="space-y-3 border-border/60 border-t p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-sm">Custom colors</span>
        <select
          value=""
          onChange={(e) => {
            const from = APP_THEMES.find((t) => t.id === e.target.value);
            if (from) change({ ...from.colors });
          }}
          aria-label="Start from a theme"
          className="h-7 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">Start from…</option>
          {APP_THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {COLOR_FIELDS.map(({ key, label }) => (
          <label
            key={key}
            className="flex items-center gap-2 rounded-md border border-border p-2 text-xs"
          >
            <input
              type="color"
              value={custom[key]}
              onChange={(e) => change({ ...custom, [key]: e.target.value })}
              className="size-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
              aria-label={`${label} color`}
            />
            <span className="min-w-0">
              <span className="block">{label}</span>
              <span className="block font-mono text-[10px] text-muted-foreground uppercase">
                {custom[key]}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** Every theme as a large swatch, plus the custom one, for Settings. */
export function ThemeGrid() {
  const { theme = "system", setTheme, resolvedTheme } = useTheme();
  const texture = useSettingsStore((s) => s.texture);
  const setTexture = useSettingsStore((s) => s.setTexture);
  const themeTexture = THEME_TEXTURES[resolvedTheme ?? ""];
  const appIcon = useSettingsStore((s) => s.appIcon);
  const setAppIcon = useSettingsStore((s) => s.setAppIcon);
  const custom = useSettingsStore((s) => s.customTheme);
  const glass = useSettingsStore((s) => s.glass);
  const background = useSettingsStore((s) => s.background);
  const setBackground = useSettingsStore((s) => s.setBackground);
  const setGlass = useSettingsStore((s) => s.setGlass);
  const [uiSize, setUiSizeState] = useState(readUiSize);
  const option = (active: boolean) =>
    cn(
      "flex flex-col gap-1.5 rounded-lg border p-2 text-left text-xs transition-colors",
      active
        ? "border-primary ring-1 ring-primary"
        : "border-border hover:bg-muted/60",
    );

  return (
    <div>
      <div className="space-y-4 p-4">
        {GROUPS.map((group) => (
          <div key={group}>
            <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
              {group}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {group === "Classic" && (
                <button
                  type="button"
                  onClick={() => setTheme("system")}
                  className={option(theme === "system")}
                  aria-pressed={theme === "system"}
                >
                  <span className="flex h-10 overflow-hidden rounded border border-black/10">
                    <span className="flex-1 bg-white" />
                    <span className="flex-1 bg-neutral-900" />
                  </span>
                  System
                </button>
              )}
              {APP_THEMES.filter((t) => t.group === group).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTheme(t.id)}
                  className={option(theme === t.id)}
                  aria-pressed={theme === t.id}
                >
                  <Swatch
                    colors={t.colors}
                    accents={swatchAccents(t)}
                    className="h-10 w-full"
                  />
                  <span className="truncate">{t.label}</span>
                </button>
              ))}
              {group === GROUPS[GROUPS.length - 1] && (
                <button
                  type="button"
                  onClick={() => setTheme(CUSTOM_THEME)}
                  className={option(theme === CUSTOM_THEME)}
                  aria-pressed={theme === CUSTOM_THEME}
                >
                  <Swatch colors={custom} className="h-10 w-full" />
                  Custom
                </button>
              )}
            </div>
          </div>
        ))}
        <div>
          <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            Interface size
          </p>
          <div className="grid grid-cols-5 gap-2">
            {UI_SIZES.map((size) => (
              <button
                key={size.value}
                type="button"
                onClick={() => {
                  setUiSizeState(size.value);
                  void setUiSize(size.value);
                }}
                className={cn(option(uiSize === size.value), "items-center")}
                aria-pressed={uiSize === size.value}
              >
                <span
                  className="flex h-8 items-end font-medium leading-none"
                  style={{ fontSize: `${Math.round(size.value * 14)}px` }}
                >
                  Aa
                </span>
                {size.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            Background
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {BACKGROUND_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                onClick={() => setBackground(style.id)}
                className={option(background === style.id)}
                aria-pressed={background === style.id}
              >
                <span
                  className="block h-10 rounded border border-border"
                  style={{
                    backgroundColor: "var(--background)",
                    backgroundImage:
                      style.id === "gradient"
                        ? "radial-gradient(120% 120% at 0% 0%, color-mix(in oklab, var(--primary) 22%, transparent), transparent 60%), radial-gradient(120% 120% at 100% 100%, color-mix(in oklab, var(--chart-2) 22%, transparent), transparent 60%)"
                        : undefined,
                  }}
                />
                {style.label}
              </button>
            ))}
          </div>
        </div>
        {background === "gradient" && <GradientEditor />}
        <div>
          <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            Texture
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {[true, false].map((on) => (
              <button
                key={String(on)}
                type="button"
                onClick={() => setTexture(on)}
                className={option(texture === on)}
                aria-pressed={texture === on}
              >
                <span
                  className="block h-10 rounded border border-border bg-sidebar"
                  style={
                    on && themeTexture
                      ? cssText(textureDeclarations(themeTexture.panel))
                      : { backgroundImage: "none" }
                  }
                />
                {on ? (themeTexture?.label ?? "On") : "Off"}
              </button>
            ))}
          </div>
          {!themeTexture && (
            <p className="mt-1.5 text-muted-foreground text-xs">
              This theme has none.
            </p>
          )}
        </div>
        {!IS_IPAD && (
          <div>
            <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
              App icon
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {APP_ICONS.map((icon) => (
                <button
                  key={icon.id}
                  type="button"
                  onClick={() => setAppIcon(icon.id)}
                  className={cn(option(appIcon === icon.id), "items-center")}
                  aria-pressed={appIcon === icon.id}
                >
                  <img src={appIconSrc(icon.id)} alt="" className="size-10" />
                  {icon.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-muted-foreground text-xs">
              Burgundy follows the Mac's icon styles. Other colors show while
              the app is open.
            </p>
          </div>
        )}
        <div>
          <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            Menus
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {GLASS_LEVELS.map((level) => (
              <button
                key={level.id}
                type="button"
                onClick={() => setGlass(level.id)}
                className={option(glass === level.id)}
                aria-pressed={glass === level.id}
              >
                <GlassPreview level={level.id} />
                {level.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <CustomThemeEditor />
    </div>
  );
}

/** A menu over a page of text, drawn at one glass level, for its tile. */
function GlassPreview({ level }: { level: GlassLevel }) {
  const menu: React.CSSProperties =
    level === "solid"
      ? { background: "var(--popover)" }
      : level === "frosted"
        ? {
            background: "color-mix(in oklab, var(--popover) 66%, transparent)",
            backdropFilter: "blur(3px) saturate(1.6)",
            WebkitBackdropFilter: "blur(3px) saturate(1.6)",
          }
        : {
            background: "color-mix(in oklab, var(--popover) 50%, transparent)",
            backdropFilter: "blur(0.6px) saturate(1.8)",
            WebkitBackdropFilter: "blur(0.6px) saturate(1.8)",
          };
  return (
    <span className="relative block h-10 overflow-hidden rounded border border-border bg-background">
      {/* The page: lines of text and a highlight. */}
      <span className="absolute inset-x-1.5 top-1.5 flex flex-col gap-1">
        <span className="h-1 w-4/5 rounded-full bg-foreground/50" />
        <span className="h-1 w-3/5 rounded-full bg-amber-400" />
        <span className="h-1 w-11/12 rounded-full bg-foreground/50" />
        <span className="h-1 w-2/3 rounded-full bg-sky-400" />
        <span className="h-1 w-4/5 rounded-full bg-foreground/50" />
      </span>
      {/* The menu over it. */}
      <span
        className="absolute top-2.5 right-1.5 bottom-1 left-1/3 flex flex-col gap-1 rounded-[3px] border border-border p-1"
        style={{
          ...menu,
          boxShadow:
            level === "solid"
              ? "0 2px 4px -1px rgb(0 0 0 / 0.2)"
              : "inset 0 1px 0 0 color-mix(in oklab, white 55%, transparent), 0 2px 4px -1px rgb(0 0 0 / 0.2)",
        }}
      >
        <span className="h-0.5 w-3/4 rounded-full bg-popover-foreground/70" />
        <span className="h-0.5 w-1/2 rounded-full bg-popover-foreground/70" />
      </span>
    </span>
  );
}

/** A CSS color (the theme's, in any notation) as #rrggbb, for a picker. */
function toHex(css: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "#888888";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The Gradient background's own colors, angle and strength, kept for each
 * theme (synced with the rest of the settings); Reset goes back to the
 * theme's own wash.
 */
function GradientEditor() {
  const { resolvedTheme: theme = "light" } = useTheme();
  const wash = useSettingsStore((s) => s.gradientWashByTheme[theme]);
  const setWash = useSettingsStore((s) => s.setGradientWash);
  const themeColors = (): [string, string, string] => {
    const own = themeWashColors(theme);
    if (own) return own.map(toHex) as [string, string, string];
    const style = getComputedStyle(document.documentElement);
    const read = (name: string) => toHex(style.getPropertyValue(name).trim());
    return [read("--chart-1"), read("--chart-3"), read("--chart-2")];
  };
  const current = wash ?? { colors: themeColors(), angle: 135, strength: 1 };
  const update = (change: Partial<typeof current>) =>
    setWash(theme, { ...current, ...change });
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm">Colors</span>
        {current.colors.map((c, i) => (
          <label
            key={i}
            className="relative size-8 cursor-pointer overflow-hidden rounded-full border border-border"
            style={{ backgroundColor: c }}
            title={["Start", "Middle", "End"][i]}
          >
            <input
              type="color"
              aria-label={`${["Start", "Middle", "End"][i]} color`}
              value={c}
              onChange={(e) => {
                const colors = [...current.colors] as [string, string, string];
                colors[i] = e.target.value;
                update({ colors });
              }}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setWash(theme, null)}
          disabled={!wash}
          title="Back to this theme's own gradient"
          className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:border-transparent disabled:text-muted-foreground disabled:opacity-60"
        >
          {wash ? "Reset to theme" : "Theme default"}
        </button>
      </div>
      <label className="flex items-center gap-3 text-sm">
        <span className="w-16">Angle</span>
        <input
          type="range"
          min={0}
          max={360}
          step={5}
          value={current.angle}
          onChange={(e) => update({ angle: Number(e.target.value) })}
          className="flex-1"
        />
        <span className="w-10 text-right text-muted-foreground tabular-nums">
          {current.angle}°
        </span>
      </label>
      <label className="flex items-center gap-3 text-sm">
        <span className="w-16">Strength</span>
        <input
          type="range"
          min={0.3}
          max={2.5}
          step={0.1}
          value={current.strength}
          onChange={(e) => update({ strength: Number(e.target.value) })}
          className="flex-1"
        />
        <span className="w-10 text-right text-muted-foreground tabular-nums">
          {Math.round(current.strength * 100)}%
        </span>
      </label>
    </div>
  );
}

/** "a: b; c: d" as a style object, for a preview tile. */
function cssText(declarations: string): React.CSSProperties {
  return Object.fromEntries(
    declarations.split("; ").map((d) => {
      const i = d.indexOf(":");
      const name = d.slice(0, i).trim();
      return [
        name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()),
        d.slice(i + 1).trim(),
      ];
    }),
  ) as React.CSSProperties;
}
