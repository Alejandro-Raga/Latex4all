/**
 * The iPad's pane beside a paper read across the screen: the paper's note
 * (the vault), or a second paper to read alongside. It slides in over the
 * paper, then takes its room (the paper narrows once, at its zoom, rather
 * than at every step of the slide), and slides out over it again. Its inner
 * edge is dragged to size it.
 */
import { Loader2Icon, PlusIcon, XIcon } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { PlaceMenu } from "@/components/ipad-place-menu";
import { activity } from "@/lib/debug/frame-watch";
import { PanelBoundary } from "@/components/panel-boundary";
import { VaultPanel } from "@/components/workspace/vault-panel";
import { VaultStandalone } from "@/components/workspace/vault-standalone";
import { PaperReader } from "@/components/workspace/preview/paper-reader";
import { loadZoteroPaper, type ZoteroPaperLoad } from "@/lib/zotero-paper";
import { cn } from "@/lib/utils";
import {
  type Edge,
  useIPadPanels,
  useReaderFull,
} from "@/stores/reader-full-store";
import { useZoteroStore } from "@/stores/zotero-store";

// Loaded the first time it's opened (the app starts lighter).
const NotebookPane = lazy(() => import("@/components/notebook/notebook-pane"));

const SIZE_KEY = "latex4all-ipad-side-pane";
const MIN = 0.25;
const MAX = 0.7;
const SLIDE_MS = 220;

function storedSize(): number {
  const n = Number(localStorage.getItem(SIZE_KEY));
  return n >= MIN && n <= MAX ? n : 0.4;
}

/**
 * The pane and the room it takes: put in a flex row (or column, for top
 * and bottom) beside the paper's own box.
 */
export function IPadSidePane({ edge }: { edge: Edge }) {
  const side = useIPadPanels((s) => s.side);
  const full = useReaderFull((s) => s.on);
  const open = Boolean(side) && full;
  // The vault's side shown (note or second paper), for the Vault button
  // to bring back.
  useEffect(() => {
    if (side === "note" || side === "paper")
      useIPadPanels.setState({ lastSide: side });
  }, [side]);
  const vertical = edge === "top" || edge === "bottom";
  const before = edge === "left" || edge === "top";

  // Mounted while open or sliding out; shown once on screen (so it slides);
  // docked once it has slid in.
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() =>
        requestAnimationFrame(() => setShown(true)),
      );
      const timer = window.setTimeout(() => setDocked(true), SLIDE_MS + 30);
      return () => {
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    setDocked(false);
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), SLIDE_MS + 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Its size, a share of the room: live while its edge is dragged, the
  // paper's room changed only when it's let go.
  const [size, setSize] = useState(storedSize);
  const [room, setRoom] = useState(size);
  const paneRef = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    const box = paneRef.current?.parentElement?.getBoundingClientRect();
    if (!box) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => {
      const share = vertical
        ? edge === "bottom"
          ? (box.bottom - ev.clientY) / box.height
          : (ev.clientY - box.top) / box.height
        : edge === "right"
          ? (box.right - ev.clientX) / box.width
          : (ev.clientX - box.left) / box.width;
      return Math.min(MAX, Math.max(MIN, share));
    };
    // The pane and the paper's room both follow the finger, a frame at a
    // time (the paper keeps its zoom; nothing is left empty between them).
    let last = size;
    let frame = 0;
    const move = (ev: PointerEvent) => {
      activity("pane resize");
      last = at(ev);
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setSize(last);
          setRoom(last);
        });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (frame) cancelAnimationFrame(frame);
      setSize(last);
      setRoom(last);
      localStorage.setItem(SIZE_KEY, String(last));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // The drawing palette sits above a pane at the bottom.
  useEffect(() => {
    const root = document.documentElement;
    if (docked && edge === "bottom" && paneRef.current) {
      root.style.setProperty(
        "--ink-palette-bottom",
        `${paneRef.current.offsetHeight + 24}px`,
      );
    } else {
      root.style.removeProperty("--ink-palette-bottom");
    }
  }, [docked, edge, room]);

  const hiddenAt = {
    left: "translateX(-100%)",
    right: "translateX(100%)",
    top: "translateY(-100%)",
    bottom: "translateY(100%)",
  }[edge];
  const paneStyle: CSSProperties = {
    position: "absolute",
    [edge]: 0,
    ...(vertical
      ? { left: 0, right: 0, height: `${size * 100}%` }
      : { top: 0, bottom: 0, width: `${size * 100}%` }),
    transform: shown ? "none" : hiddenAt,
    transition: `transform ${SLIDE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`,
    willChange: "transform",
    // Below the bar already: the panes' headers needn't make room for the
    // window's title strip.
    ["--titlebar-height" as string]: "0px",
  };
  // A finger's target: 40 points across the edge, half over the paper.
  const handleSide = {
    left: "right-0 top-0 h-full w-10 translate-x-1/2 cursor-col-resize",
    right: "left-0 top-0 h-full w-10 -translate-x-1/2 cursor-col-resize",
    top: "bottom-0 left-0 w-full h-10 translate-y-1/2 cursor-row-resize",
    bottom: "top-0 left-0 w-full h-10 -translate-y-1/2 cursor-row-resize",
  }[edge];
  const [dragging, setDragging] = useState(false);

  return (
    <>
      {/* The room it takes once in. */}
      <div
        aria-hidden="true"
        className="shrink-0"
        style={{
          order: before ? 0 : 2,
          flexBasis: docked ? `${room * 100}%` : 0,
        }}
      />
      {mounted && (
        <div
          ref={paneRef}
          role="complementary"
          aria-label={side === "notebook" ? "Notebook" : "Beside the paper"}
          className={cn(
            "z-30 flex min-h-0 min-w-0 flex-col bg-background",
            {
              left: "border-r",
              right: "border-l",
              top: "border-b",
              bottom: "border-t",
            }[edge],
            !docked && "shadow-2xl",
          )}
          style={paneStyle}
        >
          {side !== "notebook" && <SideHeader />}
          <div className="relative min-h-0 flex-1">
            {side === "paper" ? (
              <SecondPaper />
            ) : side === "notebook" ? (
              <PanelBoundary name="Notebook">
                <Suspense fallback={<Spinner />}>
                  <NotebookPane
                    onClose={() => useIPadPanels.setState({ side: null })}
                  />
                </Suspense>
              </PanelBoundary>
            ) : (
              <NoteSide />
            )}
          </div>
          {/* Its inner edge, dragged to size it. */}
          <div
            role="separator"
            aria-label="Resize"
            onPointerDown={(e) => {
              setDragging(true);
              const done = () => {
                setDragging(false);
                window.removeEventListener("pointerup", done);
                window.removeEventListener("pointercancel", done);
              };
              window.addEventListener("pointerup", done);
              window.addEventListener("pointercancel", done);
              drag(e);
            }}
            className={cn("absolute z-10 touch-none", handleSide)}
          >
            {/* The grip: a pill on the edge, the accent while dragged. */}
            <div
              className={cn(
                "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm ring-4 ring-background transition-colors",
                dragging ? "bg-primary" : "bg-muted-foreground/60",
                vertical ? "h-1.5 w-16" : "h-16 w-1.5",
              )}
            />
          </div>
        </div>
      )}
    </>
  );
}

/** Note or a second paper: which the pane shows. */
function SideHeader() {
  const side = useIPadPanels((s) => s.side);
  const second = useIPadPanels((s) => s.second);
  const tab = (on: boolean) =>
    cn(
      "h-9 rounded-md px-3 text-[15px] transition-colors",
      on ? "bg-muted font-medium text-foreground" : "text-muted-foreground",
    );
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
      <button
        type="button"
        className={tab(side === "note")}
        aria-pressed={side === "note"}
        onClick={() => useIPadPanels.setState({ side: "note" })}
      >
        Note
      </button>
      <button
        type="button"
        className={tab(side === "paper")}
        aria-pressed={side === "paper"}
        onClick={() =>
          second
            ? useIPadPanels.setState({ side: "paper" })
            : useIPadPanels.setState({ picking: true, library: true })
        }
      >
        {second ? "Second paper" : "Open a second paper…"}
      </button>
      <span className="flex-1" />
      <PlaceMenu />
      {side === "paper" && second && (
        <>
          <button
            type="button"
            className="flex size-9 items-center justify-center rounded-md text-muted-foreground"
            onClick={() =>
              useIPadPanels.setState({ picking: true, library: true })
            }
            title="Another paper"
            aria-label="Open another paper here"
          >
            <PlusIcon className="size-5" />
          </button>
          <button
            type="button"
            className="flex size-9 items-center justify-center rounded-md text-muted-foreground"
            onClick={() =>
              useIPadPanels.setState({
                second: undefined,
                side: "note",
                active: "main",
              })
            }
            title="Close this paper"
            aria-label="Close the second paper"
          >
            <XIcon className="size-5" />
          </button>
        </>
      )}
    </div>
  );
}

function Spinner() {
  return (
    <div className="flex h-full items-center justify-center text-muted-foreground">
      <Loader2Icon className="size-5 animate-spin" />
    </div>
  );
}

function NoteSide() {
  return (
    <PanelBoundary name="Vault">
      <VaultStandalone.Provider value>
        <VaultPanel />
      </VaultStandalone.Provider>
    </PanelBoundary>
  );
}

/** The second paper, loaded as the main one is. */
function SecondPaper() {
  const second = useIPadPanels((s) => s.second);
  const active = useIPadPanels((s) => s.active);
  const apiKey = useZoteroStore((s) => s.apiKey);
  const userID = useZoteroStore((s) => s.userID);
  const [loaded, setLoaded] = useState<
    (ZoteroPaperLoad & { itemKey: string }) | null
  >(null);
  // Loaded again only for another paper (not when asked to another page).
  const secondKey = second?.itemKey;
  useEffect(() => {
    if (!secondKey || !apiKey || !userID) return;
    let live = true;
    setLoaded(null);
    loadZoteroPaper(apiKey, userID, secondKey)
      .catch(
        (err): ZoteroPaperLoad => ({
          kind: "error",
          message: err instanceof Error ? err.message : String(err),
        }),
      )
      .then((r) => {
        if (live) setLoaded({ ...r, itemKey: secondKey });
      });
    return () => {
      live = false;
    };
  }, [secondKey, apiKey, userID]);
  if (!second) return null;
  if (!loaded || loaded.itemKey !== second.itemKey) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }
  if (loaded.kind !== "pdf") {
    return (
      <p className="p-5 text-muted-foreground text-sm">
        {loaded.kind === "error"
          ? loaded.message
          : "This paper has no PDF in Zotero."}
      </p>
    );
  }
  return (
    <div
      className="relative h-full"
      onPointerDownCapture={() => useIPadPanels.setState({ active: "second" })}
    >
      {active === "second" && <InUse />}
      <PaperReader
        key={second.itemKey}
        paper={{
          id: `zotero:${second.itemKey}`,
          label: second.label,
          data: loaded.data,
          annotations: loaded.annotations,
          zotero: {
            itemKey: second.itemKey,
            attachmentKey: loaded.attachmentKey,
          },
          focus: second.focus,
        }}
        visible
        inline
      />
    </div>
  );
}

/** The reader in use, of two side by side: a line around it, over it. */
export function InUse() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 border-2 border-primary/60"
    />
  );
}
