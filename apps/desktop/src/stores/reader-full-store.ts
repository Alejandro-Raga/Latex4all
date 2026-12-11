import { flushSync } from "react-dom";
import { create } from "zustand";

/**
 * The Library's reader across the whole window: the paper list, the vault
 * and the app's sidebar make way while it's on.
 */
export const useReaderFull = create<{
  on: boolean;
  set: (on: boolean) => void;
}>((set) => ({ on: false, set: (on) => set({ on }) }));

/**
 * Into the full window or out of it, the change eased rather than a jump:
 * the reader grows into (or back from) the room the rest leaves, as the
 * window's view transition draws it. Without one, or with reduced motion
 * asked for, at once.
 */
export function setReaderFull(on: boolean) {
  const store = useReaderFull.getState();
  if (store.on === on) return;
  const apply = () => flushSync(() => store.set(on));
  const doc = document as Document & {
    startViewTransition?: (update: () => void) => unknown;
  };
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (doc.startViewTransition && !still) doc.startViewTransition(apply);
  else apply();
}

/**
 * In a project: the PDF pane across the whole window (the code, the
 * sidebar and the side panels make way), to read a paper or the draft.
 */
export const useEditorFull = create<{ on: boolean }>(() => ({ on: false }));

export function setEditorFull(on: boolean) {
  if (useEditorFull.getState().on === on) return;
  const apply = () => flushSync(() => useEditorFull.setState({ on }));
  const doc = document as Document & {
    startViewTransition?: (update: () => void) => unknown;
  };
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (doc.startViewTransition && !still) doc.startViewTransition(apply);
  else apply();
}

/**
 * The reader's bars on the iPad: they make way while you read on (scroll
 * down) and come back when you scroll up or tap the page.
 */
export const useReaderChrome = create<{ hidden: boolean }>(() => ({
  hidden: false,
}));

/** A side of the screen a panel slides in from. */
export type Edge = "left" | "right" | "top" | "bottom";

/**
 * The iPad's Library page around a paper read across the screen: the
 * library list slid over it (from `edges.library`), and a pane beside it
 * (from `edges.side`) holding the paper's note or a second paper. The
 * edges follow the Library's own arrangement (swapped, stacked).
 */
export interface IPadPanels {
  library: boolean;
  side: "note" | "notebook" | "paper" | null;
  /** The vault's side last shown (the Vault button brings it back). */
  lastSide?: "note" | "paper";
  /** The paper read, whose note the pane shows; its name. */
  itemKey?: string;
  label?: string;
  /** The paper read beside it. */
  second?: {
    itemKey: string;
    label: string;
    /** Where in it to show (a note's "p. 4" link). */
    focus?: { annotationKey: string | null; page: number | null; at: number };
  };
  /** The next paper picked in the library opens beside, not in place. */
  picking: boolean;
  /** The reader or notebook last touched (Pencil gestures go to it). */
  active: "main" | "second" | "notebook";
  edges: { library: Edge; side: Edge };
  /** Where the pane goes, chosen in its bar: null follows the Library's
   *  arrangement. */
  place: Edge | null;
}

export const useIPadPanels = create<IPadPanels>(() => ({
  library: false,
  side: null,
  picking: false,
  active: "main",
  edges: { library: "left", side: "right" },
  place: placeSaved(),
}));

const PLACE_KEY = "ipad-side-place";
function placeSaved(): Edge | null {
  try {
    const p = localStorage.getItem(PLACE_KEY);
    return p === "left" || p === "right" || p === "top" || p === "bottom"
      ? p
      : null;
  } catch {
    return null;
  }
}

/** The pane put on a side of the paper (null: as the Library is arranged). */
export function setSidePlace(place: Edge | null) {
  useIPadPanels.setState({ place });
  try {
    if (place) localStorage.setItem(PLACE_KEY, place);
    else localStorage.removeItem(PLACE_KEY);
  } catch {
    // For this session.
  }
}

/** Everything around the paper put away (it was closed, or the page left). */
export function resetIPadPanels() {
  useIPadPanels.setState({
    library: false,
    side: null,
    second: undefined,
    picking: false,
    active: "main",
  });
}
