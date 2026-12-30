import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { useTheme } from "next-themes";
import {
  CUSTOM_THEME,
  isDarkTheme,
  setCustomThemeColors,
  themeStyles,
  themeVariables,
} from "@/lib/app-themes";
import { useSettingsStore, washCss } from "@/stores/settings-store";

const STYLE_ID = "latex4all-blended-themes";

/**
 * Keeps <html> in step with the chosen theme: the blended themes' styles,
 * the custom theme's colors, and the `theme-dark` class that switches
 * Tailwind's dark variant for every dark theme, and how glassy menus are.
 */
export function ThemeBridge() {
  const { resolvedTheme: resolved, forcedTheme } = useTheme();
  const resolvedTheme = forcedTheme ?? resolved;
  const custom = useSettingsStore((s) => s.customTheme);
  const glass = useSettingsStore((s) => s.glass);
  const background = useSettingsStore((s) => s.background);
  const texture = useSettingsStore((s) => s.texture);
  const appIcon = useSettingsStore((s) => s.appIcon);
  const wash = useSettingsStore((s) =>
    resolvedTheme ? s.gradientWashByTheme[resolvedTheme] : undefined,
  );

  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = themeStyles();
    document.head.append(style);
  }, []);

  useEffect(() => {
    setCustomThemeColors(custom);
    const root = document.documentElement;
    const vars = themeVariables(custom);
    for (const [name, value] of Object.entries(vars)) {
      if (resolvedTheme === CUSTOM_THEME) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    root.classList.toggle("theme-dark", isDarkTheme(resolvedTheme));
  }, [resolvedTheme, custom]);

  // Menus and popovers: clear, frosted or solid (see .glass).
  useEffect(() => {
    document.documentElement.dataset.glass = glass;
  }, [glass]);

  // Backgrounds: flat, or the theme's colors in a soft wash.
  useEffect(() => {
    document.documentElement.dataset.background = background;
  }, [background]);

  // The theme's pattern on the rail and sidebars, or none.
  useEffect(() => {
    document.documentElement.dataset.texture = texture ? "on" : "off";
  }, [texture]);

  // The app icon in its chosen color (the Dock, the taskbar). The iPad app
  // has no such command: its icon is the bundle's.
  useEffect(() => {
    if (isTauri()) invoke("set_app_icon", { color: appIcon }).catch(() => {});
  }, [appIcon]);

  // The wash of one's own colors, when chosen (globals.css's otherwise).
  useEffect(() => {
    const root = document.documentElement;
    if (wash) {
      root.style.setProperty(
        "--frame-wash",
        washCss(wash, isDarkTheme(resolvedTheme)),
      );
    } else root.style.removeProperty("--frame-wash");
  }, [wash, resolvedTheme]);

  return null;
}
