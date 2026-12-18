import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { applyIPadUiSize, initializeAppZoom, readUiSize } from "./lib/app-zoom";
import { installFullTextOnHover } from "./lib/full-text-on-hover";
import { installWheelSideways } from "./lib/wheel-sideways";
import { createLogger } from "./lib/debug/logger";
import { APP_VISIBILITY_RESTORED } from "./lib/debug/log-store";
import "./styles/globals.css";
import { IS_IPAD } from "./lib/platform";
import { installLongPress } from "./lib/touch";
import { installLagMonitor } from "./lib/debug/lag-monitor";
import { activity, watchScrolling } from "./lib/debug/frame-watch";
import { useNav } from "./stores/nav-store";

const isDebugWindow = new URLSearchParams(window.location.search).has("debug");

const log = createLogger("app");

// Catch unhandled promise rejections to prevent silent failures
window.addEventListener("unhandledrejection", (event) => {
  log.error("Unhandled promise rejection", { reason: String(event.reason) });
});

// Debounce visibility-restored dispatches — both visibilitychange and the Tauri
// Focused event can fire for the same app-switch, so coalesce within 200ms.
let _visibilityTimer: ReturnType<typeof setTimeout> | null = null;
function dispatchVisibilityRestored(source: string) {
  if (_visibilityTimer) return; // already scheduled
  log.info(`Visibility restored (${source})`);
  _visibilityTimer = setTimeout(() => {
    _visibilityTimer = null;
    window.dispatchEvent(new CustomEvent(APP_VISIBILITY_RESTORED));
  }, 200);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    dispatchVisibilityRestored("visibilitychange");
  }
});

// Tauri-native focus event — more reliable than visibilitychange on macOS.
listen("window-focus-restored", () => {
  dispatchVisibilityRestored("window-focus-restored");
});

// Platform-specific titlebar height adjustments
if (IS_IPAD) {
  // The iPad app: no title bar (the system's status bar is above), and a
  // class for touch-sized controls.
  document.documentElement.classList.add("ipad");
  // The app never zooms as a whole (a pinch zooms the PDF it's on, see
  // pdf-viewer): a zoomed app put menus and touches off from the finger,
  // and was slow. No double-tap zoom either, so a tap isn't held back
  // waiting for a second one.
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute(
      "content",
      "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover",
    );
  for (const name of ["gesturestart", "gesturechange"]) {
    document.addEventListener(name, (e) => e.preventDefault(), {
      passive: false,
    });
  }
  // A long press is the right-click.
  installLongPress();
  installLagMonitor();
  watchScrolling();
  // Opening a part of the app: how its first frames go.
  useNav.subscribe((st, prev) => {
    if (st.section !== prev.section) activity(`open ${st.section}`, 1500);
  });
  // The PDF engine made ready a few seconds in, off the main thread (its
  // worker compiles it), so the first paper opened doesn't wait for it.
  window.setTimeout(() => {
    void import("./lib/mupdf/mupdf-client").then((m) => m.getMupdfClient());
  }, 4000);
  document.documentElement.style.setProperty("--titlebar-height", "0px");
  document.documentElement.style.setProperty("--traffic-light-width", "0px");
} else if (navigator.userAgent.includes("Windows")) {
  // Windows overlay titlebar is ~12px (title + window controls)
  document.documentElement.style.setProperty("--titlebar-height", "12px");
  document.documentElement.style.setProperty("--traffic-light-width", "0px");
} else if (!navigator.userAgent.includes("Macintosh")) {
  // Linux and others: no overlay titlebar
  document.documentElement.style.setProperty("--titlebar-height", "0px");
  document.documentElement.style.setProperty("--traffic-light-width", "0px");
}

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");
const rootContainer: HTMLElement = rootEl;

function hideLoadingScreen() {
  const loading = document.getElementById("loading-screen");
  if (loading) {
    loading.style.opacity = "0";
    setTimeout(() => loading.remove(), 300);
  }
  getCurrentWindow().show();
}

async function bootstrap() {
  try {
    installWheelSideways();
    installFullTextOnHover();
    // The webview's zoom: the desktop's only (the iPad's is locked); the
    // iPad's interface size is its base text size.
    if (IS_IPAD) applyIPadUiSize(readUiSize());
    else await initializeAppZoom();
  } catch (error) {
    log.error("Failed to initialize app zoom", { error: String(error) });
  }

  if (isDebugWindow) {
    // Debug window — render standalone debug page
    const { DebugPage } = await import("./components/debug/debug-page");
    ReactDOM.createRoot(rootContainer).render(
      <React.StrictMode>
        <DebugPage />
      </React.StrictMode>,
    );
    hideLoadingScreen();
    return;
  }

  // The iPad app's folder may have moved since last time: saved paths
  // follow it before any part of the app reads them (lib/ipad-paths.ts).
  if (IS_IPAD) {
    try {
      const { settleIPadPaths } = await import("./lib/ipad-paths");
      if (await settleIPadPaths()) {
        window.location.reload();
        return;
      }
    } catch (error) {
      log.error("Couldn't move saved paths", { error: String(error) });
    }
  }

  // Main app window
  const { App } = await import("./App");
  ReactDOM.createRoot(rootContainer).render(
    <React.StrictMode>
      <App onReady={hideLoadingScreen} />
    </React.StrictMode>,
  );
}

void bootstrap();
