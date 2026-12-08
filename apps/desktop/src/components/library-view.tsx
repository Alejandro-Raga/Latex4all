import { type CSSProperties, useEffect, useState } from "react";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { Panel, PanelGroup } from "react-resizable-panels";
import {
  ArrowLeftRightIcon,
  ArrowUpDownIcon,
  Columns2Icon,
  LibraryIcon,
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
import { useReaderFull, useReaderSplit } from "@/stores/reader-full-store";
import { useLibraryPreview } from "@/components/zotero-pdf-dialog";
import { confirmLeaveVaultEdit, useVaultStore } from "@/stores/vault-store";

type Side = "reference" | "vault";

interface Layout {
  reference: boolean;
  vault: boolean;
  /** The vault first (left or top), the Zotero library second. */
  swapped: boolean;
  /** One above the other instead of side by side. */
  stacked: boolean;
}

const LAYOUT_KEY = "library-view-layout";
const DEFAULT_LAYOUT: Layout = {
  reference: true,
  vault: true,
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
  // Full screen and split view end when the page goes.
  useEffect(
    () => () => {
      useReaderFull.getState().set(false);
      useReaderSplit.setState({ on: false });
    },
    [],
  );
  const readerFull = useReaderFull((s) => s.on);
  // Reading across the screen beside the vault (iPad's split view).
  const split = useReaderSplit((s) => s.on) && readerFull;
  const vaultShown = split || (layout.vault && !readerFull);
  const both = layout.reference && vaultShown;

  const reference = layout.reference && (
    <Panel
      key="reference"
      id="reference"
      order={layout.swapped && !split ? 2 : 1}
      minSize={25}
      // Split view: the paper wide, its note in a pane beside.
      defaultSize={split ? 62 : undefined}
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
      order={layout.swapped && !split ? 1 : 2}
      minSize={25}
      defaultSize={split ? 38 : undefined}
      className="min-h-0 min-w-0"
    >
      <PanelBoundary name="Vault">
        <VaultStandalone.Provider value>
          <VaultPanel />
        </VaultStandalone.Provider>
      </PanelBoundary>
    </Panel>
  );
  // Split view is always side by side, the paper first.
  const stacked = layout.stacked && !split;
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
        "flex h-full min-h-0 flex-col bg-sidebar",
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
      <PanelGroup
        // Not rebuilt for split view: that would reload the paper (and the
        // library pane, leaving, ends full screen).
        key={layout.stacked ? "stacked" : "side"}
        direction={stacked ? "vertical" : "horizontal"}
        autoSaveId={
          both && !readerFull
            ? `library-view${layout.stacked ? "-stacked" : ""}${layout.swapped ? "-swapped" : ""}`
            : undefined
        }
        className="min-h-0 flex-1"
        // The bar sits under the drag strip, so the panes' headers needn't.
        style={{ "--titlebar-height": "0px" } as CSSProperties}
      >
        {layout.swapped && !split
          ? [vault, handle, reference]
          : [reference, handle, vault]}
      </PanelGroup>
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
