import { ThemeProvider, useTheme } from "next-themes";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useLibraryStore } from "@/stores/library-store";
import { SyncStoragePrompt } from "@/components/settings/sync-storage-prompt";
import { followOpenPlan } from "@/lib/plan/plan-guard";
import { isDarkTheme, THEME_IDS } from "@/lib/app-themes";
import { ThemeBridge } from "@/components/theme-bridge";
import { useSettingsStore } from "@/stores/settings-store";
import { ErrorBoundary } from "react-error-boundary";
import { Toaster } from "@/components/ui/sonner";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useDeepLinks } from "@/hooks/use-deep-links";

import { useDocumentStore } from "@/stores/document-store";
import { followOpenProject } from "@/stores/collab-store";
import { followAnnotations } from "@/stores/annotations-store";
import { useClaudeChatStore } from "@/stores/claude-chat-store";
import { ProjectPicker } from "@/components/project-picker";
import { BugReportDialog } from "@/components/bug-report-dialog";
import { DailySummary } from "@/components/planner/daily-summary";
import { QuickTask } from "@/components/planner/quick-task";
import { RenameNoteDialog } from "@/components/workspace/rename-note";
import { BackPill } from "@/components/back-pill";
import { AppRail } from "@/components/app-rail";
import { flushAll } from "@/lib/flush";
import { followPlaceKeys, followProjectNav, useNav } from "@/stores/nav-store";
import { cn } from "@/lib/utils";
import { IS_IPAD } from "@/lib/platform";
import { HelpDialog } from "@/components/help-view";
import { ZoteroPdfDialog } from "@/components/zotero-pdf-dialog";
import { NewNoteDialog } from "@/components/workspace/topic-menu";
import { PaperHighlightsDialog } from "@/components/workspace/paper-highlights-dialog";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useUvSetupStore } from "@/stores/uv-setup-store";
import { ErrorFallback } from "@/components/error-fallback";
import { createLogger } from "@/lib/debug/logger";
import { UpdateManager } from "@/components/updater/update-manager";
import { ZoteroTagRegistrySync } from "@/components/workspace/zotero-tag-registry-sync";
import { ZoteroTagNotesSync } from "@/components/workspace/zotero-tag-notes-sync";

const log = createLogger("app");

// Setting up the desktop's tools and AI: loaded on the desktop only.
const EnvironmentOnboarding = lazy(() =>
  import("@/components/environment-onboarding").then((m) => ({
    default: m.EnvironmentOnboarding,
  })),
);

// The writing workspace (editor, chat, preview): loaded when a project is
// opened to write, never by the iPad app, which hasn't it (parsing it at
// every start made the iPad app slower to open).
const WorkspaceLayout = lazy(() =>
  import("@/components/workspace/workspace-layout").then((m) => ({
    default: m.WorkspaceLayout,
  })),
);

const LazyDebugPage = lazy(() =>
  import("@/components/debug/debug-page").then((m) => ({
    default: m.DebugPage,
  })),
);

interface ClaudeSessionInfo {
  session_id: string;
  title: string;
  last_modified: number;
}

function NativeWindowThemeBridge() {
  const { resolvedTheme, theme } = useTheme();
  // A custom theme turns light or dark with its background color.
  const customBg = useSettingsStore((s) => s.customTheme.bg);

  useEffect(() => {
    const syncNativeTheme = () => {
      const isDark = isDarkTheme(resolvedTheme);
      const nativeTheme = isDark ? "dark" : "light";

      document.documentElement.style.colorScheme = nativeTheme;
      // The window's own theme: the desktop's (the iPad has no window
      // chrome to color, and no such call).
      if (IS_IPAD) return;
      invoke("set_native_window_theme", { theme: nativeTheme })
        .catch((err) => {
          log.warn("Failed to sync native window theme via Rust command", {
            error: String(err),
          });
          return getCurrentWindow().setTheme(nativeTheme);
        })
        .catch((err) => {
          log.warn("Failed to sync native window theme via JS API", {
            error: String(err),
          });
        });
    };

    syncNativeTheme();

    const observer = new MutationObserver(syncNativeTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
    systemThemeQuery.addEventListener("change", syncNativeTheme);

    return () => {
      observer.disconnect();
      systemThemeQuery.removeEventListener("change", syncNativeTheme);
    };
  }, [resolvedTheme, theme, customBg]);

  return null;
}

function WorkspaceWithClaude() {
  const projectRoot = useDocumentStore((s) => s.projectRoot);
  const initialized = useDocumentStore((s) => s.initialized);
  const autoResumedProjectRef = useRef<string | null>(null);
  const chatProjectRef = useRef<string | null>(null);

  // Update window title
  useEffect(() => {
    if (projectRoot) {
      const name = projectRoot.split(/[/\\]/).pop() || "Latex4All";
      getCurrentWindow().setTitle(`${name} - Latex4All`);
    }
  }, [projectRoot]);

  useEffect(() => {
    if (chatProjectRef.current === projectRoot) return;
    chatProjectRef.current = projectRoot;
    useClaudeChatStore.getState().resetForProject(projectRoot ?? null);
  }, [projectRoot]);

  // Auto-setup Python venv when project opens
  useEffect(() => {
    if (!initialized || !projectRoot) return;
    const uvStore = useUvSetupStore.getState();
    uvStore
      .checkStatus()
      .then(() => {
        const { status } = useUvSetupStore.getState();
        if (status === "ready") {
          return uvStore.setupVenv(projectRoot);
        }
      })
      .catch((err) => {
        log.error("Failed to setup Python venv", { error: String(err) });
      });
  }, [initialized, projectRoot]);

  // Open the most recent chat when entering a project.
  useEffect(() => {
    if (!projectRoot) {
      autoResumedProjectRef.current = null;
      return;
    }
    if (!initialized) return;
    if (autoResumedProjectRef.current === projectRoot) return;

    const chatState = useClaudeChatStore.getState();
    if (chatState.pendingInitialPrompt) return;

    autoResumedProjectRef.current = projectRoot;
    let cancelled = false;

    invoke<ClaudeSessionInfo[]>("list_claude_sessions", {
      projectPath: projectRoot,
      generateTitles: false,
    })
      .then((sessions) => {
        if (cancelled) return;
        const latest = sessions
          .slice()
          .sort((a, b) => b.last_modified - a.last_modified)[0];

        const current = useClaudeChatStore.getState();
        if (current.pendingInitialPrompt || current.isStreaming) {
          return;
        }

        if (!latest?.session_id) {
          current.newSession();
          return;
        }

        current.resumeSession(latest.session_id, latest.title).catch((err) => {
          log.warn("Failed to auto-resume latest chat session", {
            sessionId: latest.session_id,
            error: String(err),
          });
        });
      })
      .catch((err) => {
        log.warn("Failed to auto-resume latest chat session", {
          error: String(err),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [initialized, projectRoot]);

  // Consume pending initial prompt from project wizard
  useEffect(() => {
    if (!initialized) return;
    // Delay to let ClaudeChatDrawer mount and register event listeners
    const timer = setTimeout(() => {
      const prompt = useClaudeChatStore
        .getState()
        .consumePendingInitialPrompt();
      if (prompt) {
        useClaudeChatStore.getState().sendPrompt(prompt);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [initialized]);

  return (
    <Suspense fallback={null}>
      <WorkspaceLayout />
    </Suspense>
  );
}

export function App({ onReady }: { onReady?: () => void }) {
  const projectRoot = useDocumentStore((s) => s.projectRoot);
  const away = useNav((s) => s.away);
  const [showDebug, setShowDebug] = useState(false);

  // Register global keyboard shortcuts (Cmd+S, Cmd+N) at the app level
  useKeyboardShortcuts();
  useDeepLinks();

  // Linked devices: the library syncs from the first window only.
  useEffect(() => {
    if (getCurrentWebviewWindow().label !== "main") return;
    const start = () =>
      void useLibraryStore
        .getState()
        .init()
        .catch(() => {});
    // The iPad starts syncing once the first screen is up, not during it
    // (both at once made the start judder).
    if (!IS_IPAD) {
      start();
      return;
    }
    const timer = window.setTimeout(start, 2500);
    return () => window.clearTimeout(timer);
  }, []);
  // Shared projects connect as they open.
  useEffect(() => followOpenProject(), []);
  // Plan.md thrown away by mistake comes back (plan-guard).
  useEffect(() => followOpenPlan(), []);
  useEffect(() => followAnnotations(), []);
  useEffect(() => followProjectNav(), []);
  // Closing the window, or quitting: everything not yet saved is saved first.
  useEffect(() => {
    let offClose: (() => void) | undefined;
    let offQuit: (() => void) | undefined;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) =>
        getCurrentWindow().onCloseRequested(async () => {
          await flushAll();
        }),
      )
      .then((off) => {
        offClose = off;
      })
      .catch(() => {});
    void listen("app-will-quit", async () => {
      await flushAll();
      await invoke("finish_quit").catch(() => {});
    })
      .then((off) => {
        offQuit = off;
      })
      .catch(() => {});
    return () => {
      offClose?.();
      offQuit?.();
    };
  }, []);
  useEffect(() => followPlaceKeys(), []);
  // Going to the background: everything not yet saved is saved now. On the
  // iPad that's the last the app hears; the system may close it later
  // without a word (no quit, no window closing).
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") void flushAll();
    };
    const onPageHide = () => void flushAll();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    const preventNativeContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
    };

    document.addEventListener("contextmenu", preventNativeContextMenu);
    return () => {
      document.removeEventListener("contextmenu", preventNativeContextMenu);
    };
  }, []);

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  useEffect(() => {
    if (!projectRoot) {
      getCurrentWindow().setTitle("Latex4All");
    }
  }, [projectRoot]);

  // Listen for debug panel toggle (Ctrl+Shift+D)
  useEffect(() => {
    const handler = () => setShowDebug((prev) => !prev);
    window.addEventListener("toggle-debug-panel", handler);
    return () => window.removeEventListener("toggle-debug-panel", handler);
  }, []);

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        themes={THEME_IDS}
      >
        <TooltipProvider>
          <ThemeBridge />
          <NativeWindowThemeBridge />
          <div className="flex h-full flex-col">
            {/* A bar across the top, as browsers have: the window's buttons
                and a place to drag it by, in the frame's color. */}
            <div
              data-tauri-drag-region
              className="app-titlebar h-[var(--titlebar-height)] shrink-0 bg-frame"
            />
            {/* The app's menu on the left everywhere; beside it, the part
                you're in. The project stays as it was while you're
                elsewhere. Below the bar, nothing needs to leave room for
                the window's buttons. */}
            <div
              className="flex min-h-0 flex-1"
              style={{ "--titlebar-height": "0px" } as React.CSSProperties}
            >
              <AppRail />
              <div className="h-full min-w-0 flex-1">
                {projectRoot && (
                  <div className={cn("h-full", away && "hidden")}>
                    <WorkspaceWithClaude />
                  </div>
                )}
                {(!projectRoot || away) && <ProjectPicker />}
              </div>
            </div>
          </div>
          {/* Setting up the tools and updating: the desktop app's (the iPad
              app has none of those tools, and updates come from AltStore). */}
          {!IS_IPAD && (
            <Suspense fallback={null}>
              <EnvironmentOnboarding />
            </Suspense>
          )}
          <BugReportDialog />
          <SyncStoragePrompt />
          <ZoteroPdfDialog />
          <HelpDialog />
          <NewNoteDialog />
          <PaperHighlightsDialog />
          <DailySummary />
          <QuickTask />
          <RenameNoteDialog />
          <BackPill />
          {!IS_IPAD && <UpdateManager />}
          <ZoteroTagRegistrySync />
          <ZoteroTagNotesSync />
          {showDebug && (
            <div className="fixed inset-0 z-[9998] flex items-end justify-center">
              <div
                className="absolute inset-0 bg-black/20"
                onClick={() => setShowDebug(false)}
              />
              <div className="relative h-[60vh] w-full border-border border-t bg-background shadow-lg">
                <div className="flex h-8 items-center justify-between border-border border-b bg-muted/50 px-3">
                  <span className="font-medium text-xs">Debug Panel</span>
                  <button
                    className="text-muted-foreground text-xs hover:text-foreground"
                    onClick={() => setShowDebug(false)}
                  >
                    Close (Ctrl+Shift+D)
                  </button>
                </div>
                <div className="h-[calc(60vh-2rem)] overflow-auto">
                  <Suspense
                    fallback={
                      <div className="p-4 text-muted-foreground text-sm">
                        Loading...
                      </div>
                    }
                  >
                    <LazyDebugPage />
                  </Suspense>
                </div>
              </div>
            </div>
          )}
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
