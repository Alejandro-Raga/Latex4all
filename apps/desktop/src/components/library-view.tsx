import { type CSSProperties, lazy, Suspense, useEffect, useState } from "react";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { Panel, PanelGroup } from "react-resizable-panels";
import {
  ArrowLeftRightIcon,
  ArrowUpDownIcon,
  Columns2Icon,
  LibraryIcon,
  NotebookPenIcon,
  NotebookTextIcon,
  Rows2Icon,
} from "lucide-react";
import { PanelBoundary } from "@/components/panel-boundary";
import { QuickReferencePanel } from "@/components/workspace/quick-reference-panel";
import { VaultPanel } from "@/components/workspace/vault-panel";
import {
  LibraryPage,
  VaultStandalone,
} from "@/components/workspace/vault-standalone";
import { cn } from "@/lib/utils";
import {
  type Edge,
  resetIPadPanels,
  useIPadPanels,
  useReaderFull,
} from "@/stores/reader-full-store";
import { InUse, IPadSidePane } from "@/components/ipad-side-pane";
import { IS_IPAD } from "@/lib/platform";
import { useLibraryPreview } from "@/components/zotero-pdf-dialog";
import { confirmLeaveVaultEdit, useVaultStore } from "@/stores/vault-store";

const NotebookPane = lazy(() => import("@/components/notebook/notebook-pane"));

type Side = "reference" | "vault";

interface Layout {
  reference: boolean;
  vault: boolean;
  /** A notebook beside them (computers; the iPad has its side pane). */
  notebook: boolean;
  /** The vault first (left or top), the Zotero library second. */
  swapped: boolean;
  /** One above the other instead of side by side. */
  stacked: boolean;
}

const LAYOUT_KEY = "library-view-layout";
const DEFAULT_LAYOUT: Layout = {
  reference: true,
  vault: true,
  notebook: false,
  swapped: false,
  stacked: false,
};

function loadLayout(): Layout {
  try {
    const stored = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null");
    if (stored && (stored.reference || stored.vault)) {
      return { ...DEFAULT_LAYOUT, ...stored };
    }
  } catch {
    // Unreadable: the default.
  }
  return DEFAULT_LAYOUT;
}

/**
 * The Zotero library and the vault side by side, with no project open:
 * reading, sorting papers into topics and ideas, writing notes. The bar on
 * top shows or hides each side and swaps them; at least one stays open.
 */
export function LibraryView() {
  const [layout, setLayoutState] = useState(loadLayout);
  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
    } catch {
      // Kept for this session.
    }
  };
  // A note opened from elsewhere (a pill in the Zotero library): the vault
  // shows, if it was hidden, so it can be read.
  useEffect(
    () =>
      useVaultStore.subscribe((s, prev) => {
        if (!s.current || s.current === prev.current) return;
        setLayoutState((l) => {
          if (l.vault) return l;
          const next = { ...l, vault: true };
          try {
            localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
          } catch {
            // Kept for this session.
          }
          return next;
        });
      }),
    [],
  );
  // A paper asked to open: the Zotero library side shows to open it.
  useEffect(() => {
    const show = (asked: boolean) => {
      if (!asked) return;
      setLayoutState((l) => (l.reference ? l : { ...l, reference: true }));
    };
    const asked = (st: ReturnType<typeof useLibraryPreview.getState>) =>
      !!st.request || !!st.file;
    show(asked(useLibraryPreview.getState()));
    return useLibraryPreview.subscribe((st) => show(asked(st)));
  }, []);
  const toggle = (side: Side) => {
    const other = side === "reference" ? "vault" : "reference";
    if (layout[side] && !layout[other]) return;
    if (side === "vault" && layout.vault && !confirmLeaveVaultEdit()) return;
    setLayout({ ...layout, [side]: !layout[side] });
  };
  // Reading across the whole window: the Zotero library alone, the same
  // pane (not a new one), so the paper open stays open.
  // Full screen and what's around it end when the page goes.
  useEffect(
    () => () => {
      useReaderFull.getState().set(false);
      resetIPadPanels();
    },
    [],
  );
  const readerFull = useReaderFull((s) => s.on);
  const vaultShown = layout.vault && !readerFull;
  const both = layout.reference && vaultShown;
  // iPad: a paper open fills the screen; the library slides over it and
  // the vault (or a second paper) comes in beside it, from the sides the
  // Library's arrangement puts them on. One above the other only standing
  // up (lying down, a pane at the bottom leaves too little height).
  const portrait = usePortrait();
  const place = useIPadPanels((s) => s.place);
  const edges: { library: Edge; side: Edge } = place
    ? { side: place, library: place === "left" ? "right" : "left" }
    : layout.stacked && portrait
      ? layout.swapped
        ? { library: "bottom", side: "top" }
        : { library: "top", side: "bottom" }
      : layout.swapped
        ? { library: "right", side: "left" }
        : { library: "left", side: "right" };
  useEffect(() => {
    if (IS_IPAD) useIPadPanels.setState({ edges });
  }, [edges.library, edges.side]);
  // The paper closed: what was around it goes too.
  useEffect(() => {
    if (IS_IPAD && !readerFull) resetIPadPanels();
  }, [readerFull]);
  // A computer: "Open paper" on a notebook asks for its notebook beside.
  const notebookAsked = useIPadPanels((s) => !IS_IPAD && s.side === "notebook");
  useEffect(() => {
    if (!notebookAsked) return;
    useIPadPanels.setState({ side: null });
    if (!layout.notebook)
      setLayout({ ...layout, notebook: true, reference: true });
  }, [notebookAsked]);
  const notebookShown = !IS_IPAD && layout.notebook;
  const twoPapers = useIPadPanels((s) => s.side === "paper" && !!s.second);
  const mainActive = useIPadPanels((s) => s.active === "main");

  const reference = layout.reference && (
    <Panel
      key="reference"
      id="reference"
      order={layout.swapped ? 2 : 1}
      minSize={25}
      className="min-h-0 min-w-0"
    >
      <PanelBoundary name="Library">
        <LibraryPage.Provider value>
          <QuickReferencePanel closeOnEscape={false} />
        </LibraryPage.Provider>
      </PanelBoundary>
    </Panel>
  );
  const vault = vaultShown && (
    <Panel
      key="vault"
      id="vault"
      order={layout.swapped ? 1 : 2}
      minSize={25}
      className="min-h-0 min-w-0"
    >
      <PanelBoundary name="Vault">
        <VaultStandalone.Provider value>
          <VaultPanel />
        </VaultStandalone.Provider>
      </PanelBoundary>
    </Panel>
  );
  const notebook = notebookShown && (
    <Panel
      key="notebook"
      id="notebook"
      order={3}
      minSize={20}
      defaultSize={30}
      className="min-h-0 min-w-0"
    >
      <PanelBoundary name="Notebook">
        <Suspense fallback={null}>
          <NotebookPane
            onClose={() => setLayout({ ...layout, notebook: false })}
          />
        </Suspense>
      </PanelBoundary>
    </Panel>
  );
  const notebookHandle = notebookShown && (layout.reference || vaultShown) && (
    <ResizeHandle
      key="notebook-handle"
      direction={layout.stacked ? "horizontal" : "vertical"}
    />
  );
  const stacked = layout.stacked;
  const handle = both && (
    <ResizeHandle
      key="handle"
      direction={stacked ? "horizontal" : "vertical"}
    />
  );
  const Swap = layout.stacked ? ArrowUpDownIcon : ArrowLeftRightIcon;
  const Arrange = layout.stacked ? Columns2Icon : Rows2Icon;
  const arrangeLabel = layout.stacked ? "Side by side" : "One above the other";

  return (
    <div
      className={cn(
        // The whole view, its bar included, on the sidebar's color: no
        // texture, which is for the side columns.
        "no-texture flex h-full min-h-0 flex-col bg-sidebar",
        // Below the window's drag strip, with the bar gone.
        readerFull && "pt-[var(--titlebar-height)]",
      )}
    >
      {/* Below the window's drag strip, which takes clicks at the very top. */}
      <div
        className={cn(
          "flex h-[calc(32px+var(--titlebar-height))] shrink-0 items-center gap-1 border-b px-2 pt-[var(--titlebar-height)]",
          readerFull && "hidden",
        )}
      >
        <PaneToggle
          on={layout.reference}
          onClick={() => toggle("reference")}
          icon={LibraryIcon}
          label="Library"
        />
        <PaneToggle
          on={layout.vault}
          onClick={() => toggle("vault")}
          icon={NotebookTextIcon}
          label="Vault"
        />
        {!IS_IPAD && (
          <PaneToggle
            on={layout.notebook}
            onClick={() => setLayout({ ...layout, notebook: !layout.notebook })}
            icon={NotebookPenIcon}
            label="Notebook"
          />
        )}
        {both && (
          <>
            <button
              type="button"
              onClick={() => setLayout({ ...layout, swapped: !layout.swapped })}
              className="ml-1 flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              title="Swap sides"
              aria-label="Swap sides"
            >
              <Swap className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLayout({ ...layout, stacked: !layout.stacked })}
              className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              title={arrangeLabel}
              aria-label={arrangeLabel}
            >
              <Arrange className="size-3.5" />
            </button>
          </>
        )}
      </div>
      <div
        className={cn(
          "relative flex min-h-0 flex-1",
          (edges.side === "top" || edges.side === "bottom") && "flex-col",
        )}
      >
        <div
          className="relative flex min-h-0 min-w-0 flex-1"
          style={{ order: 1 }}
          onPointerDownCapture={
            IS_IPAD && twoPapers
              ? () => useIPadPanels.setState({ active: "main" })
              : undefined
          }
        >
          {IS_IPAD && twoPapers && mainActive && <InUse />}
          <PanelGroup
            key={layout.stacked ? "stacked" : "side"}
            direction={stacked ? "vertical" : "horizontal"}
            autoSaveId={
              (both || notebookShown) && !readerFull
                ? `library-view${layout.stacked ? "-stacked" : ""}${layout.swapped ? "-swapped" : ""}${notebookShown ? `-notebook${both ? "-3" : ""}` : ""}`
                : undefined
            }
            className="min-h-0 flex-1"
            // The bar sits under the drag strip, so the panes' headers needn't.
            style={{ "--titlebar-height": "0px" } as CSSProperties}
          >
            {[
              ...(layout.swapped
                ? [vault, handle, reference]
                : [reference, handle, vault]),
              notebookHandle,
              notebook,
            ]}
          </PanelGroup>
        </div>
        {IS_IPAD && <IPadSidePane edge={edges.side} />}
      </div>
    </div>
  );
}

function PaneToggle({
  on,
  onClick,
  icon: Icon,
  label,
}: {
  on: boolean;
  onClick: () => void;
  icon: typeof LibraryIcon;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex h-6 items-center gap-1.5 rounded px-2 text-xs transition-colors",
        on
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

/** Whether the screen is standing up (taller than wide), followed. */
function usePortrait(): boolean {
  const query = "(orientation: portrait)";
  const [portrait, setPortrait] = useState(
    () => window.matchMedia?.(query).matches ?? false,
  );
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const change = () => setPortrait(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return portrait;
}
