import type { PdfMark } from "@/lib/annotations/pdf-placement";
import { liveViewers } from "@/lib/mupdf/viewers";
import { useSettingsStore } from "@/stores/settings-store";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { citationAt } from "@/lib/plan/references";
import {
  getMupdfClient,
  type PdfOutlineEntry,
  type PdfSearchHit,
} from "@/lib/mupdf/mupdf-client";
import { PdfSearchBar } from "./pdf-search";
import { freshSamples, inkOutline } from "./ink-tools";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { markAt, usePdfMarks } from "./use-pdf-annotations";
import {
  useCallback,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import {
  ArrowLeftIcon,
  CheckIcon,
  LoaderIcon,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  getCachedDocument,
  getOrOpenDocument,
} from "@/lib/mupdf/pdf-doc-cache";
import { LOCAL_ZOOM_SHORTCUTS_ATTR } from "@/lib/app-zoom";
import { MupdfPage, usePinchSharpen } from "./mupdf-page";
import { PagedStage } from "./paged-stage";
import { ReadingProgress } from "./reading-progress";
import { activity } from "@/lib/debug/frame-watch";
import { createLogger } from "@/lib/debug/logger";
import { APP_VISIBILITY_RESTORED } from "@/lib/debug/log-store";
import type { PageSize } from "@/lib/mupdf/types";
import { Button } from "@/components/ui/button";
import {
  comfortBackground,
  comfortFilter,
  PDF_THEMES,
  PLAIN_COMFORT,
  type PdfComfort,
  type PdfTheme,
  pdfTheme,
} from "@/lib/pdf-themes";
import { pdfSelectionText } from "@/lib/mupdf/selection-text";
import {
  caretFinder,
  caretNear,
  type TextPos,
  textSelector,
  selectionLineRects,
} from "@/lib/mupdf/text-layer-selection";

const log = createLogger("pdf-viewer");

const MIN_PDF_SCALE = 0.25;
const MAX_PDF_SCALE = 4;
const MOUSE_WHEEL_ZOOM_SENSITIVITY = 0.00125;
const TRACKPAD_PINCH_ZOOM_SENSITIVITY = 0.012;
const MAX_MOUSE_WHEEL_FACTOR_PER_EVENT = 1.22;
const MAX_TRACKPAD_PINCH_FACTOR_PER_EVENT = 1.28;

type WebKitGestureEvent = Event & {
  scale?: number;
  clientX?: number;
  clientY?: number;
};

function clampPdfScale(value: number): number {
  return Math.max(MIN_PDF_SCALE, Math.min(MAX_PDF_SCALE, value));
}

function isModifiedZoomWheel(event: WheelEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey;
}

/** A place in the document: a page, and how far down it, in points. */
interface LinkStop {
  page: number;
  offset: number;
}

function isWheelInsidePdfViewer(
  event: WheelEvent,
  container: HTMLElement,
): boolean {
  if (event.target instanceof Node && container.contains(event.target)) {
    return true;
  }

  if (
    event
      .composedPath()
      .some((target) => target instanceof Node && container.contains(target))
  ) {
    return true;
  }

  const rect = container.getBoundingClientRect();
  return (
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  );
}

function isTrackpadPinchWheel(
  event: WheelEvent,
  isCtrlKeyDown: boolean,
  isMetaKeyDown: boolean,
): boolean {
  return (
    event.ctrlKey &&
    !event.metaKey &&
    !isCtrlKeyDown &&
    !isMetaKeyDown &&
    event.deltaMode === WheelEvent.DOM_DELTA_PIXEL &&
    Math.abs(event.deltaX) < 1 &&
    event.deltaZ === 0
  );
}

function clampZoomFactor(factor: number, maxFactor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.max(1 / maxFactor, Math.min(maxFactor, factor));
}

function getWheelZoomFactor(
  event: WheelEvent,
  isTrackpadPinch: boolean,
): number {
  if (event.deltaY === 0) return 1;

  if (
    !isTrackpadPinch &&
    (event.deltaMode === WheelEvent.DOM_DELTA_LINE ||
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE)
  ) {
    return event.deltaY < 0 ? 1.16 : 1 / 1.16;
  }

  const sensitivity = isTrackpadPinch
    ? TRACKPAD_PINCH_ZOOM_SENSITIVITY
    : MOUSE_WHEEL_ZOOM_SENSITIVITY;
  const maxFactor = isTrackpadPinch
    ? MAX_TRACKPAD_PINCH_FACTOR_PER_EVENT
    : MAX_MOUSE_WHEEL_FACTOR_PER_EVENT;

  return clampZoomFactor(Math.exp(-event.deltaY * sensitivity), maxFactor);
}

interface PageZoomAnchor {
  pageNumber: number;
  pdfX: number;
  pdfY: number;
}

interface PendingZoomScroll {
  anchorClientX: number;
  anchorClientY: number;
  pageAnchor: PageZoomAnchor | null;
  fallbackAnchorX: number;
  fallbackAnchorY: number;
  fallbackRatio: number;
  nextScale: number;
  containerLeft: number;
  containerTop: number;
}

function findPageZoomAnchor(
  container: HTMLElement,
  clientX: number,
  clientY: number,
  scale: number,
): PageZoomAnchor | null {
  if (scale <= 0) return null;

  const pages = Array.from(container.querySelectorAll(".mupdf-page"));
  let bestPage: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const page of pages) {
    const el = page as HTMLElement;
    const rect = el.getBoundingClientRect();
    const distance =
      clientY >= rect.top && clientY <= rect.bottom
        ? 0
        : Math.min(
            Math.abs(clientY - rect.top),
            Math.abs(clientY - rect.bottom),
          );

    if (distance < bestDistance) {
      bestDistance = distance;
      bestPage = el;
    }
  }

  if (!bestPage) return null;

  const pageNumber = parseInt(
    bestPage.getAttribute("data-page-number") || "0",
    10,
  );
  if (!pageNumber) return null;

  const rect = bestPage.getBoundingClientRect();
  return {
    pageNumber,
    pdfX: (clientX - rect.left) / scale,
    pdfY: (clientY - rect.top) / scale,
  };
}
/** Module-level scroll position cache: rootFileId → page number */
const scrollPositionCache = new Map<string, number>();

/** Clear all cached scroll positions (e.g., on project close). */
export function clearScrollPositionCache(): void {
  scrollPositionCache.clear();
}

export interface PdfTextSelection {
  text: string;
  pageNumber: number;
  position: { top: number; left: number };
  /** Top of the selection's first line, in the window. */
  firstTop?: number;
  pdfX: number;
  pdfY: number;
  /**
   * The selected lines on that page, in PDF coordinates with the origin at
   * the bottom left ([x1, y1, x2, y2]) — the form Zotero stores highlights in.
   */
  rects: [number, number, number, number][];
  /** Height of that page in PDF points. */
  pageHeight: number;
}

export interface CaptureResult {
  dataUrl: string;
  pageNumber: number;
  pdfX: number;
  pdfY: number;
}

/** A highlight/underline mark to overlay on a rendered page — currently sourced
 * from Zotero annotations, but generic to any 0-based page index + PDF-space rects. */
export interface PdfAnnotationRect {
  /** Zotero's key for it, so a link can bring it into view. */
  key?: string;
  /** What it covers, the note on it and its page label (from Zotero). */
  text?: string;
  comment?: string;
  pageLabel?: string;
  pageIndex: number;
  rects: [number, number, number, number][];
  color: string;
  type: "highlight" | "underline" | "ink" | "image";
  /** On a PDF rebuilt since: its words aren't in this version. */
  stale?: boolean;
  /** Ink: the strokes, each [x1, y1, x2, y2, …] in PDF points (origin at
   * the bottom left, as Zotero keeps them), and their width. `rects` then
   * holds the box around them, for finding and tapping it. */
  paths?: number[][];
  width?: number;
  /** Ink's pen (a plain line when absent) and, for a fountain pen, each
   * point's width as a share of `width`. */
  tool?: "pen" | "fountain" | "highlighter";
  pressures?: number[][];
}

interface PdfViewerProps {
  data: Uint8Array;
  scale: number;
  /** Root file ID for scroll position caching across file switches. */
  rootFileId?: string;
  /** Whether this viewer is currently the active/visible one (for keep-alive). */
  isActive?: boolean;
  /** Highlight/underline marks to overlay, e.g. imported from Zotero. */
  annotations?: PdfAnnotationRect[];
  /** Draw the project's highlights and notes over the pages (the project root). */
  notesProjectRoot?: string;
  /** The highlights and notes currently placed on the PDF. */
  onNotesChange?: (marks: PdfMark[]) => void;
  /** The pointer is over a highlight or note (null: over none). */
  onNoteHover?: (id: string | null, clientX: number, clientY: number) => void;
  /** Controlled — each call site owns (and can persist) its own look, so
   * changing it in one viewer never affects another. */
  theme: PdfTheme;
  onThemeChange: (theme: PdfTheme) => void;
  onError?: (error: string) => void;
  onLoadSuccess?: (numPages: number) => void;
  onScaleChange?: (scale: number) => void;
  onTextClick?: (text: string) => void;
  onSynctexClick?: (page: number, x: number, y: number) => void;
  onTextSelect?: (selection: PdfTextSelection | null) => void;
  /** Drawing with the Apple Pencil (iPad): its ink, or off. A finger still
   *  scrolls. */
  drawing?: {
    color: string;
    width: number;
    tool: "pen" | "fountain" | "highlighter" | "eraser";
  } | null;
  /** A stroke drawn: its points [x1, y1, x2, y2, …] in PDF points (origin
   *  bottom left), on its page; for a fountain pen, each point's width as
   *  a share of the pen's (from how hard the Pencil pressed). */
  onInk?: (stroke: {
    pageIndex: number;
    path: number[];
    pageHeight: number;
    pressures?: number[];
  }) => void;
  /** A highlighter stroke along text: the words it went over, to be
   *  highlighted as a selection is (instead of kept as a drawing). */
  onHighlighterText?: (selection: PdfTextSelection) => void;
  /** A highlighter drawn round an area (a rough box or oval): that area of
   *  the page, its one rect in PDF coordinates, to keep as Zotero keeps a
   *  "select area" (a figure, a table). */
  onHighlighterArea?: (area: PdfTextSelection) => void;
  /** The eraser over points (PDF points, [x, y]) on a page, a frame's
   *  worth at a time: ink within `radius` of them goes; and when it's
   *  lifted. */
  onErase?: (at: {
    pageIndex: number;
    points: [number, number][];
    radius: number;
  }) => void;
  onEraseEnd?: () => void;
  /** The pages scrolled by (pixels; down is positive). */
  onScrollBy?: (dy: number) => void;
  /** A tap on a page that did nothing else (no highlight, link or
   *  selection there). */
  onPageTap?: () => void;
  /** A citation tapped ("[12]", "(Rossman, 1998)"), a link or not: the
   *  reader shows its reference. */
  onCitationTap?: (cite: {
    text: string;
    pageNumber: number;
    position: { left: number; top: number };
  }) => void;
  onFirstPageSize?: (width: number, height: number) => void;
  onContainerResize?: (width: number, height: number) => void;
  onCurrentPageChange?: (page: number) => void;
  scrollToPageRef?: React.RefObject<((page: number) => void) | null>;
  /** Brings an annotation (by key) to the middle of the view and flashes
   *  it; false while its page isn't laid out yet, or if there's no such. */
  focusAnnotationRef?: React.RefObject<((key: string) => boolean) | null>;
  /** Opens the search bar (the reader's Find button). */
  searchOpenRef?: React.RefObject<(() => void) | null>;
  /** The paper's table of contents, once it's open (empty when it has
   *  none), and a way to go to one of its places. */
  onOutline?: (entries: PdfOutlineEntry[]) => void;
  goToRef?: React.RefObject<((page: number, y?: number) => void) | null>;
  /** A right-click on one of `annotations` (one with a key). */
  onAnnotationContextMenu?: (
    annotation: PdfAnnotationRect,
    at: { left: number; top: number },
  ) => void;
  captureMode?: boolean;
  onCapture?: (result: CaptureResult) => void;
  onCancelCapture?: () => void;
  /** Scrolled down, or turned like a book's pages (one upright, two on its
   *  side). The choice is offered in Page colors when it can be changed. */
  pageLayout?: "scroll" | "pages";
  onPageLayoutChange?: (layout: "scroll" | "pages") => void;
  /** Where you are in it (chapter, page of how many, a bar to move
   *  through it), shown with the reader's controls. */
  progress?: boolean;
  /** The progress bar slid away (the reader's bars hidden). */
  progressHidden?: boolean;
  /** A page turned by hand (pages layout). */
  onPageTurn?: () => void;
}

export function PdfViewer({
  data,
  scale,
  rootFileId,
  isActive = true,
  annotations,
  notesProjectRoot,
  onNotesChange,
  onNoteHover,
  theme,
  onThemeChange,
  onError,
  onLoadSuccess,
  onScaleChange,
  onTextClick,
  onSynctexClick,
  onTextSelect,
  drawing,
  onInk,
  onErase,
  onEraseEnd,
  onScrollBy,
  onPageTap,
  onCitationTap,
  onHighlighterText,
  onHighlighterArea,
  onFirstPageSize,
  onContainerResize,
  onCurrentPageChange,
  pageLayout = "scroll",
  onPageLayoutChange,
  progress,
  progressHidden,
  onPageTurn,
  scrollToPageRef,
  focusAnnotationRef,
  searchOpenRef,
  onOutline,
  goToRef,
  onAnnotationContextMenu,
  captureMode = false,
  onCapture,
  onCancelCapture,
}: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const [pageSizes, setPageSizes] = useState<PageSize[]>([]);
  const pageSizesRef = useRef(pageSizes);
  pageSizesRef.current = pageSizes;
  const [visiblePages, setVisiblePages] = useState<Set<number>>(new Set());
  const look = pdfTheme(theme);
  // Warmth, brightness and contrast: each page color keeps its own.
  const comfort = useSettingsStore(
    (s) => s.pdfComfortByTheme[look.id] ?? PLAIN_COMFORT,
  );
  const setThemeComfort = useSettingsStore((s) => s.setPdfComfort);
  const setComfort = (c: PdfComfort) => setThemeComfort(look.id, c);
  const appColors = useAppPageColors(Boolean(look.recolor));
  // A dark page (a dark look, or the app theme's when it's dark): marks on
  // it are drawn in their own colors, not multiplied into the dark.
  const darkPage =
    look.dark ||
    (Boolean(look.recolor) &&
      !!appColors &&
      (() => {
        const hex = appColors.slice(1, 7);
        const [r, g, b] = [0, 2, 4].map((i) =>
          Number.parseInt(hex.slice(i, i + 2), 16),
        );
        return (r * 299 + g * 587 + b * 114) / 255000 < 0.45;
      })());
  const [loading, setLoading] = useState(true);
  const docIdRef = useRef(0);
  // Pages turned like a book's: the page shown, instead of a scroll.
  const paged = pageLayout === "pages";
  const pagedRef = useRef(paged);
  pagedRef.current = paged;
  const [bookPage, setBookPage] = useState(1);
  const bookPageRef = useRef(1);
  bookPageRef.current = bookPage;
  const turnRef = useRef<((dir: 1 | -1) => void) | null>(null);
  /** The page at the top while scrolling: where pages start when switched to. */
  const scrolledPageRef = useRef(1);
  /** The page scrolled to, for the progress bar (paged: bookPage). */
  const [scrolledPage, setScrolledPage] = useState(1);
  const [outlineEntries, setOutlineEntries] = useState<PdfOutlineEntry[]>([]);
  /** docIdRef as state, so placing highlights follows a newly opened PDF. */
  const [loadedDocId, setLoadedDocId] = useState(0);
  const marks = usePdfMarks({
    docId: loadedDocId,
    projectRoot: notesProjectRoot ?? null,
    enabled: Boolean(notesProjectRoot) && isActive,
  });
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const onNotesChangeRef = useRef(onNotesChange);
  onNotesChangeRef.current = onNotesChange;
  const onNoteHoverRef = useRef(onNoteHover);
  onNoteHoverRef.current = onNoteHover;
  useEffect(() => {
    onNotesChangeRef.current?.(marks);
  }, [marks]);
  const marksByPage = useMemo(() => {
    const map = new Map<number, PdfMark[]>();
    for (const mark of marks) {
      const list = map.get(mark.pageIndex) ?? [];
      list.push(mark);
      map.set(mark.pageIndex, list);
    }
    return map;
  }, [marks]);
  const loadGenRef = useRef(0);

  // Finding text (pdf-search.tsx): what's sought, where it is, which one's
  // shown; the marks on each page.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [searchCurrent, setSearchCurrent] = useState(0);
  const [searching, setSearching] = useState(false);
  const searchByPage = useMemo(() => {
    const map = new Map<
      number,
      { rect: [number, number, number, number]; current: boolean }[]
    >();
    if (!searchOpen) return map;
    searchHits.forEach((hit, i) => {
      const list = map.get(hit.page) ?? [];
      for (const rect of hit.rects) {
        list.push({ rect, current: i === searchCurrent });
      }
      map.set(hit.page, list);
    });
    return map;
  }, [searchOpen, searchHits, searchCurrent]);
  // Each page's marks; a page whose marks didn't change keeps the same
  // list, so it isn't drawn again (a stroke drawn on one page redrew all).
  const byPageBefore = useRef(new Map<number, PdfAnnotationRect[]>());
  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfAnnotationRect[]>();
    for (const ann of annotations ?? []) {
      const list = map.get(ann.pageIndex);
      if (list) list.push(ann);
      else map.set(ann.pageIndex, [ann]);
    }
    const before = byPageBefore.current;
    for (const [page, list] of map) {
      const was = before.get(page);
      if (
        was &&
        was.length === list.length &&
        was.every((a, i) => a === list[i])
      )
        map.set(page, was);
    }
    byPageBefore.current = map;
    return map;
  }, [annotations]);

  const scaleRef = useRef(scale);
  const rootRef = useRef<HTMLDivElement>(null);
  // Set when the last press became a drag, so it doesn't also follow a link.
  const draggedRef = useRef(false);
  // Drawing (iPad): what's drawn with, the stroke under way, and its line on
  // screen while the Pencil is down (set directly: it follows the Pencil
  // faster than a re-render would).
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  const onInkRef = useRef(onInk);
  onInkRef.current = onInk;
  const onEraseRef = useRef(onErase);
  onEraseRef.current = onErase;
  const onEraseEndRef = useRef(onEraseEnd);
  onEraseEndRef.current = onEraseEnd;
  /** When the progress line last jumped somewhere. */
  const jumpedAt = useRef(0);
  const onScrollByRef = useRef(onScrollBy);
  onScrollByRef.current = onScrollBy;
  const onPageTapRef = useRef(onPageTap);
  onPageTapRef.current = onPageTap;
  // The Pencil hovering over the page while drawing (iPads that sense it):
  // a dot where it will touch, the pen's size and color, or the eraser's
  // ring, as note-taking apps show.
  const hoverRef = useRef<SVGCircleElement>(null);
  const drawingOn = Boolean(drawing);
  useEffect(() => {
    const container = containerRef.current;
    const root = rootRef.current;
    if (!container || !root || !drawingOn) return;
    const hide = () => {
      if (hoverRef.current) hoverRef.current.style.display = "none";
    };
    const move = (e: PointerEvent) => {
      const dot = hoverRef.current;
      const pen = drawingRef.current;
      if (!dot || !pen) return;
      if (e.pointerType !== "pen" || e.buttons !== 0) return hide();
      const page = (e.target as Element | null)?.closest?.(".mupdf-page");
      const size = page
        ? pageSizesRef.current[
            Number(page.getAttribute("data-page-number")) - 1
          ]
        : undefined;
      if (!page || !size) return hide();
      const box = root.getBoundingClientRect();
      const perPoint = page.getBoundingClientRect().width / size.width;
      const r =
        pen.tool === "eraser"
          ? pen.width / 2
          : Math.max(1.5, (pen.width * perPoint) / 2);
      dot.setAttribute("cx", String(e.clientX - box.left));
      dot.setAttribute("cy", String(e.clientY - box.top));
      dot.setAttribute("r", String(r));
      dot.style.display = "";
    };
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerdown", hide);
    container.addEventListener("pointerleave", hide);
    return () => {
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerdown", hide);
      container.removeEventListener("pointerleave", hide);
    };
  }, [drawingOn]);
  // Counted while on screen (two papers share the pages' memory), and kept
  // centred across when its width changes (a pane comes in beside it): the
  // page stays where it was rather than sliding to the left.
  useEffect(() => {
    liveViewers.count++;
    return () => {
      liveViewers.count--;
    };
  }, []);
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !IS_IPAD) return;
    let width = container.clientWidth;
    let centre = 0.5;
    const remember = () => {
      if (container.scrollWidth > 0)
        centre =
          (container.scrollLeft + container.clientWidth / 2) /
          container.scrollWidth;
    };
    container.addEventListener("scroll", remember, { passive: true });
    const seen = new ResizeObserver(() => {
      if (Math.abs(container.clientWidth - width) < 4) return;
      width = container.clientWidth;
      container.scrollLeft = Math.max(
        0,
        centre * container.scrollWidth - container.clientWidth / 2,
      );
    });
    seen.observe(container);
    return () => {
      container.removeEventListener("scroll", remember);
      seen.disconnect();
    };
  }, []);
  const onHighlighterTextRef = useRef(onHighlighterText);
  onHighlighterTextRef.current = onHighlighterText;
  const onHighlighterAreaRef = useRef(onHighlighterArea);
  onHighlighterAreaRef.current = onHighlighterArea;
  const onCitationTapRef = useRef(onCitationTap);
  onCitationTapRef.current = onCitationTap;
  // A citation tapped: its reference, instead of following its link (a
  // jump to the bibliography and back) or anything else a tap does there.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // A citation at a point (a tap's, or a click's): its bubble shown, and
    // true, so the tap does nothing else (its link isn't followed).
    const tryCitation = (
      clientX: number,
      clientY: number,
      target: Element | null,
    ): boolean => {
      const show = onCitationTapRef.current;
      if (!show) return false;
      // On a link inside the paper (a citation's, to the bibliography): the
      // link's own middle, as a finger's tap is given to the link near it.
      const link = target?.closest?.(".mupdf-link-layer a");
      // A link out of the paper (a web page) is followed; one inside it,
      // to a page or a named place ("#nameddest=cite.nye2023"), may be a
      // citation's.
      if (link?.getAttribute("data-external")) return false;
      let x = clientX;
      let y = clientY;
      if (link) {
        const r = link.getBoundingClientRect();
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }
      const selector = textSelector(container);
      const at = selector.at(x, y);
      const line = at && selector.lineBox(at);
      // On the line itself, not merely the nearest one to a tap in a margin
      // (a finger's tap has more room).
      const slack = IS_IPAD ? 12 : 4;
      if (
        !at ||
        !line ||
        y < line.top - slack ||
        y > line.bottom + slack ||
        x < line.left - slack ||
        x > line.right + slack
      )
        return false;
      // The line with the ones before and after it, as a citation may be
      // broken across lines ("(Cohen & Levinthal, 1990; Zahra &" …).
      const lineEl = at.node.parentElement;
      const sibling = (el: Element | null | undefined) =>
        el?.tagName.toLowerCase() === "text" ? (el.textContent ?? "") : "";
      const before = sibling(lineEl?.previousElementSibling);
      const after = sibling(lineEl?.nextElementSibling);
      const joined = [before, at.node.data, after].join(" ");
      const base = before.length + 1;
      // The letter tapped, or one beside it (a finger covers several).
      const near = IS_IPAD || link ? [0, -1, 1, -2, 2, -3, 3] : [0];
      let text: string | null = null;
      for (const d of near) {
        const i = at.offset + d;
        if (i < 0 || i > at.node.length) continue;
        text = citationAt(joined, base + i, Boolean(link));
        if (text) break;
      }
      if (!text) return false;
      window.getSelection()?.removeAllRanges();
      show({
        text,
        pageNumber: at.page + 1,
        position: { left: x, top: line.bottom + 6 },
      });
      return true;
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (draggedRef.current) return; // the end of a drag across text
      if (!tryCitation(e.clientX, e.clientY, e.target as Element | null))
        return;
      e.preventDefault();
      e.stopPropagation();
    };
    // On the iPad, the tap itself: a finger lifted where it went down, soon
    // after. Its click (and the link's jump) is cancelled when it was on a
    // citation.
    let tap: { x: number; y: number; at: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches.length === 1 ? e.touches[0] : null;
      tap =
        t && (t as Touch & { touchType?: string }).touchType !== "stylus"
          ? { x: t.clientX, y: t.clientY, at: e.timeStamp }
          : null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const start = tap;
      tap = null;
      if (!start || !t || e.touches.length > 0) return;
      if (
        Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10 ||
        e.timeStamp - start.at > 350
      )
        return;
      const target = document.elementFromPoint(t.clientX, t.clientY);
      if (tryCitation(t.clientX, t.clientY, target)) e.preventDefault();
    };
    container.addEventListener("click", onClick, true);
    if (IS_IPAD) {
      container.addEventListener("touchstart", onTouchStart, {
        passive: true,
      });
      container.addEventListener("touchend", onTouchEnd, { passive: false });
    }
    return () => {
      container.removeEventListener("click", onClick, true);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchend", onTouchEnd);
    };
  }, []);
  // The pages' scroll, told as it moves (the iPad reader's bars follow it).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let last = container.scrollTop;
    const onScroll = () => {
      const dy = container.scrollTop - last;
      last = container.scrollTop;
      // A jump from the progress line isn't reading on: the bars stay.
      if (Date.now() - jumpedAt.current < 800) return;
      if (dy) onScrollByRef.current?.(dy);
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, []);
  const livePathRef = useRef<SVGPathElement | null>(null);
  // A selection handle being dragged (iPad): the end of the selection that
  // stays where it is.
  const handleFixedRef = useRef<{ node: Node; offset: number } | null>(null);
  const handleSelectorRef = useRef<ReturnType<typeof textSelector> | null>(
    null,
  );
  const handleFocusRef = useRef<TextPos | null>(null);
  const handleFrameRef = useRef(0);
  /** A selection handle dragged to a point (iPad): that end follows it;
   * let go, the selection is reported as a mouse selection is. */
  const dragHandle = useCallback(
    (which: "start" | "end", x: number, y: number, done: boolean) => {
      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || !sel.rangeCount) return;
      if (!handleFixedRef.current) {
        const r = sel.getRangeAt(0);
        handleFixedRef.current =
          which === "start"
            ? { node: r.endContainer, offset: r.endOffset }
            : { node: r.startContainer, offset: r.startOffset };
      }
      const fixed = handleFixedRef.current;
      handleSelectorRef.current ??= textSelector(container);
      const selector = handleSelectorRef.current;
      const fixedPos = selector.locate(fixed.node, fixed.offset);
      // Drawn from the two ends while dragging; the page's own selection
      // set when the handle is let go.
      const move = () => {
        handleFrameRef.current = 0;
        const at = selector.at(x, y);
        if (!at) return;
        handleFocusRef.current = at;
        const root = contentRef.current?.getBoundingClientRect();
        if (fixedPos && root && !done) {
          setSelectionBoxes(
            selector.boxes(fixedPos, at).map((r) => ({
              left: r.left - root.left,
              top: r.top - root.top,
              width: r.width,
              height: r.height,
            })),
          );
        }
        if (done || !fixedPos) {
          sel.setBaseAndExtent(fixed.node, fixed.offset, at.node, at.offset);
        }
      };
      if (handleFrameRef.current) cancelAnimationFrame(handleFrameRef.current);
      if (!done) {
        handleFrameRef.current = requestAnimationFrame(move);
        return;
      }
      move();
      handleFixedRef.current = null;
      handleSelectorRef.current = null;
      handleFocusRef.current = null;
      container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    },
    [],
  );
  // The selection, drawn by us: the page filter would recolour the
  // browser's own highlight (near invisible on dark and sepia pages).
  const [selectionBoxes, setSelectionBoxes] = useState<
    { left: number; top: number; width: number; height: number }[]
  >([]);
  // Places you followed a link from, newest last, for Back.
  const [linkTrail, setLinkTrail] = useState<LinkStop[]>([]);
  const linkTrailRef = useRef<LinkStop[]>([]);
  scaleRef.current = scale;
  const renderedScaleRef = useRef(scale);
  const pendingZoomScrollRef = useRef<PendingZoomScroll | null>(null);
  const ctrlKeyDownRef = useRef(false);
  const metaKeyDownRef = useRef(false);
  const touchPinchRef = useRef<{
    distance: number;
    scale: number;
    x: number;
    y: number;
  } | null>(null);
  const gesturePinchRef = useRef<{ scale: number } | null>(null);
  const synctexClickRef = useRef(onSynctexClick);
  synctexClickRef.current = onSynctexClick;
  const textSelectRef = useRef(onTextSelect);
  textSelectRef.current = onTextSelect;

  // Scroll preservation across recompile
  const isFirstLoad = useRef(true);
  const savedPageRef = useRef<number>(0);

  // Increment on app-visibility-restored to force IntersectionObserver reconnection
  const [focusGen, setFocusGen] = useState(0);
  useEffect(() => {
    const handleRestore = () => setFocusGen((g) => g + 1);
    window.addEventListener(APP_VISIBILITY_RESTORED, handleRestore);
    return () =>
      window.removeEventListener(APP_VISIBILITY_RESTORED, handleRestore);
  }, []);

  useLayoutEffect(() => {
    renderedScaleRef.current = scale;

    const pending = pendingZoomScrollRef.current;
    if (!pending || Math.abs(pending.nextScale - scale) > 0.001) return;
    pendingZoomScrollRef.current = null;

    // A pinch's stretch, kept until now: taken off in the frame the pages
    // have their new size (taken off at the lift, the pages showed at the
    // old size for a frame, then jumped).
    const stretched = contentRef.current;
    if (stretched?.style.transform) {
      stretched.style.transform = "";
      stretched.style.willChange = "";
    }
    if (stretched) delete stretched.dataset.pinching;
    // Drawn at the new size from here (the sharper pictures stay shown
    // until those come).
    if (usePinchSharpen.getState().boost !== 1)
      usePinchSharpen.setState({ boost: 1 });

    const container = containerRef.current;
    if (!container) return;

    if (pending.pageAnchor) {
      const pageEl = container.querySelector(
        `.mupdf-page[data-page-number="${pending.pageAnchor.pageNumber}"]`,
      ) as HTMLElement | null;
      if (pageEl) {
        const pageRect = pageEl.getBoundingClientRect();
        container.scrollLeft +=
          pageRect.left +
          pending.pageAnchor.pdfX * scale -
          pending.anchorClientX;
        container.scrollTop +=
          pageRect.top +
          pending.pageAnchor.pdfY * scale -
          pending.anchorClientY;
        return;
      }
    }

    container.scrollLeft =
      pending.fallbackAnchorX * pending.fallbackRatio -
      (pending.anchorClientX - pending.containerLeft);
    container.scrollTop =
      pending.fallbackAnchorY * pending.fallbackRatio -
      (pending.anchorClientY - pending.containerTop);
  }, [scale]);

  // Keep-alive scroll save/restore
  const savedScrollTop = useRef(0);
  const prevIsActive = useRef(isActive);
  useEffect(() => {
    if (prevIsActive.current && !isActive) {
      // Becoming hidden → save scrollTop
      if (containerRef.current) {
        savedScrollTop.current = containerRef.current.scrollTop;
      }
    } else if (!prevIsActive.current && isActive) {
      // Becoming visible → restore scrollTop
      const scrollVal = savedScrollTop.current;
      if (containerRef.current && scrollVal > 0) {
        // Use rAF to ensure layout is computed after visibility change
        requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.scrollTop = scrollVal;
          }
        });
      }
    }
    prevIsActive.current = isActive;
  }, [isActive]);

  // Capture drag state
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);
  const [dragPageNum, setDragPageNum] = useState(0);

  const numPages = pageSizes.length;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Control") ctrlKeyDownRef.current = true;
      if (event.key === "Meta") metaKeyDownRef.current = true;
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Control") ctrlKeyDownRef.current = false;
      if (event.key === "Meta") metaKeyDownRef.current = false;
    };
    const resetModifierState = () => {
      ctrlKeyDownRef.current = false;
      metaKeyDownRef.current = false;
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", resetModifierState);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", resetModifierState);
    };
  }, []);

  function getVisiblePage(): number {
    if (pagedRef.current) return bookPageRef.current;
    const container = containerRef.current;
    if (!container) return 1;
    const pages = container.querySelectorAll(".mupdf-page");
    if (pages.length === 0) return 1;
    const containerRect = container.getBoundingClientRect();
    for (const page of pages) {
      const el = page as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.bottom > containerRect.top + 50) {
        return parseInt(el.getAttribute("data-page-number") || "1", 10);
      }
    }
    return 1;
  }

  /** Where the view is: the page at the top, and how far into it, in points. */
  function viewPosition(container: HTMLElement): LinkStop {
    const page = getVisiblePage();
    const el = container.querySelector(
      `[data-page-number="${page}"]`,
    ) as HTMLElement | null;
    const offset = el
      ? (container.getBoundingClientRect().top -
          el.getBoundingClientRect().top) /
        scaleRef.current
      : 0;
    return { page, offset };
  }

  /** Scroll so a point `y` points down the page sits `margin` px from the top. */
  function scrollToPoint(
    container: HTMLElement,
    page: number,
    y: number,
    margin = 16,
  ) {
    if (pagedRef.current) {
      setBookPage(
        Math.max(1, Math.min(page, pageSizesRef.current.length || page)),
      );
      return;
    }
    const el = container.querySelector(
      `[data-page-number="${page}"]`,
    ) as HTMLElement | null;
    if (!el) return;
    container.scrollTop +=
      el.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      y * scaleRef.current -
      margin;
  }

  // The search: run a moment after typing stops, in the PDF worker; the
  // first place found from the page you're on is shown.
  useEffect(() => {
    if (!searchOpenRef) return;
    searchOpenRef.current = () => setSearchOpen(true);
  });
  // The table of contents, read once the document is open; a place in it
  // shown near the top of the view.
  const onOutlineRef = useRef(onOutline);
  onOutlineRef.current = onOutline;
  useEffect(() => {
    if (loadedDocId <= 0) return;
    let live = true;
    getMupdfClient()
      .getOutline(loadedDocId)
      .then((entries) => {
        if (!live) return;
        setOutlineEntries(entries);
        onOutlineRef.current?.(entries);
      })
      .catch(() => {
        setOutlineEntries([]);
        onOutlineRef.current?.([]);
      });
    return () => {
      live = false;
    };
  }, [loadedDocId]);
  useEffect(() => {
    if (!goToRef) return;
    goToRef.current = (page, y = 0) => {
      const container = containerRef.current;
      if (container) scrollToPoint(container, page + 1, y, 24);
    };
  });
  useEffect(() => {
    const query = searchQuery.trim();
    if (!searchOpen || !query || docIdRef.current <= 0) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let live = true;
    const timer = window.setTimeout(() => {
      getMupdfClient()
        .searchDocument(docIdRef.current, query)
        .then((hits) => {
          if (!live) return;
          setSearchHits(hits);
          setSearching(false);
          const here = getVisiblePage() - 1;
          const first = hits.findIndex((h) => h.page >= here);
          if (hits.length) goToHitRef.current(first < 0 ? 0 : first, hits);
        })
        .catch(() => {
          if (live) setSearching(false);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [searchQuery, searchOpen]);
  const goToHit = (index: number, hits = searchHits) => {
    const hit = hits[index];
    const container = containerRef.current;
    if (!hit || !container) return;
    setSearchCurrent(index);
    // A third of the way down, so the lines before it show too.
    scrollToPoint(
      container,
      hit.page + 1,
      hit.rects[0][1],
      container.clientHeight / 3,
    );
  };
  const goToHitRef = useRef(goToHit);
  goToHitRef.current = goToHit;

  /** Back to where the last followed link was clicked. */
  const linkBack = () => {
    const container = containerRef.current;
    const stop = linkTrailRef.current[linkTrailRef.current.length - 1];
    if (!container || !stop) return;
    linkTrailRef.current = linkTrailRef.current.slice(0, -1);
    setLinkTrail(linkTrailRef.current);
    scrollToPoint(container, stop.page, stop.offset, 0);
  };
  const linkBackRef = useRef(linkBack);
  linkBackRef.current = linkBack;

  /** Scroll the container so the given page is at the top (with 16px offset). */
  function scrollToPage(container: HTMLElement, page: number): boolean {
    if (pagedRef.current) {
      setBookPage(
        Math.max(1, Math.min(page, pageSizesRef.current.length || page)),
      );
      return true;
    }
    const pageEl = container.querySelector(
      `[data-page-number="${page}"]`,
    ) as HTMLElement | null;
    if (!pageEl) return false;
    const containerRect = container.getBoundingClientRect();
    const pageRect = pageEl.getBoundingClientRect();
    container.scrollTop += pageRect.top - containerRect.top - 16;
    return true;
  }

  const prevRootFileIdRef = useRef<string | undefined>(undefined);

  // Save scroll position when rootFileId is about to change
  useEffect(() => {
    return () => {
      if (prevRootFileIdRef.current && containerRef.current) {
        scrollPositionCache.set(prevRootFileIdRef.current, getVisiblePage());
      }
    };
  }, [rootFileId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load document with MuPDF (using LRU doc cache)
  useEffect(() => {
    const gen = ++loadGenRef.current;
    prevRootFileIdRef.current = rootFileId;

    const pdfData =
      data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);
    // Validate PDF header — must start with %PDF-
    if (
      pdfData.length < 5 ||
      pdfData[0] !== 0x25 ||
      pdfData[1] !== 0x50 ||
      pdfData[2] !== 0x44 ||
      pdfData[3] !== 0x46
    ) {
      log.error("Invalid PDF data: missing %PDF- header", {
        length: pdfData.length,
        firstBytes: Array.from(pdfData.slice(0, 16)),
      });
      setLoading(false);
      onError?.(
        "The file isn't a readable PDF. Compile again to make a new one.",
      );
      return;
    }

    // Fast path: synchronous cache check — avoids async gap, state churn, and re-renders
    const syncResult = getCachedDocument(pdfData);
    if (syncResult && syncResult.docId === docIdRef.current) {
      // Same document already displayed — only restore scroll position on file switch
      isFirstLoad.current = false;
      if (rootFileId) {
        const targetPage = scrollPositionCache.get(rootFileId) ?? 0;
        if (targetPage > 0) {
          requestAnimationFrame(() => {
            const container = containerRef.current;
            if (container) scrollToPage(container, targetPage);
          });
        }
      }
      return;
    }

    // Save scroll position before reloading (for recompile of same file)
    if (containerRef.current && !isFirstLoad.current) {
      savedPageRef.current = getVisiblePage();
      if (contentRef.current) {
        contentRef.current.style.minHeight = `${contentRef.current.scrollHeight}px`;
      }
    }

    // Helper: retry-scroll to a page element with rAF retries
    const scrollToPageEl = (targetPage: number, maxAttempts = 30) => {
      const attempt = (remaining: number) => {
        const container = containerRef.current;
        if (!container || remaining <= 0 || pagedRef.current) {
          if (container && pagedRef.current)
            scrollToPage(container, targetPage);
          if (contentRef.current) contentRef.current.style.minHeight = "";
          return;
        }
        const pageEl = container.querySelector(
          `[data-page-number="${targetPage}"]`,
        ) as HTMLElement | null;
        if (pageEl && pageEl.clientHeight > 0) {
          scrollToPage(container, targetPage);
          if (contentRef.current) contentRef.current.style.minHeight = "";
        } else {
          requestAnimationFrame(() => attempt(remaining - 1));
        }
      };
      requestAnimationFrame(() => attempt(maxAttempts));
    };

    // Synchronous cache hit for a different doc (file switch to cached PDF)
    if (syncResult) {
      docIdRef.current = syncResult.docId;
      setLoadedDocId(syncResult.docId);
      setPageSizes(syncResult.pageSizes);
      setLoading(false);

      if (isFirstLoad.current && syncResult.pageSizes.length > 0) {
        onFirstPageSize?.(
          syncResult.pageSizes[0].width,
          syncResult.pageSizes[0].height,
        );
      }
      isFirstLoad.current = false;
      onLoadSuccess?.(syncResult.pageSizes.length);

      if (rootFileId) {
        const targetPage = scrollPositionCache.get(rootFileId) ?? 0;
        if (targetPage > 0) scrollToPageEl(targetPage);
      }
      return;
    }

    // Cache miss — async path (first load or recompile with new content)
    setLoading(isFirstLoad.current);

    (async () => {
      try {
        const { docId, pageSizes: sizes } = await getOrOpenDocument(pdfData);
        if (gen !== loadGenRef.current) return;

        docIdRef.current = docId;
        setLoadedDocId(docId);
        setPageSizes(sizes);
        setLoading(false);

        if (isFirstLoad.current && sizes.length > 0) {
          onFirstPageSize?.(sizes[0].width, sizes[0].height);
        }
        isFirstLoad.current = false;
        onLoadSuccess?.(sizes.length);

        const targetPage = savedPageRef.current;
        if (targetPage > 0) {
          savedPageRef.current = 0;
          scrollToPageEl(targetPage);
        }
      } catch (err) {
        if (gen !== loadGenRef.current) return;
        setLoading(false);
        onError?.(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // IntersectionObserver for lazy page rendering — only when active
  useEffect(() => {
    if (!isActive) return;
    const container = containerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          const next = new Set(prev);
          for (const entry of entries) {
            const el = entry.target as HTMLElement;
            const pageNum = parseInt(
              el.getAttribute("data-page-number") || "0",
              10,
            );
            if (pageNum === 0) continue;
            if (entry.isIntersecting) {
              next.add(pageNum);
            } else {
              next.delete(pageNum);
            }
          }
          return next;
        });
      },
      {
        root: container,
        // On the iPad a little ahead only: zoomed out, two screens either
        // way was many pages drawn at once.
        rootMargin: IS_IPAD ? "60% 0px" : "200% 0px",
      },
    );

    const pages = container.querySelectorAll(".mupdf-page");
    pages.forEach((p) => observer.observe(p));

    return () => observer.disconnect();
  }, [pageSizes, isActive, focusGen]);

  // Report container dimensions to parent for fit-to-width/height
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onContainerResize) return;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      onContainerResize(width, height);
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [onContainerResize]);

  // Hovering highlights and notes drawn over the pages. Found by position
  // rather than by element, so the layer never gets in the way of selecting
  // text or following links.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleMove = (e: MouseEvent) => {
      const report = onNoteHoverRef.current;
      if (!report) return;
      if (e.buttons !== 0 || marksRef.current.length === 0) {
        report(null, e.clientX, e.clientY);
        return;
      }
      const pageEl = (e.target as HTMLElement).closest(
        ".mupdf-page",
      ) as HTMLElement | null;
      const pageNumber = Number(pageEl?.getAttribute("data-page-number") ?? 0);
      if (!pageEl || pageNumber === 0) {
        report(null, e.clientX, e.clientY);
        return;
      }
      const rect = pageEl.getBoundingClientRect();
      const x = (e.clientX - rect.left) / scaleRef.current;
      const y = (e.clientY - rect.top) / scaleRef.current;
      const mark = markAt(marksRef.current, pageNumber - 1, x, y);
      report(mark?.id ?? null, e.clientX, e.clientY);
    };
    const handleLeave = (e: MouseEvent) =>
      onNoteHoverRef.current?.(null, e.clientX, e.clientY);
    container.addEventListener("mousemove", handleMove);
    container.addEventListener("mouseleave", handleLeave);
    return () => {
      container.removeEventListener("mousemove", handleMove);
      container.removeEventListener("mouseleave", handleLeave);
    };
  }, []);

  // Native dblclick listener for synctex
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleDblClick = (e: MouseEvent) => {
      if (captureMode) return;
      const cb = synctexClickRef.current;
      if (!cb) return;

      const target = e.target as HTMLElement;
      const pageEl = target.closest(".mupdf-page") as HTMLElement | null;
      if (!pageEl) return;

      const pageNum = parseInt(
        pageEl.getAttribute("data-page-number") || "0",
        10,
      );
      if (pageNum === 0) return;

      const rect = pageEl.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;

      const currentScale = scaleRef.current;
      const pdfX = offsetX / currentScale;
      const pdfY = offsetY / currentScale;

      cb(pageNum, pdfX, pdfY);
    };

    container.addEventListener("dblclick", handleDblClick);
    return () => container.removeEventListener("dblclick", handleDblClick);
  }, [captureMode]);

  // The page's selection as a selection of the paper: its text, page, and
  // its lines in PDF coordinates (the form Zotero keeps highlights in).
  const readSelection = useCallback((): PdfTextSelection | null => {
    const sel = window.getSelection();
    const text =
      (containerRef.current && pdfSelectionText(containerRef.current)) ||
      sel?.toString().trim();
    if (!text || text.length < 2) {
      return null;
    }

    const anchorEl = sel?.anchorNode?.parentElement;
    if (!anchorEl?.closest(".mupdf-text-layer")) {
      return null;
    }

    const pageEl = anchorEl.closest(".mupdf-page") as HTMLElement | null;
    const pageNum = pageEl
      ? parseInt(pageEl.getAttribute("data-page-number") || "1", 10)
      : 1;

    const range = sel!.getRangeAt(0);
    const lines = selectionLineRects(range);
    const rect = range.getBoundingClientRect();
    // The prompt goes under the last selected line, where the drag ended.
    const last = lines[lines.length - 1];

    let pdfX = 0;
    let pdfY = 0;
    let pageHeight = 0;
    const rects: [number, number, number, number][] = [];
    if (pageEl) {
      const pageRect = pageEl.getBoundingClientRect();
      const currentScale = scaleRef.current;
      pdfX = (rect.left - pageRect.left) / currentScale;
      pdfY = (rect.top - pageRect.top) / currentScale;
      pageHeight = pageRect.height / currentScale;
      for (const r of lines.length
        ? lines
        : Array.from(range.getClientRects())) {
        // Only this page's lines, and not the zero-width line ends.
        if (r.width < 1 || r.height < 1) continue;
        if (r.bottom < pageRect.top || r.top > pageRect.bottom) continue;
        const x1 = (r.left - pageRect.left) / currentScale;
        const x2 = (r.right - pageRect.left) / currentScale;
        const top = (r.top - pageRect.top) / currentScale;
        const bottom = (r.bottom - pageRect.top) / currentScale;
        rects.push([x1, pageHeight - bottom, x2, pageHeight - top]);
      }
    }

    return {
      text,
      pageNumber: pageNum,
      position: last
        ? { top: last.bottom, left: last.left }
        : { top: rect.bottom, left: rect.left },
      firstTop: lines[0]?.top ?? rect.top,
      pdfX,
      pdfY,
      rects,
      pageHeight,
    };
  }, []);

  // Text selection detection via mouseup
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let selectionTimer: ReturnType<typeof setTimeout> | null = null;

    const cancelPendingSelection = () => {
      if (selectionTimer !== null) {
        clearTimeout(selectionTimer);
        selectionTimer = null;
      }
    };

    const handleMouseDown = () => {
      cancelPendingSelection();
    };

    const handleMouseUp = () => {
      if (captureMode) return;
      const cb = textSelectRef.current;
      if (!cb) return;

      cancelPendingSelection();

      selectionTimer = setTimeout(() => {
        selectionTimer = null;

        cb(readSelection());
      }, 300);
    };

    // On the iPad there's no mouseup after a selection: the finger picks
    // the text with the system's handles. Once it's lifted and the selection
    // has settled (in the page's text), it's reported the same way.
    let fingers = 0;
    const onTouch = (e: TouchEvent) => {
      fingers = e.touches.length;
      if (!fingers) onSelection();
    };
    const onSelection = () => {
      if (fingers) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.anchorNode) return;
      if (!container.contains(sel.anchorNode)) return;
      handleMouseUp();
    };
    container.addEventListener("mousedown", handleMouseDown);
    container.addEventListener("mouseup", handleMouseUp);
    if (IS_IPAD) {
      document.addEventListener("touchstart", onTouch, { passive: true });
      document.addEventListener("touchend", onTouch, { passive: true });
      document.addEventListener("touchcancel", onTouch, { passive: true });
      document.addEventListener("selectionchange", onSelection);
    }
    return () => {
      cancelPendingSelection();
      container.removeEventListener("mousedown", handleMouseDown);
      container.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("touchstart", onTouch);
      document.removeEventListener("touchend", onTouch);
      document.removeEventListener("touchcancel", onTouch);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [captureMode]);

  // Track current visible page on scroll
  const currentPageChangeRef = useRef(onCurrentPageChange);
  currentPageChangeRef.current = onCurrentPageChange;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isActive) return;

    let rafId = 0;
    const handleScroll = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (pagedRef.current) return;
        const cb = currentPageChangeRef.current;
        const page = getVisiblePage();
        scrolledPageRef.current = page;
        setScrolledPage(page);
        if (cb) cb(page);
      });
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    // Fire initial value
    handleScroll();
    return () => {
      container.removeEventListener("scroll", handleScroll);
      cancelAnimationFrame(rafId);
    };
  }, [pageSizes, isActive]);

  // Turning pages: the page shown is the current one. Switched to, they
  // start where the scroll was; switched back, the scroll goes there.
  useEffect(() => {
    if (paged) {
      setBookPage(scrolledPageRef.current);
      return;
    }
    const page = bookPageRef.current;
    if (page <= 1) return;
    let tries = 0;
    const attempt = () => {
      const container = containerRef.current;
      if (container && scrollToPage(container, page)) return;
      if (++tries < 30) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  }, [paged]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!paged || !isActive) return;
    currentPageChangeRef.current?.(bookPage);
  }, [paged, bookPage, isActive]);
  // Keys turn the pages: → ↓ Space and Page Down on, ← ↑ Page Up back.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !paged) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, [contenteditable='true']")) return;
      const next = ["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key);
      const back = ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key);
      if (!next && !back) return;
      e.preventDefault();
      turnRef.current?.(next ? 1 : -1);
    };
    container.addEventListener("keydown", onKey);
    return () => container.removeEventListener("keydown", onKey);
  }, [paged]);

  // Right-click on a highlight: which one, for its menu (filing it under an
  // idea, say). Elsewhere the page's own menu stands.
  const annotationMenuRef = useRef(onAnnotationContextMenu);
  annotationMenuRef.current = onAnnotationContextMenu;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onMenu = (e: MouseEvent): boolean => {
      const handler = annotationMenuRef.current;
      if (!handler || !annotations?.length) return false;
      const pageEl = (e.target as Element | null)?.closest?.(
        "[data-page-number]",
      ) as HTMLElement | null;
      if (!pageEl) return false;
      const pageIndex = Number(pageEl.dataset.pageNumber) - 1;
      const size = pageSizes[pageIndex];
      if (!size) return false;
      const box = pageEl.getBoundingClientRect();
      const x = ((e.clientX - box.left) / box.width) * size.width;
      const y =
        size.height - ((e.clientY - box.top) / box.height) * size.height;
      const hit = annotations.find(
        (a) =>
          a.key &&
          a.pageIndex === pageIndex &&
          a.rects.some(
            (r) =>
              x >= Math.min(r[0], r[2]) - 1 &&
              x <= Math.max(r[0], r[2]) + 1 &&
              y >= Math.min(r[1], r[3]) - 1 &&
              y <= Math.max(r[1], r[3]) + 1,
          ),
      );
      if (!hit) return false;
      e.preventDefault();
      e.stopPropagation();
      handler(hit, { left: e.clientX, top: e.clientY });
      return true;
    };
    // A plain click on a highlight opens it too, unless it ended a selection
    // (a drag across text) or followed a link.
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const picked = window.getSelection();
      if (picked && !picked.isCollapsed && picked.toString().trim()) return;
      if ((e.target as Element | null)?.closest?.("a, button")) return;
      if (!onMenu(e)) onPageTapRef.current?.();
    };
    container.addEventListener("contextmenu", onMenu, true);
    container.addEventListener("click", onClick);
    return () => {
      container.removeEventListener("contextmenu", onMenu, true);
      container.removeEventListener("click", onClick);
    };
  }, [annotations, pageSizes]);

  // Expose focusing an annotation via ref: its top a third down the view,
  // with the passage around it, and a flash to find it by.
  useEffect(() => {
    if (!focusAnnotationRef) return;
    focusAnnotationRef.current = (key: string) => {
      const container = containerRef.current;
      const ann = annotations?.find(
        (a) => a.key?.toUpperCase() === key.toUpperCase(),
      );
      const size = ann ? pageSizes[ann.pageIndex] : undefined;
      if (!container || !ann || !size) return false;
      const pageEl = container.querySelector(
        `[data-page-number="${ann.pageIndex + 1}"]`,
      ) as HTMLElement | null;
      if (!pageEl) {
        // Turned to its page; found there on the next try.
        if (pagedRef.current) setBookPage(ann.pageIndex + 1);
        return false;
      }
      const xs = ann.rects.flatMap((r) => [r[0], r[2]]);
      const ys = ann.rects.flatMap((r) => [r[1], r[3]]);
      const top = size.height - Math.max(...ys);
      const bottom = size.height - Math.min(...ys);
      scrollToPoint(
        container,
        ann.pageIndex + 1,
        top,
        container.clientHeight / 3,
      );
      const flash = document.createElement("div");
      flash.className = "pdf-focus-flash";
      Object.assign(flash.style, {
        left: `${(Math.min(...xs) / size.width) * 100 - 0.6}%`,
        top: `${(top / size.height) * 100 - 0.5}%`,
        width: `${((Math.max(...xs) - Math.min(...xs)) / size.width) * 100 + 1.2}%`,
        height: `${((bottom - top) / size.height) * 100 + 1}%`,
      });
      pageEl.appendChild(flash);
      setTimeout(() => flash.remove(), 2400);
      return true;
    };
    return () => {
      focusAnnotationRef.current = null;
    };
  }, [focusAnnotationRef, annotations, pageSizes]);

  // Expose scrollToPage via ref
  useEffect(() => {
    if (!scrollToPageRef) return;
    scrollToPageRef.current = (page: number) => {
      const container = containerRef.current;
      if (container) scrollToPage(container, page);
    };
    return () => {
      if (scrollToPageRef) scrollToPageRef.current = null;
    };
  }, [scrollToPageRef, pageSizes]);

  // Dismiss selection toolbar on scroll
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleScroll = () => {
      const cb = textSelectRef.current;
      if (cb) cb(null);
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, []);

  const zoomAtPoint = useCallback(
    (nextScaleValue: number, clientX?: number, clientY?: number) => {
      if (!onScaleChange) return;

      const container = containerRef.current;
      const previousScale = scaleRef.current;
      const renderedScale = renderedScaleRef.current;
      const nextScale = clampPdfScale(nextScaleValue);
      if (Math.abs(nextScale - previousScale) < 0.001) return;

      if (!container || previousScale <= 0 || renderedScale <= 0) {
        scaleRef.current = nextScale;
        onScaleChange(nextScale);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const anchorClientX =
        clientX ?? containerRect.left + containerRect.width / 2;
      const anchorClientY =
        clientY ?? containerRect.top + containerRect.height / 2;
      const pageAnchor = findPageZoomAnchor(
        container,
        anchorClientX,
        anchorClientY,
        renderedScale,
      );
      const fallbackAnchorX =
        anchorClientX - containerRect.left + container.scrollLeft;
      const fallbackAnchorY =
        anchorClientY - containerRect.top + container.scrollTop;
      const fallbackRatio = nextScale / renderedScale;

      pendingZoomScrollRef.current = {
        anchorClientX,
        anchorClientY,
        pageAnchor,
        fallbackAnchorX,
        fallbackAnchorY,
        fallbackRatio,
        nextScale,
        containerLeft: containerRect.left,
        containerTop: containerRect.top,
      };

      scaleRef.current = nextScale;
      onScaleChange(nextScale);
    },
    [onScaleChange],
  );

  // Ctrl/Cmd + wheel zoom. Windows precision touchpad pinch arrives here too.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onScaleChange) return;

    const handleWheel = (e: WheelEvent) => {
      if (!isModifiedZoomWheel(e) || !isWheelInsidePdfViewer(e, container)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const isTrackpadPinch = isTrackpadPinchWheel(
        e,
        ctrlKeyDownRef.current,
        metaKeyDownRef.current,
      );
      const factor = getWheelZoomFactor(e, isTrackpadPinch);
      if (Math.abs(factor - 1) < 0.0001) return;
      zoomAtPoint(scaleRef.current * factor, e.clientX, e.clientY);
    };

    window.addEventListener("wheel", handleWheel, {
      passive: false,
    });
    return () => {
      window.removeEventListener("wheel", handleWheel);
      pendingZoomScrollRef.current = null;
    };
  }, [onScaleChange, zoomAtPoint]);

  // Some WebViews report trackpad pinch through non-standard WebKit gesture
  // events instead of Ctrl/Cmd + wheel.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onScaleChange) return;

    const readGestureScale = (event: WebKitGestureEvent) =>
      typeof event.scale === "number" && Number.isFinite(event.scale)
        ? event.scale
        : 1;

    const handleGestureStart: EventListener = (event) => {
      event.preventDefault();
      gesturePinchRef.current = { scale: scaleRef.current };
    };

    const handleGestureChange: EventListener = (event) => {
      const gesture = event as WebKitGestureEvent;
      const start = gesturePinchRef.current;
      if (!start) return;

      event.preventDefault();
      // On the iPad the touch pinch below zooms (smoothly); this only keeps
      // the system from zooming the whole app.
      if (IS_IPAD) return;
      const factor =
        (start.scale * readGestureScale(gesture)) / scaleRef.current;
      zoomAtPoint(scaleRef.current * factor, gesture.clientX, gesture.clientY);
    };

    const handleGestureEnd: EventListener = () => {
      gesturePinchRef.current = null;
    };

    container.addEventListener("gesturestart", handleGestureStart, {
      passive: false,
    });
    container.addEventListener("gesturechange", handleGestureChange, {
      passive: false,
    });
    container.addEventListener("gestureend", handleGestureEnd);
    return () => {
      container.removeEventListener("gesturestart", handleGestureStart);
      container.removeEventListener("gesturechange", handleGestureChange);
      container.removeEventListener("gestureend", handleGestureEnd);
      gesturePinchRef.current = null;
    };
  }, [onScaleChange, zoomAtPoint]);

  // Two-finger touch pinch for touch-capable screens. Trackpads usually arrive
  // through the wheel path above.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onScaleChange) return;

    const readTouchPinch = (touches: TouchList) => {
      if (touches.length < 2) return null;
      const first = touches.item(0);
      const second = touches.item(1);
      if (!first || !second) return null;
      const dx = second.clientX - first.clientX;
      const dy = second.clientY - first.clientY;
      return {
        distance: Math.hypot(dx, dy),
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
      };
    };

    // On the iPad the pages are only stretched while the fingers move (no
    // page is drawn again), around the point between them, and drawn once
    // at the new size when they let go: drawing every page at every step
    // made pinching lag.
    let stretch = 1;
    let sharpenTimer: ReturnType<typeof setTimeout> | null = null;
    const handleTouchStart = (event: TouchEvent) => {
      // Turned pages zoom on their own (paged-stage.tsx).
      if (pagedRef.current) return;
      const pinch = readTouchPinch(event.touches);
      if (!pinch) return;
      event.preventDefault();
      touchPinchRef.current = {
        ...pinch,
        scale: scaleRef.current,
      };
      stretch = 1;
      const content = contentRef.current;
      if (IS_IPAD && content) {
        // Text layers (for selecting) not painted while pinching.
        content.dataset.pinching = "";
        const box = content.getBoundingClientRect();
        content.style.transformOrigin = `${pinch.x - box.left}px ${pinch.y - box.top}px`;
        content.style.willChange = "transform";
      }
    };

    const handleTouchMove = (event: TouchEvent) => {
      const start = touchPinchRef.current;
      const pinch = readTouchPinch(event.touches);
      if (!start || !pinch || start.distance <= 0) return;
      event.preventDefault();
      if (IS_IPAD) {
        const target = clampPdfScale(
          start.scale * (pinch.distance / start.distance),
        );
        stretch = target / start.scale;
        activity("paper pinch");
        const content = contentRef.current;
        if (content) content.style.transform = `scale(${stretch})`;
        // Zooming in: the pages in view drawn sharper when the fingers
        // hold still a moment. Sharpened as they moved (every 90 ms), every
        // page in view was drawn again and again, and a frame in eight of
        // the pinch came late.
        if (sharpenTimer) clearTimeout(sharpenTimer);
        sharpenTimer = setTimeout(() => {
          sharpenTimer = null;
          if (!touchPinchRef.current) return;
          const { boost } = usePinchSharpen.getState();
          if (
            stretch > 1.05 &&
            (stretch / boost > 1.12 || stretch / boost < 0.89)
          ) {
            usePinchSharpen.setState({ boost: stretch });
          }
        }, 160);
        return;
      }
      const factor =
        (start.scale * (pinch.distance / start.distance)) / scaleRef.current;
      zoomAtPoint(scaleRef.current * factor, pinch.x, pinch.y);
    };

    const handleTouchEnd = () => {
      const start = touchPinchRef.current;
      if (!containerRef.current || !start) return;
      touchPinchRef.current = null;
      if (sharpenTimer) {
        clearTimeout(sharpenTimer);
        sharpenTimer = null;
      }
      if (IS_IPAD) {
        const content = contentRef.current;
        const kept = content?.style.transform ?? "";
        // Measured unstretched (where the point between the fingers is on
        // its page), stretched again before anything is drawn: the stretch
        // goes when the new size is laid out.
        if (content) content.style.transform = "";
        if (Math.abs(stretch - 1) > 0.01) {
          zoomAtPoint(start.scale * stretch, start.x, start.y);
          if (content && pendingZoomScrollRef.current) {
            content.style.transform = kept;
            // Never left stretched (a zoom that didn't come).
            window.setTimeout(() => {
              if (!touchPinchRef.current && content.style.transform) {
                content.style.transform = "";
                content.style.willChange = "";
                delete content.dataset.pinching;
                usePinchSharpen.setState({ boost: 1 });
              }
            }, 500);
          } else if (content) {
            content.style.willChange = "";
            delete content.dataset.pinching;
            usePinchSharpen.setState({ boost: 1 });
          }
        } else if (content) {
          content.style.willChange = "";
          delete content.dataset.pinching;
          usePinchSharpen.setState({ boost: 1 });
        }
        stretch = 1;
      }
    };

    container.addEventListener("touchstart", handleTouchStart, {
      passive: false,
    });
    container.addEventListener("touchmove", handleTouchMove, {
      passive: false,
    });
    container.addEventListener("touchend", handleTouchEnd);
    container.addEventListener("touchcancel", handleTouchEnd);
    return () => {
      container.removeEventListener("touchstart", handleTouchStart);
      container.removeEventListener("touchmove", handleTouchMove);
      container.removeEventListener("touchend", handleTouchEnd);
      container.removeEventListener("touchcancel", handleTouchEnd);
      touchPinchRef.current = null;
    };
  }, [onScaleChange, zoomAtPoint]);

  // Keyboard zoom (Cmd/Ctrl +/-), scoped to the PDF viewer.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onScaleChange) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘F (Ctrl+F) in the PDF: find in it.
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen(true);
        return;
      }
      // Back from a followed link: ⌘[ as in Zotero's reader, or ⌥←.
      if (
        (mod && !e.shiftKey && e.key === "[") ||
        (e.altKey && !mod && e.key === "ArrowLeft")
      ) {
        if (linkTrailRef.current.length) {
          e.preventDefault();
          linkBackRef.current();
        }
        return;
      }
      if (!mod) return;

      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomAtPoint(scaleRef.current + 0.25);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomAtPoint(scaleRef.current - 0.25);
      } else if (e.key === "0") {
        e.preventDefault();
        zoomAtPoint(1);
      }
    };

    container.addEventListener("keydown", handleKeyDown);
    return () => container.removeEventListener("keydown", handleKeyDown);
  }, [onScaleChange, zoomAtPoint]);

  // Drag-selecting text: from the letter nearest the pointer, not wherever
  // WebKit snaps to when the press misses a glyph (the top of the page).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let anchor: ReturnType<typeof caretNear> = null;
    let lastPoint = { x: 0, y: 0 };
    let downAt = { x: 0, y: 0 };
    let scrollTimer: number | null = null;

    // Lines measured once per drag (caretFinder), and the selection moved
    // at most once a frame.
    let finder: ReturnType<typeof caretFinder> | null = null;
    let frame = 0;
    const extendSoon = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          extend();
        });
      }
    };
    const extendNow = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      extend();
    };
    const extend = () => {
      if (!anchor) return;
      finder ??= caretFinder(container);
      const focus = finder(lastPoint.x, lastPoint.y);
      if (!focus) return;
      window
        .getSelection()
        ?.setBaseAndExtent(
          anchor.node,
          anchor.offset,
          focus.node,
          focus.offset,
        );
    };
    const onMove = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 3) {
        draggedRef.current = true;
      }
      lastPoint = { x: e.clientX, y: e.clientY };
      extendSoon();
    };
    // Past the top or bottom edge, keep scrolling and selecting.
    const autoScroll = () => {
      const r = container.getBoundingClientRect();
      const { y } = lastPoint;
      const step =
        y < r.top + 24
          ? -(r.top + 24 - y)
          : y > r.bottom - 24
            ? y - (r.bottom - 24)
            : 0;
      if (step) {
        container.scrollTop += Math.max(-40, Math.min(40, step));
        if (touchSel) touchExtend();
        else extend();
      }
    };
    const onUp = (e: MouseEvent) => {
      extendNow();
      finder = null;
      anchor = null;
      if (scrollTimer !== null) window.clearInterval(scrollTimer);
      scrollTimer = null;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp, true);
      // Released outside the viewer: still report the selection.
      if (!container.contains(e.target as Node)) {
        container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      }
    };
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || e.detail > 1 || captureMode) return;
      const target = e.target as Element;
      // Anywhere in the viewer, beside a page too. A link is followed on a
      // plain click, and selected across on a drag.
      if (!container.contains(target) || target.closest("button")) return;
      const at = caretNear(container, e.clientX, e.clientY);
      if (!at) return;
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel) return;
      if (e.shiftKey && sel.anchorNode && container.contains(sel.anchorNode)) {
        anchor = { node: sel.anchorNode as Text, offset: sel.anchorOffset };
        sel.setBaseAndExtent(anchor.node, anchor.offset, at.node, at.offset);
      } else {
        anchor = at;
        sel.collapse(at.node, at.offset);
      }
      lastPoint = { x: e.clientX, y: e.clientY };
      downAt = lastPoint;
      draggedRef.current = false;
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp, true);
      scrollTimer = window.setInterval(autoScroll, 40);
    };
    // Selecting by touch, on the iPad (the system's own selection is off in
    // the PDF: its Copy/Translate menu would cover the highlight prompt).
    // The Apple Pencil selects as the mouse does, drawn across the text,
    // without scrolling; a tap with it opens what's under it. A finger held
    // still on a word selects it, and drawn on from there, extends it; a
    // finger that moves first scrolls.
    let hold: number | null = null;
    let holdAt: { x: number; y: number } | null = null;
    const cancelHold = () => {
      if (hold !== null) window.clearTimeout(hold);
      hold = null;
      holdAt = null;
    };
    const touchOf = (e: TouchEvent) => e.touches[0] ?? e.changedTouches[0];
    const isPen = (t: Touch) =>
      (t as Touch & { touchType?: string }).touchType === "stylus";
    // Selecting by touch (textSelector): the two ends kept here and the
    // selection drawn from them while the finger moves; the page's own
    // selection is set once, when it's lifted (setting it at every move
    // made the system redraw the whole text layer each time).
    let touchSel: ReturnType<typeof textSelector> | null = null;
    let anchorPos: TextPos | null = null;
    let focusPos: TextPos | null = null;
    const showTouchSelection = () => {
      const root = contentRef.current?.getBoundingClientRect();
      if (!touchSel || !anchorPos || !focusPos || !root) return;
      setSelectionBoxes(
        touchSel.boxes(anchorPos, focusPos).map((r) => ({
          left: r.left - root.left,
          top: r.top - root.top,
          width: r.width,
          height: r.height,
        })),
      );
    };
    // A word held stays whole: dragging past either end grows the
    // selection from the word's far end, as the system's selection does.
    let heldWord: { start: TextPos; end: TextPos } | null = null;
    const touchExtend = () => {
      if (!touchSel) return;
      const at = touchSel.at(lastPoint.x, lastPoint.y);
      if (!at) return;
      if (heldWord) {
        const { start, end } = heldWord;
        if (!touchSel.before(start, at)) {
          anchorPos = end;
          focusPos = at;
        } else if (!touchSel.before(at, end)) {
          anchorPos = start;
          focusPos = at;
        } else {
          anchorPos = start;
          focusPos = end;
        }
      } else {
        focusPos = at;
      }
      showTouchSelection();
    };
    const begin = (x: number, y: number, word: boolean) => {
      touchSel = textSelector(container);
      const at = touchSel.at(x, y);
      if (!at) {
        touchSel = null;
        return false;
      }
      window.getSelection()?.removeAllRanges();
      if (word) {
        const [from, to] = wordAround(at.node.data, at.offset);
        anchorPos = { ...at, offset: from };
        focusPos = { ...at, offset: to };
        heldWord = { start: anchorPos, end: focusPos };
      } else {
        anchorPos = at;
        focusPos = at;
        heldWord = null;
      }
      anchor = { node: at.node, offset: anchorPos.offset };
      showTouchSelection();
      lastPoint = { x, y };
      downAt = lastPoint;
      // A word held is a selection already, not a tap.
      draggedRef.current = word;
      scrollTimer = window.setInterval(autoScroll, 40);
      return true;
    };
    // A stroke under way: its page, that page's box and size, its points
    // in PDF points and on screen.
    let ink: {
      pageIndex: number;
      box: DOMRect;
      size: { width: number; height: number };
      path: number[];
      pressures: number[];
      erasing: boolean;
      /** On screen, relative to the viewer: [x, y, pressure]. */
      screen: [number, number, number][];
      /** Screen pixels a page point (the line's width on screen). */
      scale: number;
      last: { x: number; y: number };
      /** Where the viewer is on screen: measured once a stroke (measuring
       *  at every Pencil sample made the page lay itself out again each
       *  time, the line just drawn having changed it). */
      root: { left: number; top: number };
      /** Where iPadOS expects the Pencil next: drawn ahead of it (not kept),
       *  so the line keeps up with the tip as note-taking apps' do. */
      ahead: [number, number, number][];
    } | null = null;
    // The Pencil read through pointer events when there are (all its
    // samples, up to 240 a second), else through touches.
    let pointerInk = false;
    let strokesEnded = 0;
    let inkFrame = 0;
    /** The line drawn so far, shaped as it will be kept (ink-tools). */
    const showInk = () => {
      inkFrame = 0;
      const pen = drawingRef.current;
      if (!ink || !pen || pen.tool === "eraser") return;
      livePathRef.current?.setAttribute(
        "d",
        inkOutline(
          ink.ahead.length ? [...ink.screen, ...ink.ahead] : ink.screen,
          pen.tool,
          pen.width * ink.scale,
        ),
      );
    };
    // The eraser's points waiting for the next frame: one change to the
    // page a frame, not one per Pencil sample (240 a second).
    const eraseQueue: {
      points: [number, number][];
      page: number;
      radius: number;
      frame: number;
      last: { x: number; y: number; page: number } | null;
    } = { points: [], page: 0, radius: 0, frame: 0, last: null };
    const flushErase = () => {
      if (eraseQueue.frame) cancelAnimationFrame(eraseQueue.frame);
      eraseQueue.frame = 0;
      if (!eraseQueue.points.length) return;
      const points = eraseQueue.points;
      eraseQueue.points = [];
      onEraseRef.current?.({
        pageIndex: eraseQueue.page,
        points,
        radius: eraseQueue.radius,
      });
    };
    // The Pencil's samples taken this stroke (freshSamples).
    let penSeen = { t: Number.NEGATIVE_INFINITY, recent: [] as string[] };
    const inkPoint = (x: number, y: number, force = 0) => {
      if (!ink) return;
      if (Math.hypot(x - ink.last.x, y - ink.last.y) < 0.75) return;
      ink.last = { x, y };
      const { box, size } = ink;
      const px = ((x - box.left) / box.width) * size.width;
      const py = size.height - ((y - box.top) / box.height) * size.height;
      if (ink.erasing) {
        // The eraser's width on screen (its size), whatever the zoom; the
        // points between samples too (a quick stroke skips none), given to
        // the reader once a frame.
        const radius =
          (((drawingRef.current?.width ?? 24) / 2) * size.width) / box.width;
        const prev = eraseQueue.last;
        if (prev && prev.page === ink.pageIndex) {
          const steps = Math.min(
            40,
            Math.ceil(Math.hypot(px - prev.x, py - prev.y) / (radius * 0.7)),
          );
          for (let i = 1; i < steps; i++)
            eraseQueue.points.push([
              prev.x + ((px - prev.x) * i) / steps,
              prev.y + ((py - prev.y) * i) / steps,
            ]);
        }
        eraseQueue.points.push([px, py]);
        eraseQueue.last = { x: px, y: py, page: ink.pageIndex };
        eraseQueue.radius = radius;
        eraseQueue.page = ink.pageIndex;
        if (!eraseQueue.frame)
          eraseQueue.frame = requestAnimationFrame(flushErase);
        return;
      }
      // How hard the Pencil pressed, 0 to 1 (a light touch still inks).
      const pressure = Math.min(1, Math.max(0.05, force || 0.5));
      ink.path.push(px, py);
      ink.pressures.push(pressure);
      ink.screen.push([x - ink.root.left, y - ink.root.top, pressure]);
      if (!inkFrame) inkFrame = requestAnimationFrame(showInk);
    };
    const beginInk = (x: number, y: number, force = 0) => {
      const pageEl = document
        .elementFromPoint(x, y)
        ?.closest("[data-page-number]") as HTMLElement | null;
      if (!pageEl || !container.contains(pageEl)) return false;
      const pageIndex = Number(pageEl.dataset.pageNumber) - 1;
      const size = pageSizesRef.current[pageIndex];
      const root = rootRef.current?.getBoundingClientRect();
      if (!size || !root) return false;
      const box = pageEl.getBoundingClientRect();
      penSeen = { t: Number.NEGATIVE_INFINITY, recent: [] };
      ink = {
        pageIndex,
        box,
        size,
        path: [],
        pressures: [],
        erasing: drawingRef.current?.tool === "eraser",
        screen: [],
        scale: box.width / Math.max(1, size.width),
        last: { x: Number.NaN, y: Number.NaN },
        root: { left: root.left, top: root.top },
        ahead: [],
      };
      livePathRef.current?.setAttribute(
        "fill-opacity",
        drawingRef.current?.tool === "highlighter" ? "0.38" : "1",
      );
      inkPoint(x, y, force);
      return true;
    };
    // The words a highlighter stroke went over: from the word where it
    // started to the word where it ended, when both ends were on text.
    const wordsUnder = (
      screen: [number, number, number][],
      root: { left: number; top: number },
    ): PdfTextSelection | null => {
      if (screen.length < 2) return null;
      const selector = textSelector(container);
      const onText = (sx: number, sy: number) => {
        const x = sx + root.left;
        const y = sy + root.top;
        const at = selector.at(x, y);
        const line = at && selector.lineBox(at);
        if (!at || !line) return null;
        const room = (line.bottom - line.top) * 0.7;
        if (
          y < line.top - room ||
          y > line.bottom + room ||
          x < line.left - 16 ||
          x > line.right + 16
        )
          return null;
        return at;
      };
      const first = screen[0];
      const last = screen[screen.length - 1];
      let from = onText(first[0], first[1]);
      let to = onText(last[0], last[1]);
      if (!from || !to) return null;
      if (!selector.before(from, to)) [from, to] = [to, from];
      const start = wordAround(from.node.data, from.offset)[0];
      const end = wordAround(to.node.data, Math.max(0, to.offset - 1))[1];
      const sel = window.getSelection();
      if (!sel) return null;
      sel.setBaseAndExtent(from.node, start, to.node, end);
      const made = readSelection();
      sel.removeAllRanges();
      return made;
    };
    // A stroke that goes round an area and comes back near where it began
    // (a rough box or oval, not a line or a tick): the box around it.
    const areaInside = (stroke: {
      pageIndex: number;
      path: number[];
      size: { width: number; height: number };
      screen: [number, number, number][];
      root: { left: number; top: number };
    }): PdfTextSelection | null => {
      const pts = stroke.screen;
      if (pts.length < 8) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let length = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i];
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        if (i) length += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
      }
      const w = maxX - minX;
      const h = maxY - minY;
      if (w < 40 || h < 30) return null;
      const [x0, y0] = pts[0];
      const [x1, y1] = pts[pts.length - 1];
      const gap = Math.hypot(x1 - x0, y1 - y0);
      // Closed (its ends near), and right round (nearly its outline long).
      if (gap > Math.max(36, 0.3 * Math.min(w, h))) return null;
      if (length < 1.5 * (w + h)) return null;
      // In the page's points, as its path is kept (origin bottom left).
      const xs: number[] = [];
      const ys: number[] = [];
      for (let i = 0; i + 1 < stroke.path.length; i += 2) {
        xs.push(stroke.path[i]);
        ys.push(stroke.path[i + 1]);
      }
      const rect: [number, number, number, number] = [
        Math.max(0, Math.min(...xs)),
        Math.max(0, Math.min(...ys)),
        Math.min(stroke.size.width, Math.max(...xs)),
        Math.min(stroke.size.height, Math.max(...ys)),
      ];
      return {
        text: "",
        pageNumber: stroke.pageIndex + 1,
        position: {
          left: minX + stroke.root.left,
          top: maxY + stroke.root.top,
        },
        firstTop: minY + stroke.root.top,
        pdfX: rect[0],
        pdfY: stroke.size.height - rect[3],
        rects: [rect],
        pageHeight: stroke.size.height,
      };
    };
    const endInk = () => {
      if (!ink) return;
      flushErase();
      eraseQueue.last = null;
      const stroke = ink;
      ink = null;
      pointerInk = false;
      if (inkFrame) cancelAnimationFrame(inkFrame);
      inkFrame = 0;
      if (stroke.erasing) {
        livePathRef.current?.setAttribute("d", "");
        onEraseEndRef.current?.();
        return;
      }
      // The highlighter drawn round an area: that area kept, as a figure.
      if (
        drawingRef.current?.tool === "highlighter" &&
        onHighlighterAreaRef.current
      ) {
        const area = areaInside(stroke);
        if (area) {
          livePathRef.current?.setAttribute("d", "");
          onHighlighterAreaRef.current(area);
          return;
        }
      }
      // The highlighter along a line of text: those words highlighted, as
      // if selected (a comment, a note, the paper's note, as any highlight).
      if (
        drawingRef.current?.tool === "highlighter" &&
        onHighlighterTextRef.current
      ) {
        const words = wordsUnder(stroke.screen, stroke.root);
        if (words) {
          livePathRef.current?.setAttribute("d", "");
          onHighlighterTextRef.current(words);
          return;
        }
      }
      // The line as it ends (nothing drawn ahead), left on screen until the
      // page has drawn it as part of the drawing, so it never blinks out.
      const pen = drawingRef.current;
      if (pen && pen.tool !== "eraser" && stroke.screen.length)
        livePathRef.current?.setAttribute(
          "d",
          inkOutline(stroke.screen, pen.tool, pen.width * stroke.scale),
        );
      const ended = ++strokesEnded;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!ink && ended === strokesEnded)
            livePathRef.current?.setAttribute("d", "");
        }),
      );
      if (stroke.path.length >= 2) {
        onInkRef.current?.({
          pageIndex: stroke.pageIndex,
          path: stroke.path,
          pageHeight: stroke.size.height,
          pressures: stroke.pressures,
        });
      }
    };
    // Every Pencil sample since the last event (getCoalescedEvents), for a
    // line as smooth as it was drawn.
    const onPenPointer = (e: PointerEvent) => {
      if (!ink || e.pointerType !== "pen") return;
      pointerInk = true;
      const samples = e.getCoalescedEvents?.() ?? [];
      for (const ev of freshSamples(samples.length ? samples : [e], penSeen)) {
        inkPoint(ev.clientX, ev.clientY, ev.pressure);
      }
      if (ink.erasing) return;
      const predicted =
        (
          e as PointerEvent & { getPredictedEvents?: () => PointerEvent[] }
        ).getPredictedEvents?.() ?? [];
      const { left, top } = ink.root;
      ink.ahead = predicted.map((ev) => [
        ev.clientX - left,
        ev.clientY - top,
        Math.min(1, Math.max(0.05, ev.pressure || 0.5)),
      ]);
      if (ink.ahead.length && !inkFrame)
        inkFrame = requestAnimationFrame(showInk);
    };
    const onTouchStart = (e: TouchEvent) => {
      cancelHold();
      const t = e.touches.length === 1 ? touchOf(e) : null;
      if (!t || captureMode) return;
      const target = e.target as Element;
      if (!container.contains(target) || target.closest("button")) return;
      // Drawing: the Pencil draws (and doesn't scroll).
      if (isPen(t) && drawingRef.current) {
        if (beginInk(t.clientX, t.clientY, t.force)) e.preventDefault();
        return;
      }
      if (isPen(t)) {
        if (begin(t.clientX, t.clientY, false)) e.preventDefault();
        return;
      }
      // On text, or a link over it (held, its words are selected; tapped,
      // it's followed).
      if (!target.closest(".mupdf-text-layer, .mupdf-link-layer")) return;
      holdAt = { x: t.clientX, y: t.clientY };
      hold = window.setTimeout(() => {
        const at = holdAt;
        hold = null;
        holdAt = null;
        if (at) begin(at.x, at.y, true);
      }, 350);
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = touchOf(e);
      if (!t) return;
      if (ink) {
        e.preventDefault();
        if (!pointerInk) {
          for (const c of Array.from(e.changedTouches)) {
            if (isPen(c)) inkPoint(c.clientX, c.clientY, c.force);
          }
        }
        return;
      }
      if (holdAt && Math.hypot(t.clientX - holdAt.x, t.clientY - holdAt.y) > 8)
        cancelHold();
      if (!anchor) return;
      e.preventDefault();
      if (Math.hypot(t.clientX - downAt.x, t.clientY - downAt.y) > 3) {
        draggedRef.current = true;
      }
      lastPoint = { x: t.clientX, y: t.clientY };
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          touchExtend();
        });
      }
    };
    const onTouchEnd = () => {
      cancelHold();
      if (ink) {
        endInk();
        return;
      }
      if (!anchor) return;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      // Where the finger last was, if it moved (a word held and let go is
      // that word).
      if (draggedRef.current && lastPoint !== downAt) touchExtend();
      heldWord = null;
      // Now the page's own selection, once, for the highlight prompt.
      if (anchorPos && focusPos) {
        window
          .getSelection()
          ?.setBaseAndExtent(
            anchorPos.node,
            anchorPos.offset,
            focusPos.node,
            focusPos.offset,
          );
      }
      touchSel = null;
      anchorPos = null;
      focusPos = null;
      finder = null;
      anchor = null;
      if (scrollTimer !== null) window.clearInterval(scrollTimer);
      scrollTimer = null;
      if (!draggedRef.current) {
        // A Pencil tap: what's under it gets its click.
        window.getSelection()?.removeAllRanges();
        document.elementFromPoint(lastPoint.x, lastPoint.y)?.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            clientX: lastPoint.x,
            clientY: lastPoint.y,
            view: window,
          }),
        );
      }
      // Reported as a mouse selection is.
      container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    };
    container.addEventListener("mousedown", onDown);
    if (IS_IPAD) {
      container.addEventListener("touchstart", onTouchStart, {
        passive: false,
      });
      container.addEventListener("touchmove", onTouchMove, { passive: false });
      container.addEventListener("pointermove", onPenPointer);
      container.addEventListener("touchend", onTouchEnd);
      container.addEventListener("touchcancel", onTouchEnd);
    }
    return () => {
      container.removeEventListener("mousedown", onDown);
      cancelHold();
      if (frame) cancelAnimationFrame(frame);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("pointermove", onPenPointer);
      if (inkFrame) cancelAnimationFrame(inkFrame);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchEnd);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp, true);
      if (scrollTimer !== null) window.clearInterval(scrollTimer);
    };
  }, [captureMode]);

  // Draw the selection over the pages, in content coordinates: inside the
  // pages' own box, so it scrolls with them (placed again at each scroll,
  // it lagged behind the page on the iPad, which scrolls on its own).
  useEffect(() => {
    const container = containerRef.current;
    const root = contentRef.current;
    if (!container || !root) return;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const sel = window.getSelection();
        if (
          !sel ||
          sel.isCollapsed ||
          !sel.anchorNode ||
          !container.contains(sel.anchorNode)
        ) {
          setSelectionBoxes((prev) => (prev.length ? [] : prev));
          return;
        }
        const origin = root.getBoundingClientRect();
        setSelectionBoxes(
          selectionLineRects(sel.getRangeAt(0)).map((r) => ({
            left: r.left - origin.left,
            top: r.top - origin.top,
            width: r.width,
            height: r.height,
          })),
        );
      });
    };
    document.addEventListener("selectionchange", draw);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", draw);
    };
  }, [scale, pageSizes]);

  // Intercept link clicks
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest("a") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (!anchor.closest(".mupdf-link-layer")) return;

      e.preventDefault();
      e.stopPropagation();
      if (draggedRef.current) return; // a drag that selected text over it

      const href = anchor.getAttribute("href");
      if (!href) return;

      if (href.includes("#page=")) {
        const match = href.match(/#page=(\d+)(?:&y=(-?\d+))?/);
        if (match) {
          const pageNum = parseInt(match[1], 10);
          linkTrailRef.current = [
            ...linkTrailRef.current,
            viewPosition(container),
          ].slice(-30);
          setLinkTrail(linkTrailRef.current);
          if (match[2] !== undefined) {
            scrollToPoint(container, pageNum, Number(match[2]), 48);
          } else {
            scrollToPage(container, pageNum);
          }
        }
        return;
      }

      if (
        href.startsWith("http://") ||
        href.startsWith("https://") ||
        href.startsWith("mailto:")
      ) {
        ask(`Open in browser?\n${href}`, {
          title: "External link",
          kind: "info",
          okLabel: "Open",
          cancelLabel: "Cancel",
        }).then((confirmed) => {
          if (confirmed) shellOpen(href);
        });
      }
    };

    container.addEventListener("click", handleClick, true);
    return () => container.removeEventListener("click", handleClick, true);
  }, []);

  // ESC during capture: cancel drag or cancel capture mode
  useEffect(() => {
    if (!captureMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (dragStart) {
          setDragStart(null);
          setDragEnd(null);
        } else {
          onCancelCapture?.();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [captureMode, dragStart, onCancelCapture]);

  // Capture mode: drag to select region
  const handleCaptureMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!captureMode) return;
      const target = e.target as HTMLElement;
      const pageEl = target.closest(".mupdf-page") as HTMLElement | null;
      if (!pageEl) return;
      const pageNum = parseInt(
        pageEl.getAttribute("data-page-number") || "0",
        10,
      );
      if (!pageNum) return;
      setDragPageNum(pageNum);
      setDragStart({ x: e.clientX, y: e.clientY });
      setDragEnd(null);
    },
    [captureMode],
  );

  const handleCaptureMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!captureMode || !dragStart) return;
      setDragEnd({ x: e.clientX, y: e.clientY });
    },
    [captureMode, dragStart],
  );

  const handleCaptureMouseUp = useCallback(
    (e: React.MouseEvent) => {
      if (!captureMode || !dragStart) {
        setDragStart(null);
        setDragEnd(null);
        return;
      }
      const end = { x: e.clientX, y: e.clientY };
      const w = Math.abs(end.x - dragStart.x);
      const h = Math.abs(end.y - dragStart.y);

      if (w < 10 || h < 10 || !onCapture) {
        setDragStart(null);
        setDragEnd(null);
        return;
      }

      const pageEl = containerRef.current?.querySelector(
        `.mupdf-page[data-page-number="${dragPageNum}"]`,
      ) as HTMLElement | null;
      const sourceCanvas = pageEl?.querySelector(
        "canvas",
      ) as HTMLCanvasElement | null;
      if (!pageEl || !sourceCanvas) {
        setDragStart(null);
        setDragEnd(null);
        return;
      }

      const pageRect = pageEl.getBoundingClientRect();
      const selLeft = Math.max(0, Math.min(dragStart.x, end.x) - pageRect.left);
      const selTop = Math.max(0, Math.min(dragStart.y, end.y) - pageRect.top);
      const selW = Math.min(pageRect.width - selLeft, w);
      const selH = Math.min(pageRect.height - selTop, h);

      const scaleX = sourceCanvas.width / pageRect.width;
      const scaleY = sourceCanvas.height / pageRect.height;
      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = selW * scaleX;
      cropCanvas.height = selH * scaleY;
      const ctx = cropCanvas.getContext("2d")!;
      ctx.drawImage(
        sourceCanvas,
        selLeft * scaleX,
        selTop * scaleY,
        selW * scaleX,
        selH * scaleY,
        0,
        0,
        cropCanvas.width,
        cropCanvas.height,
      );

      const currentScale = scaleRef.current;
      const pdfX = selLeft / currentScale;
      const pdfY = selTop / currentScale;

      onCapture({
        dataUrl: cropCanvas.toDataURL("image/png"),
        pageNumber: dragPageNum,
        pdfX,
        pdfY,
      });

      setDragStart(null);
      setDragEnd(null);
    },
    [captureMode, dragStart, dragPageNum, onCapture],
  );

  // Text layer click for onTextClick
  const handleTextLayerClick = useCallback(
    (e: React.MouseEvent) => {
      if (!onTextClick) return;
      const target = e.target as HTMLElement;
      if (target.tagName === "text" && target.closest(".mupdf-text-layer")) {
        const text = target.textContent?.trim();
        if (text && text.length > 2) {
          onTextClick(text);
        }
      }
    },
    [onTextClick],
  );

  const selRect =
    dragStart && dragEnd
      ? {
          left: Math.min(dragStart.x, dragEnd.x),
          top: Math.min(dragStart.y, dragEnd.y),
          width: Math.abs(dragEnd.x - dragStart.x),
          height: Math.abs(dragEnd.y - dragStart.y),
        }
      : null;

  return (
    <div ref={rootRef} className="relative flex min-h-0 flex-1 flex-col">
      {searchOpen && (
        <PdfSearchBar
          query={searchQuery}
          onQuery={setSearchQuery}
          hits={searchHits}
          current={searchCurrent}
          searching={searching}
          onGo={goToHit}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {/* The stroke being drawn (iPad, Draw on). */}
      {drawing && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[6] h-full w-full overflow-hidden"
        >
          <path ref={livePathRef} fill={drawing.color} stroke="none" />
          {/* Where the Pencil will touch, as it hovers. */}
          <circle
            ref={hoverRef}
            style={{ display: "none" }}
            fill={drawing.tool === "eraser" ? "none" : drawing.color}
            fillOpacity={drawing.tool === "highlighter" ? 0.4 : 0.85}
            stroke={drawing.tool === "eraser" ? "currentColor" : "none"}
            strokeOpacity={0.6}
            strokeWidth={1.5}
          />
        </svg>
      )}
      <div
        ref={containerRef}
        tabIndex={-1}
        {...{ [LOCAL_ZOOM_SHORTCUTS_ATTR]: "true" }}
        className={cn(
          "min-h-0 flex-1 outline-none",
          paged ? "overflow-hidden" : "overflow-auto",
          // The dark looks invert everything here, which turns the pages'
          // shadow into a glow: a faint edge instead.
          look.dark &&
            "[&_.mupdf-page]:shadow-none [&_.mupdf-page]:outline [&_.mupdf-page]:outline-1 [&_.mupdf-page]:outline-black/15",
        )}
        style={{
          cursor: captureMode ? "crosshair" : undefined,
          touchAction: captureMode ? "none" : "pan-x pan-y",
          // Around the pages: as light as the Background setting says.
          backgroundColor: comfortBackground(comfort),
          // The look, then the comfort settings over it: for the pages'
          // layers (globals.css), not ink, which keeps its own colors.
          ["--page-filter" as string]:
            [look.filter, comfortFilter(comfort)].filter(Boolean).join(" ") ||
            "none",
        }}
        onCopy={(e) => {
          // Copy what's selected as readable text, not run-together lines.
          const text = pdfSelectionText(e.currentTarget);
          if (!text) return;
          e.clipboardData.setData("text/plain", text);
          e.preventDefault();
        }}
        onMouseDownCapture={() => containerRef.current?.focus()}
        onMouseDown={handleCaptureMouseDown}
        onMouseMove={handleCaptureMouseMove}
        onMouseUp={handleCaptureMouseUp}
      >
        <div
          ref={contentRef}
          className={cn(
            "pdf-pages relative",
            paged
              ? "h-full w-full"
              : "flex min-w-fit flex-col items-center gap-4 p-4",
          )}
          onClick={handleTextLayerClick}
        >
          {selectionBoxes.length > 0 && (
            // Outside the page filter, so the selection keeps its colour on
            // every page theme.
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
            >
              {selectionBoxes.map((b, i) => (
                <div
                  key={i}
                  className="absolute rounded-[2px] bg-[rgba(56,132,255,0.32)]"
                  style={{
                    left: b.left,
                    top: b.top,
                    width: b.width,
                    height: b.height,
                  }}
                />
              ))}
              {IS_IPAD && (
                <>
                  <SelectionHandle
                    which="start"
                    box={selectionBoxes[0]}
                    onDrag={dragHandle}
                  />
                  <SelectionHandle
                    which="end"
                    box={selectionBoxes[selectionBoxes.length - 1]}
                    onDrag={dragHandle}
                  />
                </>
              )}
            </div>
          )}
          {loading && numPages === 0 && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <LoaderIcon className="size-4 animate-spin" />
              Loading PDF...
            </div>
          )}
          {paged && pageSizes.length > 0 && (
            <PagedStage
              count={pageSizes.length}
              page={Math.min(bookPage, pageSizes.length)}
              onTurn={setBookPage}
              pageSize={(i) => pageSizes[i] ?? pageSizes[0]}
              turnRef={turnRef}
              onTurnStart={onPageTurn}
              renderPage={(i, pageScale, zoom) => (
                <MupdfPage
                  zoom={zoom}
                  docId={docIdRef.current}
                  pageIndex={i}
                  scale={pageScale}
                  pageWidth={pageSizes[i].width}
                  pageHeight={pageSizes[i].height}
                  isVisible
                  annotations={annotationsByPage.get(i)}
                  notes={marksByPage.get(i)}
                  searchMarks={searchByPage.get(i)}
                  overlayFilter={look.overlayFilter}
                  recolor={look.recolor ? appColors : undefined}
                  dark={darkPage}
                />
              )}
            />
          )}
          {!paged &&
            pageSizes.map((size, i) => (
              <MupdfPage
                key={i}
                docId={docIdRef.current}
                pageIndex={i}
                scale={scale}
                pageWidth={size.width}
                pageHeight={size.height}
                isVisible={visiblePages.has(i + 1)}
                annotations={annotationsByPage.get(i)}
                notes={marksByPage.get(i)}
                searchMarks={searchByPage.get(i)}
                overlayFilter={look.overlayFilter}
                recolor={look.recolor ? appColors : undefined}
                dark={darkPage}
              />
            ))}
        </div>
        {selRect && (
          <div
            className="pointer-events-none fixed border-2 border-primary bg-primary/10"
            style={selRect}
          />
        )}
      </div>
      {progress && (
        <ReadingProgress
          page={paged ? bookPage : scrolledPage}
          count={pageSizes.length}
          outline={outlineEntries}
          hidden={progressHidden}
          onGo={(page) => {
            jumpedAt.current = Date.now();
            const container = containerRef.current;
            if (container) scrollToPage(container, page);
          }}
        />
      )}
      {linkTrail.length > 0 && (
        <Button
          variant="secondary"
          size="sm"
          // Beside Page colors (bottom left): the middle is Back to Planner's
          // and the drawing palette's.
          className="ipad-above-home absolute bottom-3 left-14 z-10 h-8 gap-1.5 rounded-full px-3 shadow-md"
          onClick={linkBack}
          title="Back (⌘[)"
        >
          <ArrowLeftIcon className="size-3.5" />
          Back to p. {linkTrail[linkTrail.length - 1].page}
        </Button>
      )}
      {/* Bottom left: the bottom right corner is the chat button's. The
          page's colors, and gentler reading over any of them. */}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="ipad-above-home absolute bottom-3 left-3 z-10 size-8 rounded-full shadow-md"
            title="Page colors"
            aria-label="Page colors"
          >
            {look.dark ? (
              <MoonIcon className="size-4" />
            ) : (
              <SunIcon className="size-4" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-64 p-1">
          {PDF_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onThemeChange(t.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-muted",
                IS_IPAD ? "min-h-11" : "py-1.5",
              )}
            >
              <span
                className="flex size-5 shrink-0 items-center justify-center rounded border border-border font-serif text-[10px]"
                style={{ backgroundColor: t.paper, color: t.ink }}
              >
                Aa
              </span>
              <span className="flex-1">{t.label}</span>
              {t.id === look.id && <CheckIcon className="size-3.5" />}
            </button>
          ))}
          <div className="mt-1 space-y-2 border-border border-t px-2 pt-2 pb-1.5">
            <ComfortSlider
              label="Warmth"
              min={0}
              max={1}
              value={comfort.warmth}
              shown={`${Math.round(comfort.warmth * 100)}%`}
              onChange={(warmth) => setComfort({ ...comfort, warmth })}
            />
            <ComfortSlider
              label="Brightness"
              min={0.55}
              max={1}
              value={comfort.brightness}
              shown={`${Math.round(comfort.brightness * 100)}%`}
              onChange={(brightness) => setComfort({ ...comfort, brightness })}
            />
            <ComfortSlider
              label="Background"
              min={0.3}
              max={1.3}
              value={comfort.background ?? 1}
              shown={`${Math.round((comfort.background ?? 1) * 100)}%`}
              onChange={(background) => setComfort({ ...comfort, background })}
            />
            <ComfortSlider
              label="Contrast"
              min={0.6}
              max={1}
              value={comfort.contrast}
              shown={`${Math.round(comfort.contrast * 100)}%`}
              onChange={(contrast) => setComfort({ ...comfort, contrast })}
            />
            {(comfort.warmth > 0 ||
              comfort.brightness < 1 ||
              comfort.contrast < 1 ||
              (comfort.background ?? 1) !== 1) && (
              <button
                type="button"
                onClick={() => setComfort(PLAIN_COMFORT)}
                className="text-muted-foreground text-xs hover:underline"
              >
                Reset
              </button>
            )}
          </div>
          {onPageLayoutChange && (
            // Scrolled, or turned like a book's pages.
            <div className="mt-1 flex gap-1 border-border border-t px-1 pt-2 pb-1">
              {(
                [
                  ["scroll", "Scroll"],
                  ["pages", "Pages"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onPageLayoutChange(id)}
                  className={cn(
                    "flex-1 rounded-md px-2 text-sm",
                    IS_IPAD ? "min-h-11" : "py-1.5",
                    pageLayout === id
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-muted",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** The word around a letter of a text, as [start, end) offsets. */
export function wordAround(text: string, at: number): [number, number] {
  const letter = /[\p{L}\p{N}'’-]/u;
  let from = Math.min(at, text.length);
  let to = from;
  while (from > 0 && letter.test(text[from - 1])) from--;
  while (to < text.length && letter.test(text[to])) to++;
  if (from === to) to = Math.min(text.length, to + 1);
  return [from, to];
}

/**
 * One end of a selection on the iPad, to drag with a finger: a stem the
 * height of the line and a knob (above at the start, below at the end), as
 * the system's own handles look.
 */
function SelectionHandle({
  which,
  box,
  onDrag,
}: {
  which: "start" | "end";
  box: { left: number; top: number; width: number; height: number };
  onDrag: (which: "start" | "end", x: number, y: number, done: boolean) => void;
}) {
  const x = which === "start" ? box.left : box.left + box.width;
  return (
    <div
      className="selection-handle pointer-events-auto absolute flex w-8 touch-none justify-center"
      style={{
        left: x - 16,
        top: box.top - (which === "start" ? 14 : 0),
        height: box.height + 14,
        flexDirection: which === "start" ? "column" : "column-reverse",
        alignItems: "center",
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        // The text under the knob is hidden by the finger: the line just
        // above (start) or below (end) it is meant.
        onDrag(
          which,
          e.clientX,
          e.clientY + (which === "start" ? 14 : -14),
          false,
        );
      }}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        onDrag(
          which,
          e.clientX,
          e.clientY + (which === "start" ? 14 : -14),
          true,
        );
      }}
    >
      <span className="size-3.5 shrink-0 rounded-full bg-[rgb(56,132,255)]" />
      <span className="w-[2px] flex-1 bg-[rgb(56,132,255)]" />
    </div>
  );
}

/** One of the page's comfort settings: a slider and its value. */
function ComfortSlider({
  label,
  min,
  max,
  value,
  shown,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  shown: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-16 shrink-0">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1"
      />
      <span className="w-9 shrink-0 text-right text-muted-foreground tabular-nums">
        {shown}
      </span>
    </label>
  );
}

/**
 * The app theme's background and text colors, as "#paper,#ink" for pages
 * drawn in them; followed as the theme changes. Undefined when not asked.
 */
function useAppPageColors(on: boolean): string | undefined {
  const read = () => {
    const style = getComputedStyle(document.documentElement);
    const hex = (name: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "#ffffff";
      ctx.fillStyle = style.getPropertyValue(name).trim() || "#ffffff";
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    };
    return `${hex("--background")},${hex("--foreground")}`;
  };
  const [colors, setColors] = useState<string | undefined>(() =>
    on ? read() : undefined,
  );
  useEffect(() => {
    if (!on) {
      setColors(undefined);
      return;
    }
    setColors(read());
    const observer = new MutationObserver(() => setColors(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-background"],
    });
    return () => observer.disconnect();
  }, [on]);
  return colors;
}
