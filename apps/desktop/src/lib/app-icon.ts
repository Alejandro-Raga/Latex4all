/**
 * The app icon's colors (Settings → Appearance → App icon). The pictures are
 * drawn by scripts/app-icons.ts; burgundy is the one the bundles carry.
 */
export type AppIconColor = "burgundy" | "oxford" | "green" | "orange" | "ivory";

export const APP_ICONS: { id: AppIconColor; label: string }[] = [
  { id: "burgundy", label: "Burgundy" },
  { id: "oxford", label: "Oxford blue" },
  { id: "green", label: "Green" },
  { id: "orange", label: "Orange" },
  { id: "ivory", label: "Ivory" },
];

/** The icon as the app shows it inside (the rail, the welcome). */
export const appIconSrc = (color: AppIconColor) => `/app-icon/${color}.png`;
