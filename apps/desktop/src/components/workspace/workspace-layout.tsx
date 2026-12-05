import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ResizeHandle } from "@/components/ui/resize-handle";
import {
  Panel,
  PanelGroup,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import { Sidebar } from "./sidebar";
import { LatexEditor } from "./editor/latex-editor";
import { PdfPane } from "./preview/pdf-pane";
import { DockRail, RightDock } from "./dock/right-dock";
import { SettingsWindow } from "@/components/settings/settings-view";
import { ProjectNoteSync } from "./project-note-sync";
import { CitationCheckDialog } from "./citation-check";
import { WorkspaceMemory } from "./workspace-memory";
import { ReadingCitedSync } from "@/components/planner/reading-cited-sync";
import { CommandPalette, useWorkspaceShortcuts } from "./command-palette";
import { ZoteroTargetDialog } from "./zotero-target-dialog";
import { MemoryDialog } from "@/components/claude-chat/memory-dialog";
import {
  useDockedPanels,
  useDockStore,
  useOpenDockPanels,
} from "@/stores/dock-store";
import { useDocumentStore } from "@/stores/document-store";
import { usePreviewStore } from "@/stores/preview-store";
import { setEditorFull, useEditorFull } from "@/stores/reader-full-store";
import { loadPaneLayout, savePaneLayout } from "@/lib/pane-layout";

const SIDEBAR_DEFAULT_SIZE = 18;
const SIDEBAR_MIN_SIZE = 12;
const SIDEBAR_COLLAPSED_WIDTH_PX = 48;
const SIDEBAR_COLLAPSED_SIZE_FALLBACK = 8;
const SIDEBAR_ANIMATION_MS = 280;

function easeInOutSmooth(progress: number) {
  return progress * progress * (3 - 2 * progress);
}

/**
 * The gap between the editor, the PDF pane and the side column: a visible
 * gutter, so two documents side by side never read as one page, and an easy
 * target to drag.
 */
function PaneDivider() {
  return <ResizeHandle gutter />;
}

export function WorkspaceLayout() {
  const initialized = useDocumentStore((s) => s.initialized);
  const previewVisible = usePreviewStore((s) => s.visible);
  const setPreviewVisible = usePreviewStore((s) => s.setVisible);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const sidebarPanelRef = useRef<ImperativePanelHandle>(null);
  const sidebarAnimationFrameRef = useRef<number | null>(null);
  const sidebarAnimatingRef = useRef(false);
  const expandedSidebarSizeRef = useRef(SIDEBAR_DEFAULT_SIZE);
  // As the window was left: panes shown, sidebar folded or not.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => loadPaneLayout().sidebarFolded,
  );
  const [sidebarCollapsedSize, setSidebarCollapsedSize] = useState(
    SIDEBAR_COLLAPSED_SIZE_FALLBACK,
  );
  const [codeVisible, setCodeVisible] = useState(() => loadPaneLayout().code);
  useEffect(() => {
    savePaneLayout({
      code: codeVisible,
      pdf: previewVisible,
      sidebarFolded: sidebarCollapsed,
    });
  }, [codeVisible, previewVisible, sidebarCollapsed]);
  const dockPanels = useOpenDockPanels();
  const editorFull = useEditorFull((st) => st.on);
  // ⌘⇧F (Ctrl+Shift+F) in and out; Esc out. Off on leaving the project.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useEditorFull.getState().on) {
        setEditorFull(false);
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        setEditorFull(!useEditorFull.getState().on);
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      useEditorFull.setState({ on: false });
    };
  }, []);
  const dockedPanels = useDockedPanels();
  const setDockOpen = useDockStore((s) => s.setOpen);
  useWorkspaceShortcuts();

  const getCollapsedSidebarSize = useCallback(() => {
    const workspaceWidth =
      workspaceRef.current?.clientWidth ?? window.innerWidth;
    if (!workspaceWidth) return SIDEBAR_COLLAPSED_SIZE_FALLBACK;
    return Math.min(
      18,
      Math.max(2.5, (SIDEBAR_COLLAPSED_WIDTH_PX / workspaceWidth) * 100),
    );
  }, []);

  const animateSidebarToSize = useCallback((targetSize: number) => {
    const sidebarPanel = sidebarPanelRef.current;
    if (!sidebarPanel) return;

    if (sidebarAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(sidebarAnimationFrameRef.current);
    }

    const startSize = sidebarPanel.getSize();
    const sizeDelta = targetSize - startSize;
    const startedAt = performance.now();
    sidebarAnimatingRef.current = true;

    const step = (now: number) => {
      const progress = Math.min((now - startedAt) / SIDEBAR_ANIMATION_MS, 1);
      const nextSize = startSize + sizeDelta * easeInOutSmooth(progress);

      sidebarPanel.resize(nextSize);

      if (progress < 1) {
        sidebarAnimationFrameRef.current = window.requestAnimationFrame(step);
        return;
      }

      sidebarPanel.resize(targetSize);
      sidebarAnimationFrameRef.current = null;
      sidebarAnimatingRef.current = false;
    };

    sidebarAnimationFrameRef.current = window.requestAnimationFrame(step);
  }, []);

  const setSidebarPaneCollapsed = useCallback(
    (nextCollapsed: boolean) => {
      const sidebarPanel = sidebarPanelRef.current;
      if (!sidebarPanel) return;

      if (!nextCollapsed) {
        setSidebarCollapsed(false);
        animateSidebarToSize(expandedSidebarSizeRef.current);
      } else {
        const collapsedSize = getCollapsedSidebarSize();
        const currentSize = sidebarPanel.getSize();
        if (currentSize >= SIDEBAR_MIN_SIZE) {
          expandedSidebarSizeRef.current = currentSize;
        }
        setSidebarCollapsedSize(collapsedSize);
        setSidebarCollapsed(true);
        animateSidebarToSize(collapsedSize);
      }
    },
    [animateSidebarToSize, getCollapsedSidebarSize],
  );

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarPaneCollapsed(!sidebarCollapsed);
  }, [setSidebarPaneCollapsed, sidebarCollapsed]);

  const setCodePaneVisible = useCallback(
    (visible: boolean) => {
      if (!visible && !previewVisible) {
        setPreviewVisible(true);
      }
      setCodeVisible(visible);
    },
    [previewVisible, setPreviewVisible],
  );

  const setPdfPaneVisible = useCallback(
    (visible: boolean) => {
      if (!visible && !codeVisible) {
        setCodeVisible(true);
      }
      setPreviewVisible(visible);
    },
    [codeVisible, setPreviewVisible],
  );

  // Cmd+\ / Ctrl+\ toggles the PDF preview pane.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setPdfPaneVisible(!previewVisible);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [previewVisible, setPdfPaneVisible]);

  useEffect(() => {
    return () => {
      if (sidebarAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(sidebarAnimationFrameRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    const updateCollapsedSize = () => {
      const nextSize = getCollapsedSidebarSize();
      setSidebarCollapsedSize(nextSize);

      if (sidebarCollapsed && !sidebarAnimatingRef.current) {
        sidebarPanelRef.current?.resize(nextSize);
      }
    };

    updateCollapsedSize();

    const workspaceElement = workspaceRef.current;
    if (!workspaceElement) return;

    const resizeObserver = new ResizeObserver(updateCollapsedSize);
    resizeObserver.observe(workspaceElement);

    return () => resizeObserver.disconnect();
  }, [getCollapsedSidebarSize, sidebarCollapsed]);

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-muted-foreground">Loading project...</div>
      </div>
    );
  }

  return (
    <div ref={workspaceRef} className="app-shell flex h-full">
      {/* Widths kept between sessions, for each set of panes shown. */}
      <PanelGroup
        direction="horizontal"
        autoSaveId="workspace-panes"
        className="h-full min-w-0 flex-1"
      >
        {/* Reading across the window: the PDF pane alone (in its place,
            so it keeps its page). */}
        {!editorFull && (
          <Panel
            id="sidebar"
            order={1}
            ref={sidebarPanelRef}
            defaultSize={
              sidebarCollapsed ? sidebarCollapsedSize : SIDEBAR_DEFAULT_SIZE
            }
            minSize={SIDEBAR_MIN_SIZE}
            maxSize={25}
            collapsible
            collapsedSize={sidebarCollapsedSize}
            onCollapse={() => setSidebarCollapsed(true)}
            onExpand={() => setSidebarCollapsed(false)}
            onResize={(size) => {
              if (!sidebarAnimatingRef.current && size >= SIDEBAR_MIN_SIZE) {
                expandedSidebarSizeRef.current = size;
              }
            }}
            className="min-w-0 overflow-hidden"
          >
            <Sidebar
              collapsed={sidebarCollapsed}
              onToggleCollapsed={toggleSidebarCollapsed}
              layoutControls={{
                codeVisible,
                pdfVisible: previewVisible,
                sidebarVisible: !sidebarCollapsed,
                referenceVisible: dockPanels.includes("reference"),
                vaultVisible: dockPanels.includes("vault"),
                setCodeVisible: setCodePaneVisible,
                setPdfVisible: setPdfPaneVisible,
                setSidebarVisible: (visible) =>
                  setSidebarPaneCollapsed(!visible),
                setReferenceVisible: (open) => setDockOpen("reference", open),
                setVaultVisible: (open) => setDockOpen("vault", open),
              }}
            />
          </Panel>
        )}

        {!editorFull && <PaneDivider />}

        {codeVisible && !editorFull && (
          <Panel
            id="code"
            order={2}
            defaultSize={previewVisible ? 42.5 : 85}
            minSize={25}
            className="inset-panel min-w-0"
          >
            <LatexEditor />
          </Panel>
        )}

        {codeVisible && previewVisible && !editorFull && <PaneDivider />}

        {(previewVisible || editorFull) && (
          <Panel
            id="pdf"
            order={3}
            defaultSize={codeVisible ? 42.5 : 85}
            minSize={25}
            className="inset-panel min-w-0"
          >
            <PdfPane />
          </Panel>
        )}

        {dockedPanels.length > 0 && !editorFull && <PaneDivider />}

        {dockedPanels.length > 0 && !editorFull && (
          <Panel
            id="dock"
            order={4}
            defaultSize={26}
            minSize={16}
            maxSize={45}
            className="inset-panel min-w-0"
          >
            <RightDock />
          </Panel>
        )}
      </PanelGroup>
      {!editorFull && <DockRail />}
      <SettingsWindow />
      <ProjectNoteSync />
      <CitationCheckDialog />
      <WorkspaceMemory />
      <ReadingCitedSync />
      <CommandPalette />
      <ZoteroTargetDialog />
      <MemoryDialog />
    </div>
  );
}
