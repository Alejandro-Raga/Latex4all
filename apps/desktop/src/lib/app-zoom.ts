import { IS_IPAD } from "./platform";
import { getCurrentWebview } from "@tauri-apps/api/webview";

export const APP_ZOOM_STORAGE_KEY = "latex4all-app-zoom";
/** The interface size chosen in Settings: where the app starts, and ⌘0 returns. */
export const UI_SIZE_STORAGE_KEY = "latex4all-ui-size";

export const UI_SIZES = [
  { value: 0.9, label: "Small" },
  { value: 1, label: "Default" },
  { value: 1.1, label: "Large" },
  { value: 1.25, label: "Larger" },
  { value: 1.4, label: "Largest" },
] as const;

export function readUiSize(): number {
  try {
    const n = Number(window.localStorage.getItem(UI_SIZE_STORAGE_KEY));
    return n > 0 && Number.isFinite(n) ? clampAppZoom(n) : DEFAULT_APP_ZOOM;
  } catch {
    return DEFAULT_APP_ZOOM;
  }
}

/** Sets the interface size: kept, and applied now. */
export async function setUiSize(value: number): Promise<number> {
  const size = clampAppZoom(value);
  try {
    window.localStorage.setItem(UI_SIZE_STORAGE_KEY, size.toString());
  } catch {
    // For this session.
  }
  return persistAppZoom(size);
}
export const LOCAL_ZOOM_SHORTCUTS_ATTR = "data-local-zoom-shortcuts";
export const DEFAULT_APP_ZOOM = 1;
export const MIN_APP_ZOOM = 0.5;
export const MAX_APP_ZOOM = 3;
export const APP_ZOOM_STEP = 0.1;

let nativeWheelZoomGuardInstalled = false;

export type AppZoomAction = "in" | "out" | "reset";

type ZoomShortcutEvent = Pick<
  KeyboardEvent,
  "altKey" | "code" | "ctrlKey" | "key" | "metaKey"
>;

function roundZoom(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clampAppZoom(value: number): number {
  return roundZoom(Math.min(MAX_APP_ZOOM, Math.max(MIN_APP_ZOOM, value)));
}

export function readStoredAppZoom(): number {
  const raw = window.localStorage.getItem(APP_ZOOM_STORAGE_KEY);
  if (raw === null) return DEFAULT_APP_ZOOM;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_APP_ZOOM;

  return clampAppZoom(parsed);
}

async function applyAppZoom(value: number): Promise<number> {
  const zoom = clampAppZoom(value);
  // The iPad's webview can't zoom: the text size everything is measured
  // in grows or shrinks instead (the interface follows it).
  if (IS_IPAD) {
    applyIPadUiSize(zoom);
    return zoom;
  }
  await getCurrentWebview().setZoom(zoom);
  keepMacTitlebar(zoom);
  return zoom;
}

/** On the Mac the window's buttons don't zoom with the page, and sit 11 pt
 *  down (tauri.conf.json): the bar they're centred in keeps its 36 pt, and
 *  the lane they take its 70, at any interface size. */
function keepMacTitlebar(zoom: number) {
  if (!navigator.userAgent.includes("Macintosh")) return;
  const root = document.documentElement.style;
  root.setProperty("--titlebar-height", `${36 / zoom}px`);
  root.setProperty("--traffic-light-width", `${70 / zoom}px`);
}

/** The iPad's interface size: the base text size, 16 px at 100%. */
export function applyIPadUiSize(size: number) {
  document.documentElement.style.fontSize = `${16 * size}px`;
}

export async function persistAppZoom(value: number): Promise<number> {
  const zoom = await applyAppZoom(value);
  try {
    window.localStorage.setItem(APP_ZOOM_STORAGE_KEY, zoom.toString());
  } catch {
    // Applied now; not remembered for next time.
  }
  return zoom;
}

export function initializeAppZoom(): Promise<number> {
  installNativeWheelZoomGuard();
  // ⌘+ and ⌘− last the session; the app starts at the size chosen.
  window.localStorage.removeItem(APP_ZOOM_STORAGE_KEY);
  return applyAppZoom(readUiSize());
}

export function zoomInApp(): Promise<number> {
  return persistAppZoom(readStoredAppZoom() + APP_ZOOM_STEP);
}

export function zoomOutApp(): Promise<number> {
  return persistAppZoom(readStoredAppZoom() - APP_ZOOM_STEP);
}

export function resetAppZoom(): Promise<number> {
  return persistAppZoom(readUiSize());
}

export function getAppZoomAction(
  event: ZoomShortcutEvent,
): AppZoomAction | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) {
    return null;
  }

  if (
    event.key === "+" ||
    event.key === "=" ||
    event.code === "Equal" ||
    event.code === "NumpadAdd"
  ) {
    return "in";
  }

  if (
    event.key === "-" ||
    event.key === "_" ||
    event.code === "Minus" ||
    event.code === "NumpadSubtract"
  ) {
    return "out";
  }

  if (
    event.key === "0" ||
    event.code === "Digit0" ||
    event.code === "Numpad0"
  ) {
    return "reset";
  }

  return null;
}

export function shouldHandleAppZoomShortcut(
  target: EventTarget | null,
): boolean {
  if (!(target instanceof Element)) return true;
  return !target.closest(`[${LOCAL_ZOOM_SHORTCUTS_ATTR}]`);
}

function hasLocalZoomSurfaceAtPoint(event: WheelEvent): boolean {
  if (typeof document.elementsFromPoint !== "function") return false;

  return document
    .elementsFromPoint(event.clientX, event.clientY)
    .some((element) => element.closest(`[${LOCAL_ZOOM_SHORTCUTS_ATTR}]`));
}

function hasLocalZoomSurfaceInPath(event: WheelEvent): boolean {
  return event
    .composedPath()
    .some(
      (target) =>
        target instanceof Element &&
        !!target.closest(`[${LOCAL_ZOOM_SHORTCUTS_ATTR}]`),
    );
}

function shouldHandleNativeWheelZoom(event: WheelEvent): boolean {
  return (
    shouldHandleAppZoomShortcut(event.target) &&
    !hasLocalZoomSurfaceInPath(event) &&
    !hasLocalZoomSurfaceAtPoint(event)
  );
}

export function installNativeWheelZoomGuard(): void {
  if (nativeWheelZoomGuardInstalled || typeof document === "undefined") return;
  nativeWheelZoomGuardInstalled = true;

  document.addEventListener(
    "wheel",
    (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (!shouldHandleNativeWheelZoom(event)) return;
      event.preventDefault();
    },
    { passive: false },
  );
}
