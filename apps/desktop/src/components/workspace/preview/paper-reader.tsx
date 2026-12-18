import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ensureAreaImage } from "@/lib/vault/area-image";
import { LibraryPage } from "@/components/workspace/vault-standalone";
import { ReferenceBubble } from "./reference-bubble";
import { definable, type Lookup, LookupCard } from "./lookup-card";
import type { PdfOutlineEntry } from "@/lib/mupdf/mupdf-client";
import { IS_IPAD } from "@/lib/platform";
import {
  bookmarkPaper,
  notePage,
  noteReading,
  readingKey,
} from "@/lib/plan/reading-sync";
import { usePageCounts } from "@/lib/page-counts";
import { CiteToRead } from "@/components/planner/cite-to-read";
import { paperLines } from "@/lib/mupdf/paper-lines";
import { type Cite, citeText, findReference } from "@/lib/plan/references";
import { useBookmarkStore } from "@/stores/bookmark-store";
import {
  useIPadPanels,
  useReaderChrome,
  useReaderFull,
} from "@/stores/reader-full-store";
import { useNav } from "@/stores/nav-store";
import { getMupdfClient } from "@/lib/mupdf/mupdf-client";
import { getOrOpenDocument } from "@/lib/mupdf/pdf-doc-cache";
import {
  loadPdfNotes,
  localKey,
  pdfVersion,
  savePdfNotes,
} from "@/lib/pdf-notes";
import { reanchor } from "@/lib/pdf-reanchor";
import { onFlush } from "@/lib/flush";
import { addPdfPassageToNote } from "@/lib/vault/pdf-passage";
import { ReadingStatusButton } from "./reading-status";
import { addPassageToNote } from "@/lib/vault/add-passage";
import { useDockStore } from "@/stores/dock-store";
import { filedToast, NotePicker } from "./group-picker";
import { notesByHighlight, openInVault } from "../highlight-quote";
import { useVaultStore } from "@/stores/vault-store";
import {
  removePassageEverywhere,
  updatePassageComment,
} from "@/lib/vault/passage-edits";
import { addPaperToVault } from "@/lib/vault/add-paper";
import { mergeLineRects } from "@/lib/pdf-line-rects";
import {
  BookmarkIcon,
  BookOpenIcon,
  CopyIcon,
  MessageSquarePlusIcon,
  ChevronLeftIcon,
  PanelLeftIcon,
  PanelTopIcon,
  NotebookTextIcon,
  BookOpenTextIcon,
  LanguagesIcon,
  ListTreeIcon,
  SearchIcon,
  LibraryIcon,
  PenLineIcon,
  MinusIcon,
  PlusIcon,
  NotebookPenIcon,
  BookmarkPlusIcon,
  Link2Icon,
  PanelRightIcon,
  HistoryIcon,
  Trash2Icon,
} from "lucide-react";
import { useLibraryPreview } from "@/components/zotero-pdf-dialog";
import { toast } from "sonner";
import { NoteInput } from "@/components/workspace/editor/annotation-card";
import {
  SelectionToolbar,
  type ToolbarAction,
} from "@/components/workspace/editor/selection-toolbar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { AnnotationColor } from "@/lib/annotations/types";
import {
  createZoteroHighlight,
  createZoteroInk,
  inkBox,
  inkPosition,
  deleteZoteroItem,
  updateZoteroAnnotation,
  ZOTERO_HIGHLIGHT_COLORS,
} from "@/lib/zotero-api";
import { useClaudeChatStore } from "@/stores/claude-chat-store";
import { type ReadingPaper, useReadingStore } from "@/stores/reading-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useZoteroStore } from "@/stores/zotero-store";
import {
  type PdfAnnotationRect,
  type PdfTextSelection,
  PdfViewer,
} from "./pdf-viewer";
import { FullWindowButton } from "./full-window-button";
import {
  drawingFor,
  erase,
  erasePart,
  type InkDraft,
  InkPalette,
  inkAnnotation,
  useInkChoice,
  type DrawTool,
} from "./ink-tools";

/** The app's highlight swatches, in Zotero's own colors. */
const ZOTERO_COLOR: Record<AnnotationColor, string> = {
  yellow: ZOTERO_HIGHLIGHT_COLORS.yellow,
  green: ZOTERO_HIGHLIGHT_COLORS.green,
  blue: ZOTERO_HIGHLIGHT_COLORS.blue,
  pink: ZOTERO_HIGHLIGHT_COLORS.red,
  purple: ZOTERO_HIGHLIGHT_COLORS.purple,
  none: ZOTERO_HIGHLIGHT_COLORS.yellow,
};

/**
 * The paper's note in the vault, written again from Zotero after its
 * highlights changed (a comment, a color, one deleted or extended, an area
 * marked), so it shows them now rather than at the sync's next pass. Only
 * a paper that has a note: none is made for it.
 */
const refreshing = new Map<string, number>();
function refreshPaperNote(paper: ReadingPaper) {
  const itemKey = paper.zotero?.itemKey;
  if (!itemKey) return;
  const { index } = useVaultStore.getState();
  if (!index?.list.some((n) => n.zoteroKey === itemKey)) return;
  // Several changes in a row: once, after the last.
  window.clearTimeout(refreshing.get(itemKey));
  refreshing.set(
    itemKey,
    window.setTimeout(() => {
      refreshing.delete(itemKey);
      void addPaperToVault(itemKey).catch(() => {});
    }, 1500),
  );
}

/** The highlight color nearest a highlighter's ink. */
function nearestHighlight(hex: string): AnnotationColor {
  const rgb = (h: string) =>
    [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) || 0);
  const [r, g, b] = rgb(hex);
  let best: AnnotationColor = "yellow";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [name, value] of Object.entries(ZOTERO_COLOR)) {
    if (name === "none") continue;
    const [r2, g2, b2] = rgb(value);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = name as AnnotationColor;
    }
  }
  return best;
}

/**
 * Saves a drawing: as a Zotero ink annotation on a Zotero paper (Zotero's
 * apps show it, and it syncs), else with the PDF's own highlights.
 */
async function saveInk(
  paper: ReadingPaper,
  draft: InkDraft,
  onAdded: (annotation: PdfAnnotationRect) => void,
) {
  if (!paper.zotero && paper.filePath) {
    onAdded(inkAnnotation(localKey(), draft));
    return;
  }
  if (!paper.zotero) return;
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) {
    toast.error("Connect Zotero in Settings to save drawings on this paper.");
    return;
  }
  try {
    const key = await createZoteroInk(
      apiKey,
      userID,
      paper.zotero.attachmentKey,
      {
        pageIndex: draft.pageIndex,
        paths: draft.paths,
        width: draft.width,
        color: draft.color,
        tool: draft.tool,
        pressures: draft.pressures,
      },
      draft.pageHeight,
    );
    onAdded(inkAnnotation(key, draft));
  } catch (err) {
    toast.error(`Couldn't save the drawing to Zotero: ${errorText(err)}`);
  }
}

/** A drawing changed (or rubbed out: null) after it was saved: Zotero told. */
async function sendInk(key: string, now: PdfAnnotationRect | null) {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) return;
  try {
    if (!now?.paths?.length) {
      await deleteZoteroItem(apiKey, userID, key);
    } else {
      await updateZoteroAnnotation(apiKey, userID, key, {
        position: inkPosition({
          pageIndex: now.pageIndex,
          width: now.width ?? 2,
          paths: now.paths,
          tool: now.tool,
          pressures: now.pressures,
        }),
      });
    }
  } catch (err) {
    toast.error(`Couldn't erase it in Zotero: ${errorText(err)}`);
  }
}

/** The colors a highlight can be changed to, as Zotero shows them. */
const SWATCHES: Partial<Record<AnnotationColor, string>> = {
  yellow: ZOTERO_HIGHLIGHT_COLORS.yellow,
  green: ZOTERO_HIGHLIGHT_COLORS.green,
  blue: ZOTERO_HIGHLIGHT_COLORS.blue,
  pink: ZOTERO_HIGHLIGHT_COLORS.red,
  purple: ZOTERO_HIGHLIGHT_COLORS.purple,
};

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * Saves a highlight (and optional comment) on a Zotero paper to the Zotero
 * library, and shows it on the page straight away.
 */
async function saveHighlight(
  paper: ReadingPaper,
  selection: PdfTextSelection,
  color: AnnotationColor,
  comment: string | undefined,
  quiet: boolean,
  onAdded: (annotation: PdfAnnotationRect) => void,
  /** An area of the page (a figure) rather than its text. */
  kind: "highlight" | "image" = "highlight",
): Promise<string | null> {
  const { apiKey, userID } = useZoteroStore.getState();
  if (selection.rects.length === 0) {
    toast.error("Couldn't tell where that text is on the page.");
    return null;
  }
  const hex = ZOTERO_COLOR[color];
  // Saved as one band per line, as Zotero makes them, not a piece per word.
  const rects =
    kind === "image" ? selection.rects : mergeLineRects(selection.rects);
  // A PDF of your own (not in Zotero): kept on this computer.
  if (!paper.zotero && paper.filePath) {
    const key = localKey();
    onAdded({
      key,
      pageIndex: selection.pageNumber - 1,
      rects,
      color: hex,
      type: kind,
      text: selection.text,
      comment,
    });
    if (!quiet) toast.success(comment ? "Comment saved" : "Highlight saved");
    return key;
  }
  if (!paper.zotero) return null;
  if (!apiKey || !userID) {
    toast.error("Connect Zotero in Settings to save highlights on this paper.");
    return null;
  }
  try {
    const key = await createZoteroHighlight(
      apiKey,
      userID,
      paper.zotero.attachmentKey,
      {
        pageIndex: selection.pageNumber - 1,
        rects,
        text: selection.text,
        comment,
        color: hex,
        type: kind,
      },
      selection.pageHeight,
    );
    onAdded({
      key,
      pageIndex: selection.pageNumber - 1,
      rects,
      color: hex,
      type: kind,
      text: selection.text,
      comment,
    });
    // Highlighted, on the reading lists it's on.
    void noteReading(paper.zotero.itemKey, "highlighted");
    if (!quiet) {
      toast.success(
        comment ? "Note saved to Zotero" : "Highlight saved to Zotero",
      );
    }
    return key;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Quotes a highlight already made in a vault note (an area: its picture). */
async function fileExisting(
  paper: ReadingPaper,
  annotation: PdfAnnotationRect,
  name: string,
) {
  let image: string | undefined;
  if (annotation.type === "image" && annotation.key) {
    try {
      const { pageSizes } = await getOrOpenDocument(paper.data);
      image = await ensureAreaImage(paper.data, {
        key: annotation.key,
        pageIndex: annotation.pageIndex,
        rect: annotation.rects[0],
        pageHeight: pageSizes[annotation.pageIndex]?.height ?? 0,
      });
    } catch (err) {
      toast.error(`Couldn't save the picture: ${errorText(err)}`);
      return;
    }
  }
  // A PDF of your own: quoted with a link back to it, at the highlight.
  if (!paper.zotero && paper.filePath && annotation.key) {
    try {
      filedToast(
        await addPdfPassageToNote(name, {
          path: paper.filePath,
          key: annotation.key,
          text: annotation.text ?? "",
          comment: annotation.comment,
          page: annotation.pageIndex + 1,
          image,
        }),
      );
    } catch (err) {
      toast.error(
        `Couldn't add it to the note: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return;
  }
  if (!paper.zotero || !annotation.key) return;
  try {
    const note = await addPassageToNote(name, {
      itemKey: paper.zotero.itemKey,
      attachmentKey: paper.zotero.attachmentKey,
      annotationKey: annotation.key,
      text: annotation.text ?? "",
      comment: annotation.comment,
      pageLabel: annotation.pageLabel,
      pageIndex: annotation.pageIndex,
      image,
    });
    filedToast(note);
  } catch (err) {
    toast.error(
      `Couldn't add it to the note: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Highlights the selection and quotes the passage in a vault note. */
async function fileHighlight(
  paper: ReadingPaper,
  selection: PdfTextSelection,
  name: string,
  onAdded: (annotation: PdfAnnotationRect) => void,
) {
  const key = await saveHighlight(
    paper,
    selection,
    "yellow",
    undefined,
    true,
    onAdded,
  );
  if (key && !paper.zotero && paper.filePath) {
    try {
      filedToast(
        await addPdfPassageToNote(name, {
          path: paper.filePath,
          key,
          text: selection.text,
          page: selection.pageNumber,
        }),
      );
    } catch (err) {
      toast.error(
        `Highlighted, but not added to the note: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return;
  }
  if (!key || !paper.zotero) return;
  try {
    const note = await addPassageToNote(name, {
      itemKey: paper.zotero.itemKey,
      attachmentKey: paper.zotero.attachmentKey,
      annotationKey: key,
      text: selection.text,
      pageIndex: selection.pageNumber - 1,
    });
    filedToast(note);
  } catch (err) {
    toast.error(
      `Highlighted in Zotero, but not added to the note: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * A comment written straight after highlighting (or with "Add comment"):
 * the text, and the color, in one small box. Enter saves; Esc or a click
 * elsewhere closes it, keeping what's been typed.
 */
function QuickComment({
  at,
  color: initialColor,
  placeholder,
  onSave,
  onClose,
  focus = true,
}: {
  at: { left: number; top: number };
  color: AnnotationColor;
  placeholder: string;
  /** Typed in at once (keyboard up on the iPad); false: a tap away. */
  focus?: boolean;
  onSave: (text: string, color: AnnotationColor) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [color, setColor] = useState(initialColor);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ text, color });
  latest.current = { text, color };
  const done = useRef(false);
  const finish = useCallback(
    (save: boolean) => {
      if (done.current) return;
      done.current = true;
      if (save) onSave(latest.current.text.trim(), latest.current.color);
      onClose();
    },
    [onSave, onClose],
  );
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      // Typed something, or changed the color: kept. Otherwise just gone.
      finish(
        !!latest.current.text.trim() || latest.current.color !== initialColor,
      );
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [finish, initialColor]);
  return (
    <div
      ref={box}
      className="fixed z-50 w-72 rounded-lg border border-border bg-background p-2 shadow-xl"
      style={{
        left: Math.min(at.left, window.innerWidth - 300),
        top: Math.min(at.top + 8, window.innerHeight - 150),
      }}
    >
      <textarea
        // biome-ignore lint/a11y/noAutofocus: it's opened to be typed in
        autoFocus={focus}
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            finish(true);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish(false);
          }
        }}
        placeholder={placeholder}
        aria-label="Comment"
        className="w-full resize-none bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
      />
      <div className="flex items-center gap-1.5 px-1 pt-1">
        {(Object.keys(SWATCHES) as AnnotationColor[]).map((c) => (
          <button
            key={c}
            type="button"
            title={c}
            aria-label={`Highlight ${c}`}
            aria-pressed={c === color}
            onClick={() => setColor(c)}
            className={cn(
              "size-4 rounded-full ring-offset-1 ring-offset-background hover:ring-2 hover:ring-ring",
              c === color && "ring-2 ring-ring",
            )}
            style={{ backgroundColor: SWATCHES[c] }}
          />
        ))}
        <span className="flex-1" />
        <span className="text-[10px] text-muted-foreground">Enter to save</span>
      </div>
    </div>
  );
}

/** Zoom per paper for this session, so coming back to one keeps its size. */
const zoomByPaper = new Map<string, number>();

/** A paper read at full size in a tab of the PDF pane. */
export function PaperReader({
  paper,
  visible,
  inline = false,
  status,
  actions: headerActions,
  onBack,
}: {
  paper: ReadingPaper;
  /** Its tab is in front (hidden tabs stay mounted to keep their place). */
  visible: boolean;
  /** Shown inside a panel (the Library's preview), under its own title. */
  inline?: boolean;
  /** In place of the highlight count (an error loading them, say). */
  status?: ReactNode;
  /** Buttons for the header, before the zoom. */
  actions?: ReactNode;
  /** The iPad reader's Back (to the list it was opened from). */
  onBack?: () => void;
}) {
  const theme = useSettingsStore((s) => s.pdfThemeReference);
  const setTheme = useSettingsStore((s) => s.setPdfThemeReference);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pageWidthRef = useRef<number | null>(null);
  const [scale, setScale] = useState(() => zoomByPaper.get(paper.id) || 1);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  const changeScale = useCallback(
    (next: number) => {
      const clamped = Math.max(0.25, Math.min(4, next));
      setScale(clamped);
      zoomByPaper.set(paper.id, clamped);
    },
    [paper.id],
  );

  // Fit the page to the pane's width the first time the paper is seen; a tab
  // opened in the background waits until it's shown and has a width.
  const fitIfNew = useCallback(() => {
    const width = wrapperRef.current?.clientWidth;
    if (zoomByPaper.has(paper.id) || !width || !pageWidthRef.current) return;
    changeScale((width - 40) / pageWidthRef.current);
  }, [paper.id, changeScale]);

  useEffect(() => {
    if (visible) fitIfNew();
  }, [visible, fitIfNew]);

  // In the Library, going full window and back: once the reader has its
  // new size, the page is fitted to its width again (it zooms with the
  // room, rather than gaining margin), on the page it was on.
  const readerFull = useReaderFull((st) => st.on);
  const refit = useRef<{ page?: number; width: number } | null>(null);
  const pageRef = useRef<number | undefined>(undefined);
  const firstSwitch = useRef(true);
  useEffect(() => {
    if (firstSwitch.current) {
      firstSwitch.current = false;
      return;
    }
    if (!inline) return;
    refit.current = {
      page: pageRef.current,
      width: wrapperRef.current?.clientWidth ?? 0,
    };
    // Nothing changed size after all: forget it.
    const timer = setTimeout(() => {
      refit.current = null;
    }, 1500);
    return () => clearTimeout(timer);
  }, [readerFull, inline]);
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    // iPad: a page fitted to the reader's width stays fitted as the pane
    // beside it opens, closes or is resized: fitted again once its size
    // settles (not at every step of a drag). A zoom of your own is kept.
    let base = el.clientWidth;
    let settling = 0;
    const settle = () => {
      settling = 0;
      const w = el.clientWidth;
      const pw = pageWidthRef.current;
      base = w;
      if (!pw) return;
      const page = pageRef.current;
      changeScale((w - 40) / pw);
      if (page)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => scrollToPageRef.current?.(page)),
        );
    };
    const seen = new ResizeObserver(() => {
      const asked = refit.current;
      const width = el.clientWidth;
      if (IS_IPAD && !asked && pageWidthRef.current) {
        if (settling) {
          window.clearTimeout(settling);
          settling = window.setTimeout(settle, 180);
          return;
        }
        const fit = (base - 40) / pageWidthRef.current;
        if (
          Math.abs(width - base) >= 8 &&
          Math.abs(scaleRef.current - fit) / fit < 0.03
        ) {
          settling = window.setTimeout(settle, 180);
          return;
        }
        base = width;
      }
      if (!asked || !pageWidthRef.current || Math.abs(width - asked.width) < 8)
        return;
      refit.current = null;
      changeScale((width - 40) / pageWidthRef.current);
      const page = asked.page;
      if (page) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => scrollToPageRef.current?.(page)),
        );
      }
    });
    seen.observe(el);
    return () => {
      window.clearTimeout(settling);
      seen.disconnect();
    };
  }, [changeScale]);

  // Opened: among the recently opened. It's only "reading" on its lists
  // once you move through it (a look isn't reading), and the last page is
  // kept there once it has stayed put a moment.
  const itemKey = paper.zotero?.itemKey;
  // The iPad's main reader (it has Back): its paper is the one whose note
  // the vault pane shows.
  // On a computer, the Library page's reader: its paper's notebook is the
  // one the Notebook pane beside it shows.
  const onLibraryPage = useContext(LibraryPage);
  useEffect(() => {
    if (onBack) {
      useIPadPanels.setState({ itemKey, label: paper.label });
      return;
    }
    if (IS_IPAD || !onLibraryPage || !visible || !itemKey) return;
    useIPadPanels.setState({ itemKey, label: paper.label });
    return () => {
      if (useIPadPanels.getState().itemKey === itemKey)
        useIPadPanels.setState({ itemKey: undefined, label: undefined });
    };
  }, [onBack, onLibraryPage, visible, itemKey, paper.label]);
  useEffect(() => {
    if (!visible || !itemKey) return;
    useBookmarkStore.getState().opened(itemKey, paper.label);
  }, [visible, itemKey, paper.label]);
  const firstPage = useRef<number | undefined>(undefined);
  const [pageCount, setPageCount] = useState<number | undefined>();
  const [readingPage, setReadingPage] = useState<number | undefined>();
  pageRef.current = readingPage;
  const placeKey = itemKey ?? paper.id;
  const bookmark = useBookmarkStore((s) => s.places[placeKey]?.bookmark);
  useEffect(() => {
    if (!visible || !readingPage) return;
    firstPage.current ??= readingPage;
    const timer = setTimeout(() => {
      useBookmarkStore.getState().setLast(placeKey, readingPage);
      // Opened where it was: not read further yet.
      const key = readingKey({
        title: paper.label,
        itemKey,
        filePath: paper.filePath,
      });
      if (key && readingPage !== firstPage.current) {
        void notePage(key, readingPage, pageCount);
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [
    visible,
    itemKey,
    placeKey,
    readingPage,
    pageCount,
    paper.label,
    paper.filePath,
  ]);
  const toggleBookmark = () => {
    const page = readingPage ?? 1;
    const next = bookmark === page ? undefined : page;
    useBookmarkStore.getState().setBookmark(placeKey, next);
    if (!next) {
      toast("Bookmark removed");
    }
    // Bookmarked: being read, so under Now reading (put on the general
    // list if it's on none).
    void bookmarkPaper(
      { title: paper.label, itemKey, filePath: paper.filePath },
      next,
      pageCount,
    )
      .then((added) => {
        if (next) {
          toast(
            added
              ? `Bookmarked page ${next} · added to Now reading`
              : `Bookmarked page ${next}`,
          );
        }
      })
      .catch(() => {
        if (next) toast(`Bookmarked page ${next}`);
      });
  };

  // Highlights made here show at once; the open tab of this paper, if any,
  // gets them too.
  const [added, setAdded] = useState<PdfAnnotationRect[]>([]);
  // Highlights recolored, noted or deleted here, until the paper's reloaded.
  const [changed, setChanged] = useState<
    Record<string, Partial<PdfAnnotationRect> | null>
  >({});
  // A PDF of your own: its highlights from this computer, kept as they change.
  const local = !paper.zotero && !!paper.filePath;
  const [localNotes, setLocalNotes] = useState<PdfAnnotationRect[] | null>(
    null,
  );
  // Which build of the PDF they're placed on.
  const versionRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!local || !paper.filePath) return;
    const path = paper.filePath;
    let live = true;
    void (async () => {
      let kept: Awaited<ReturnType<typeof loadPdfNotes>>;
      try {
        kept = await loadPdfNotes(path);
      } catch (err) {
        // Unreadable: highlighting stays off for it (localNotes stays null,
        // so nothing is saved over them), and it says so.
        console.warn("Couldn't read this PDF's highlights", err);
        toast.error("Couldn't read this PDF's highlights.");
        return;
      }
      const { notes, version } = kept;
      const now = pdfVersion(paper.data);
      versionRef.current = now;
      if (notes.length === 0 || version === now) {
        if (live) setLocalNotes(notes);
        return;
      }
      // Rebuilt since: each highlight found again by its words.
      try {
        const { docId, pageSizes } = await getOrOpenDocument(paper.data);
        const client = getMupdfClient();
        const placed = await reanchor(notes, {
          count: pageSizes.length,
          height: (i) => pageSizes[i]?.height ?? 0,
          chars: (i) => client.getPageChars(docId, i),
        });
        if (!live) return;
        setLocalNotes(placed);
        await savePdfNotes(path, placed, now);
      } catch {
        // Couldn't read the pages: shown where they were.
        if (live) setLocalNotes(notes);
      }
    })();
    return () => {
      live = false;
    };
  }, [local, paper.filePath, paper.data]);
  const base = local ? (localNotes ?? []) : (paper.annotations ?? []);
  const annotations = useMemo(() => {
    const known = new Set(base.map((a) => a.key));
    return [
      ...base,
      ...added.filter((a) => !a.key || !known.has(a.key)),
    ].flatMap((a) => {
      const change = a.key ? changed[a.key] : undefined;
      if (change === null) return [];
      return change ? [{ ...a, ...change }] : [a];
    });
  }, [paper.annotations, localNotes, local, added, changed]);
  // Saved whenever they change (after the first load).
  // What's waiting to be saved: written a moment after the last change,
  // or at once when the reader closes or the app quits. One at a time.
  const pendingSave = useRef<(() => Promise<void>) | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const saveNow = useCallback(() => {
    const save = pendingSave.current;
    pendingSave.current = null;
    if (!save) return saving.current;
    saving.current = saving.current.then(save);
    return saving.current;
  }, []);
  useEffect(() => {
    if (!local || !paper.filePath || localNotes === null) return;
    const path = paper.filePath;
    const notes = annotations;
    pendingSave.current = () =>
      savePdfNotes(path, notes, versionRef.current).catch((err) => {
        toast.error(`Couldn't save the highlights: ${errorText(err)}`);
      });
    const timer = setTimeout(() => void saveNow(), 300);
    return () => clearTimeout(timer);
  }, [local, paper.filePath, localNotes, annotations, saveNow]);
  useEffect(() => {
    const off = onFlush(saveNow);
    return () => {
      off();
      void saveNow();
    };
  }, [saveNow]);
  const change = useCallback(
    (key: string, next: Partial<PdfAnnotationRect> | null) => {
      setChanged((c) => ({ ...c, [key]: next }));
      useReadingStore.getState().changeAnnotation(paper.id, key, next);
    },
    [paper.id],
  );
  const onAdded = useCallback(
    (annotation: PdfAnnotationRect) => {
      setAdded((list) => [...list, annotation]);
      useReadingStore.getState().addAnnotation(paper.id, annotation);
    },
    [paper.id],
  );
  // On the page: the ones this version of the PDF still has the words of.
  const shown = useMemo(
    () => annotations.filter((a) => !a.stale),
    [annotations],
  );
  const earlier = useMemo(
    () => annotations.filter((a) => a.stale),
    [annotations],
  );

  // Drawing with the Apple Pencil (iPad): on or off, and the pen chosen;
  // strokes on one page with one pen, a moment apart at most, saved as one
  // drawing.
  const [drawingOn, setDrawingOn] = useState(false);
  const [choice, setChoice] = useInkChoice();
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const [draft, setDraft] = useState<InkDraft | null>(null);
  const draftRef = useRef<InkDraft | null>(null);
  const draftTimer = useRef<number | null>(null);
  // Drawings saved this time, latest last (what Undo takes strokes from).
  const drawnKeys = useRef<string[]>([]);
  // Drawings being saved: shown meanwhile, and erasable already (what's
  // rubbed out of one is sent once Zotero has it: `inkEdits`).
  const [inking, setInkingState] = useState<PdfAnnotationRect[]>([]);
  const inkingRef = useRef<PdfAnnotationRect[]>([]);
  const setInking = useCallback(
    (next: (list: PdfAnnotationRect[]) => PdfAnnotationRect[]) => {
      inkingRef.current = next(inkingRef.current);
      setInkingState(inkingRef.current);
    },
    [],
  );
  const inkEdits = useRef(
    new Map<string, { paths: number[][]; pressures?: number[][] }>(),
  );
  const commitInk = useCallback(() => {
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current);
    draftTimer.current = null;
    const d = draftRef.current;
    if (!d) return;
    draftRef.current = null;
    setDraft(null);
    const pendingKey = `ink-saving-${Date.now()}`;
    const pending = inkAnnotation(pendingKey, d);
    setInking((list) => [...list, pending]);
    void saveInk(paper, d, (a) => {
      const edit = inkEdits.current.get(pendingKey);
      inkEdits.current.delete(pendingKey);
      if (!edit) {
        if (a.key) drawnKeys.current.push(a.key);
        onAdded(a);
        return;
      }
      // Rubbed out (all or some) while it was being saved: so in Zotero too.
      if (!edit.paths.length) {
        if (a.key && !local) void sendInk(a.key, null);
        return;
      }
      const kept: PdfAnnotationRect = {
        ...a,
        paths: edit.paths,
        pressures: edit.pressures,
        rects: [inkBox(edit.paths)],
      };
      if (a.key) drawnKeys.current.push(a.key);
      onAdded(kept);
      if (a.key && !local) void sendInk(a.key, kept);
    }).finally(() =>
      setInking((list) => list.filter((x) => x.key !== pendingKey)),
    );
  }, [paper, onAdded, local, setInking]);
  const onInk = useCallback(
    (stroke: {
      pageIndex: number;
      path: number[];
      pageHeight: number;
      pressures?: number[];
    }) => {
      const pen = drawingFor(choiceRef.current);
      if (pen.tool === "eraser") return;
      const was = draftRef.current;
      if (
        was &&
        (was.pageIndex !== stroke.pageIndex ||
          was.color !== pen.color ||
          was.tool !== pen.tool ||
          was.width !== pen.width)
      ) {
        commitInk();
      }
      const base = draftRef.current;
      const pressures = stroke.pressures ?? [];
      const next: InkDraft = base
        ? {
            ...base,
            paths: [...base.paths, stroke.path],
            pressures: [...base.pressures, pressures],
          }
        : {
            pageIndex: stroke.pageIndex,
            pageHeight: stroke.pageHeight,
            paths: [stroke.path],
            pressures: [pressures],
            color: pen.color,
            width: pen.width,
            tool: pen.tool,
          };
      draftRef.current = next;
      setDraft(next);
      if (draftTimer.current !== null) window.clearTimeout(draftTimer.current);
      draftTimer.current = window.setTimeout(commitInk, 1500);
    },
    [commitInk],
  );
  // The eraser: whole strokes it touches go, at once on the page; Zotero is
  // told when it's lifted (a drawing left with no strokes is deleted).
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const erased = useRef(new Set<string>());
  const onErase = useCallback(
    (at: { pageIndex: number; points: [number, number][]; radius: number }) => {
      // Whole lines, or only the part passed over (the palette says).
      const rub = choiceRef.current.eraser.mode === "part" ? erasePart : erase;
      // All the frame's points over one drawing: what's left, or null if
      // untouched. Points away from its box are passed by.
      const rubAll = <
        T extends {
          paths?: number[][];
          pressures?: number[][];
          width?: number;
        },
      >(
        a: T,
        box?: number[],
      ) => {
        const paths = a.paths ?? [];
        if (!paths.length) return null;
        const [x1, y1, x2, y2] = box ?? inkBox(paths);
        const reach = at.radius + (a.width ?? 2);
        let cur: { paths: number[][]; pressures?: number[][]; width?: number } =
          a as never;
        let touched = false;
        for (const [x, y] of at.points) {
          if (
            x < x1 - reach ||
            x > x2 + reach ||
            y < y1 - reach ||
            y > y2 + reach
          )
            continue;
          const left = rub(cur, x, y, at.radius);
          if (!left) continue;
          touched = true;
          cur = { ...cur, paths: left.paths, pressures: left.pressures };
          if (!left.paths.length) break;
        }
        return touched ? { paths: cur.paths, pressures: cur.pressures } : null;
      };
      const d = draftRef.current;
      if (d && d.pageIndex === at.pageIndex) {
        const left = rubAll(d);
        if (left) {
          const next = left.paths.length
            ? { ...d, paths: left.paths, pressures: left.pressures ?? [] }
            : null;
          draftRef.current = next;
          setDraft(next);
        }
      }
      // Drawings still being saved.
      for (const a of inkingRef.current) {
        if (a.pageIndex !== at.pageIndex || !a.key) continue;
        const left = rubAll(a);
        if (!left) continue;
        inkEdits.current.set(a.key, left);
        setInking((list) =>
          list.flatMap((x) =>
            x.key !== a.key
              ? [x]
              : left.paths.length
                ? [
                    {
                      ...x,
                      paths: left.paths,
                      pressures: left.pressures,
                      rects: [inkBox(left.paths)],
                    },
                  ]
                : [],
          ),
        );
      }
      for (const a of annotationsRef.current) {
        if (a.type !== "ink" || a.pageIndex !== at.pageIndex || !a.key)
          continue;
        const left = rubAll(a);
        if (!left) continue;
        erased.current.add(a.key);
        change(
          a.key,
          left.paths.length
            ? {
                paths: left.paths,
                pressures: left.pressures,
                rects: [inkBox(left.paths)],
              }
            : null,
        );
      }
    },
    [change, setInking],
  );
  // Undo: the last stroke goes, from the drawing under way, else from the
  // last drawing saved this time (Zotero told as the eraser tells it).
  const undoInk = useCallback(() => {
    const d = draftRef.current;
    if (d?.paths.length) {
      const next =
        d.paths.length > 1
          ? {
              ...d,
              paths: d.paths.slice(0, -1),
              pressures: d.pressures.slice(0, -1),
            }
          : null;
      draftRef.current = next;
      setDraft(next);
      return;
    }
    while (drawnKeys.current.length) {
      const key = drawnKeys.current[drawnKeys.current.length - 1];
      const a = annotationsRef.current.find((x) => x.key === key);
      if (!a?.paths?.length) {
        drawnKeys.current.pop();
        continue;
      }
      const paths = a.paths.slice(0, -1);
      if (!paths.length) drawnKeys.current.pop();
      change(
        key,
        paths.length
          ? {
              paths,
              pressures: a.pressures?.slice(0, -1),
              rects: [inkBox(paths)],
            }
          : null,
      );
      erased.current.add(key);
      // Once the page has it: what's sent is what's shown.
      window.setTimeout(() => onEraseEndRef.current(), 0);
      return;
    }
  }, [change]);
  const onEraseEnd = useCallback(() => {
    const keys = [...erased.current];
    erased.current.clear();
    // A PDF of your own: its highlights file is saved with the change.
    if (local || !keys.length) return;
    const { apiKey, userID } = useZoteroStore.getState();
    if (!apiKey || !userID) return;
    for (const key of keys) {
      const now = annotationsRef.current.find((a) => a.key === key);
      void (async () => {
        try {
          if (!now?.paths?.length) {
            await deleteZoteroItem(apiKey, userID, key);
          } else {
            await updateZoteroAnnotation(apiKey, userID, key, {
              position: inkPosition({
                pageIndex: now.pageIndex,
                width: now.width ?? 2,
                paths: now.paths,
                tool: now.tool,
                pressures: now.pressures,
              }),
            });
          }
        } catch (err) {
          change(key, {});
          toast.error(`Couldn't erase it in Zotero: ${errorText(err)}`);
        }
      })();
    }
  }, [local, change]);
  const onEraseEndRef = useRef(onEraseEnd);
  onEraseEndRef.current = onEraseEnd;
  // The tool before this one (the Pencil's "switch to previous").
  const previousTool = useRef<DrawTool>(choice.tool);
  const toolNow = useRef<DrawTool>(choice.tool);
  if (toolNow.current !== choice.tool) {
    previousTool.current = toolNow.current;
    toolNow.current = choice.tool;
  }
  // The drawing palette brought to the Pencil's tip (squeeze, or a
  // double-tap set to show the palette), as GoodNotes and Procreate do.
  const [paletteAt, setPaletteAt] = useState<{ x: number; y: number } | null>(
    null,
  );
  // The Apple Pencil's double-tap and squeeze (main.mm passes them on), as
  // Settings › Apple Pencil asks: the eraser and back, the tool before, or
  // the palette. Not drawing, either one starts drawing.
  useEffect(() => {
    const onGesture = (e: Event) => {
      // Two papers side by side: the one in use takes it (the main one has
      // Back; the second hasn't).
      const panels = useIPadPanels.getState();
      // Writing in the notebook beside it, or on the Notebooks page: the
      // notebook takes them.
      if (
        IS_IPAD &&
        ((panels.side === "notebook" && panels.active === "notebook") ||
          useNav.getState().section === "notebooks")
      )
        return;
      if (
        IS_IPAD &&
        panels.side === "paper" &&
        panels.second &&
        (panels.active === "main") !== Boolean(onBack)
      )
        return;
      const { action, x, y } =
        (e as CustomEvent<{ action: string; x?: number; y?: number }>).detail ??
        {};
      if (!action || action === "ignore" || action === "shortcut") return;
      if (!drawingOn) {
        setDrawingOn(true);
        return;
      }
      const c = choiceRef.current;
      commitInk();
      if (action === "eraser") {
        setChoice(
          c.tool === "eraser"
            ? { ...c, tool: c.lastPen }
            : { ...c, tool: "eraser", lastPen: c.tool },
        );
      } else if (action === "previous") {
        const to = previousTool.current;
        if (to === c.tool) return;
        setChoice({
          ...c,
          tool: to,
          lastPen: c.tool === "eraser" ? c.lastPen : c.tool,
        });
      } else {
        setPaletteAt(
          x !== undefined && y !== undefined
            ? { x, y }
            : { x: window.innerWidth / 2, y: window.innerHeight / 2 },
        );
      }
    };
    window.addEventListener("pencil-double-tap", onGesture);
    window.addEventListener("pencil-squeeze", onGesture);
    return () => {
      window.removeEventListener("pencil-double-tap", onGesture);
      window.removeEventListener("pencil-squeeze", onGesture);
    };
  }, [drawingOn, commitInk, setChoice, onBack]);
  // Leaving (or the app going away): what's drawn is saved now.
  useEffect(() => {
    const off = onFlush(commitInk);
    return () => {
      off();
      commitInk();
    };
  }, [commitInk]);
  const onPage = useMemo(
    () => [
      ...shown,
      ...inking,
      ...(draft ? [inkAnnotation("ink-draft", draft)] : []),
    ],
    [shown, inking, draft],
  );
  const count = shown.length;

  // Brought to the highlight (or page) a link asked for, once the pages
  // are there, and again for each new request.
  const scrollToPageRef = useRef<((page: number) => void) | null>(null);
  const focusAnnotationRef = useRef<((key: string) => boolean) | null>(null);
  const [loaded, setLoaded] = useState(false);
  const focus = paper.focus;
  // Opened where it was left: at its bookmark, or the page last open.
  const reopened = useRef(false);
  useEffect(() => {
    if (!loaded || focus || reopened.current) return;
    reopened.current = true;
    const place = useBookmarkStore.getState().places[placeKey];
    const page = place?.bookmark ?? place?.last;
    if (!page || page <= 1) return;
    const timer = setTimeout(() => scrollToPageRef.current?.(page), 60);
    return () => clearTimeout(timer);
  }, [loaded, focus, placeKey]);
  useEffect(() => {
    if (!loaded || !focus) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      tries++;
      const key = focus.annotationKey;
      if (key && focusAnnotationRef.current?.(key)) return;
      if (key && tries < 30) {
        timer = setTimeout(attempt, 100);
        return;
      }
      if (focus.page) scrollToPageRef.current?.(focus.page);
    };
    timer = setTimeout(attempt, 60);
    return () => clearTimeout(timer);
  }, [loaded, focus]);
  const zoteroConnected = useZoteroStore((s) => s.isAuthenticated);
  // On the iPad: pages scrolled down, or turned like a book's.
  const readerLayout = useSettingsStore((s) => s.readerLayout);
  const setReaderLayout = useSettingsStore((s) => s.setReaderLayout);
  // A PDF of your own: only once its highlights are read (unreadable, a new
  // one couldn't be saved without losing the others).
  const canHighlight = Boolean(
    (paper.zotero && zoteroConnected) || (local && localNotes !== null),
  );
  const [selection, setSelection] = useState<PdfTextSelection | null>(null);
  const [noteFor, setNoteFor] = useState<PdfTextSelection | null>(null);
  // Just highlighted: a comment on it, if you like, without another click.
  const [justMade, setJustMade] = useState<{
    annotation: PdfAnnotationRect;
    color: AnnotationColor;
    at: { left: number; top: number };
  } | null>(null);
  const [filing, setFiling] = useState<PdfTextSelection | null>(null);
  // A reference selected in the paper, being added to a reading list.
  const [citing, setCiting] = useState<PdfTextSelection | null>(null);
  // A citation tapped: its references, in a bubble.
  const [referring, setReferring] = useState<{
    text: string;
    pageNumber: number;
    position: { left: number; top: number };
  } | null>(null);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  // A highlight right-clicked: its menu, then the idea or topic picker.
  const [highlightMenu, setHighlightMenu] = useState<{
    annotation: PdfAnnotationRect;
    at: { left: number; top: number };
    /** Picking the note it goes in. */
    picking?: boolean;
  } | null>(null);
  // The vault notes quoting each highlight, for its menu.
  const vaultIndex = useVaultStore((s) => s.index);
  const quotedIn = useMemo(() => notesByHighlight(vaultIndex), [vaultIndex]);
  // A highlight's note being written or changed.
  const [editingNote, setEditingNote] = useState<{
    annotation: PdfAnnotationRect;
    at: { left: number; top: number };
  } | null>(null);

  // A citation's entry in this paper's own reference list.
  const findInReferences = useCallback(
    (cite: Cite) =>
      paperLines(paper.data).then((lines) => findReference(cite, lines)),
    [paper.data],
  );

  const actions = useMemo<ToolbarAction[]>(
    () => [
      {
        id: "copy",
        label: "Copy",
        icon: <CopyIcon className="size-4" />,
        hint: IS_IPAD ? undefined : "⌘C",
      },
      ...(canHighlight
        ? [
            {
              id: "note",
              label: "Comment",
              icon: <MessageSquarePlusIcon className="size-4" />,
            },
            {
              id: "file",
              label: "Add to note…",
              icon: <NotebookPenIcon className="size-4" />,
            },
          ]
        : []),
      // A paper it cites, to read later.
      {
        id: "toread",
        label: "Add to read…",
        icon: <BookmarkPlusIcon className="size-4" />,
      },
      // A word looked up, a passage translated.
      ...(selection && definable(selection.text)
        ? [
            {
              id: "define",
              label: "Define",
              icon: <BookOpenTextIcon className="size-4" />,
            },
          ]
        : []),
      {
        id: "translate",
        label: "Translate",
        icon: <LanguagesIcon className="size-4" />,
      },
    ],
    [canHighlight, local, selection],
  );

  // The highlighter's last highlight: a stroke soon after, in the same
  // color, going on from it onto the next line extends it (a passage over
  // two lines is one highlight, as when it's selected).
  const lastStroke = useRef<{
    key: string;
    made: PdfTextSelection;
    color: AnnotationColor;
    at: number;
  } | null>(null);
  const extendHighlight = (
    made: PdfTextSelection,
    color: AnnotationColor,
  ): boolean => {
    const last = lastStroke.current;
    if (
      !last ||
      last.color !== color ||
      last.made.pageNumber !== made.pageNumber ||
      Date.now() - last.at > 4000 ||
      !made.rects.length ||
      !last.made.rects.length
    )
      return false;
    // Its first line just below the last one's last line.
    const prev = last.made.rects[last.made.rects.length - 1];
    const lineHeight = Math.abs(prev[3] - prev[1]) || 10;
    const prevBottom = Math.min(prev[1], prev[3]);
    const nextTop = Math.max(made.rects[0][1], made.rects[0][3]);
    const gap = prevBottom - nextTop;
    if (gap < -lineHeight * 0.3 || gap > lineHeight * 1.3) return false;
    const rects = mergeLineRects([...last.made.rects, ...made.rects]);
    const joined = /[a-z]-$/.test(last.made.text)
      ? `${last.made.text.slice(0, -1)}${made.text}`
      : `${last.made.text} ${made.text}`;
    const whole: PdfTextSelection = { ...last.made, text: joined, rects };
    lastStroke.current = { ...last, made: whole, at: Date.now() };
    change(last.key, { rects, text: joined });
    const { apiKey, userID } = useZoteroStore.getState();
    if (paper.zotero && apiKey && userID && !last.key.startsWith("local")) {
      void updateZoteroAnnotation(apiKey, userID, last.key, {
        text: joined,
        position: JSON.stringify({
          pageIndex: made.pageNumber - 1,
          rects,
        }),
      })
        .then(() => refreshPaperNote(paper))
        .catch((err) =>
          toast.error(`Couldn't extend the highlight: ${errorText(err)}`),
        );
    }
    return true;
  };
  // A selection highlighted (from the menu, or with the highlighter): saved,
  // then the bubble to comment on it or file it, as for any highlight.
  const highlightNow = (made: PdfTextSelection, color: AnnotationColor) => {
    const at = made.position;
    void saveHighlight(paper, made, color, undefined, true, onAdded).then(
      (key) => {
        if (!key) return;
        lastStroke.current = {
          key,
          made: { ...made, rects: mergeLineRects(made.rects) },
          color,
          at: Date.now(),
        };
        setJustMade({
          annotation: {
            key,
            pageIndex: made.pageNumber - 1,
            rects: [],
            color: ZOTERO_COLOR[color],
            type: "highlight",
            text: made.text,
          },
          color,
          at,
        });
      },
    );
  };
  const recolor = async (a: PdfAnnotationRect, color: AnnotationColor) => {
    if (local && a.key) {
      change(a.key, { color: ZOTERO_COLOR[color] });
      return;
    }
    const { apiKey, userID } = useZoteroStore.getState();
    if (!a.key || !apiKey || !userID) return;
    const before = a.color;
    const hex = ZOTERO_COLOR[color];
    change(a.key, { color: hex });
    try {
      await updateZoteroAnnotation(apiKey, userID, a.key, { color: hex });
      refreshPaperNote(paper);
    } catch (err) {
      change(a.key, { color: before });
      toast.error(`Couldn't change it in Zotero: ${errorText(err)}`);
    }
  };

  const renote = async (a: PdfAnnotationRect, comment: string) => {
    if (local && a.key) {
      if (comment === (a.comment ?? "")) return;
      change(a.key, { comment });
      toast.success(comment ? "Comment saved" : "Comment removed");
      // The notes quoting it show the new comment too.
      void updatePassageComment(a.key, a.comment, comment).catch(() => []);
      return;
    }
    const { apiKey, userID } = useZoteroStore.getState();
    if (!a.key || !apiKey || !userID) return;
    if (comment === (a.comment ?? "")) return;
    change(a.key, { comment });
    try {
      await updateZoteroAnnotation(apiKey, userID, a.key, { comment });
      await updatePassageComment(a.key, a.comment, comment).catch(() => []);
      refreshPaperNote(paper);
      toast.success(comment ? "Note saved to Zotero" : "Note removed");
    } catch (err) {
      change(a.key, { comment: a.comment });
      toast.error(`Couldn't save it in Zotero: ${errorText(err)}`);
    }
  };

  const removeHighlight = async (a: PdfAnnotationRect) => {
    if (local && a.key) {
      change(a.key, null);
      // Its passage leaves the notes it was added to.
      const notes = await removePassageEverywhere(a.key, a.comment).catch(
        () => [] as string[],
      );
      toast.success(
        notes.length
          ? `Highlight deleted, and its passage from ${notes.map((n) => `“${n}”`).join(", ")}`
          : "Highlight deleted",
      );
      return;
    }
    const { apiKey, userID } = useZoteroStore.getState();
    if (!a.key || !apiKey || !userID) return;
    change(a.key, null);
    try {
      await deleteZoteroItem(apiKey, userID, a.key);
      refreshPaperNote(paper);
    } catch (err) {
      change(a.key, {});
      toast.error(`Couldn't delete it in Zotero: ${errorText(err)}`);
      return;
    }
    // Its passage leaves the ideas and topics it was added to.
    const notes = await removePassageEverywhere(a.key, a.comment).catch(
      () => [] as string[],
    );
    toast.success(
      notes.length
        ? `Highlight deleted, and its passage from ${notes.map((n) => `“${n}”`).join(", ")}`
        : "Highlight deleted",
    );
    // The paper's own note lists its highlights.
    if (paper.zotero)
      void addPaperToVault(paper.zotero.itemKey).catch(() => {});
  };

  // Esc closes the highlight's menu and the note box too.
  const anyOpen = Boolean(
    noteFor || editingNote || (highlightMenu && !highlightMenu.picking),
  );
  useEffect(() => {
    if (!anyOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setNoteFor(null);
      setEditingNote(null);
      setHighlightMenu((m) => (m && !m.picking ? null : m));
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [anyOpen]);

  const searchOpenRef = useRef<(() => void) | null>(null);
  // Its table of contents (none for most papers), and going to a place.
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const goToRef = useRef<((page: number, y?: number) => void) | null>(null);
  const dismiss = () => {
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };

  // The iPad's bars make way while you read on, and come back when you
  // scroll up, reach the top, or tap the page.
  const chromeHidden = useReaderChrome((st) => st.hidden);
  const scrolled = useRef(0);
  const onScrollBy = useCallback((dy: number) => {
    scrolled.current =
      Math.sign(dy) === Math.sign(scrolled.current)
        ? scrolled.current + dy
        : dy;
    const { hidden } = useReaderChrome.getState();
    if (!hidden && scrolled.current > 60) {
      useReaderChrome.setState({ hidden: true });
    } else if (hidden && scrolled.current < -30) {
      useReaderChrome.setState({ hidden: false });
    }
  }, []);
  const onPageTap = useCallback(() => {
    useReaderChrome.setState((st) => ({ hidden: !st.hidden }));
  }, []);
  useEffect(() => () => useReaderChrome.setState({ hidden: false }), []);

  return (
    <div
      ref={wrapperRef}
      className="relative flex h-full min-w-0 flex-col bg-muted/50"
    >
      <div
        data-hidden={IS_IPAD && chromeHidden ? "" : undefined}
        className={cn(
          "reader-chrome",
          inline
            ? "flex h-8 shrink-0 items-center gap-1 border-b bg-background px-2"
            : "pane-header flex h-[calc(var(--workspace-topbar-height)+var(--titlebar-height))] shrink-0 items-center gap-1.5 border-b px-3 pt-[var(--titlebar-height)]",
        )}
      >
        {/* iPad: Back to the list, and the paper's title. */}
        {onBack && (
          <>
            <Button
              variant="ghost"
              className="h-10 shrink-0 gap-0.5 px-2 text-[15px]"
              onClick={onBack}
            >
              <ChevronLeftIcon className="size-5" />
              Library
            </Button>
            <PanelButtons at="start" />
            <span className="min-w-0 flex-1 truncate text-center font-medium text-[15px]">
              {paper.label}
            </span>
            <RecentPapers current={itemKey} />
            <PanelButtons at="end" />
          </>
        )}
        {!inline && (
          <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        {!inline && (
          <span className="min-w-0 flex-1 truncate font-medium text-sm">
            {paper.label}
          </span>
        )}
        {status ??
          (!onBack && count > 0 && (
            <span
              className={
                inline
                  ? "min-w-0 flex-1 truncate text-muted-foreground text-xs"
                  : "shrink-0 text-muted-foreground text-xs"
              }
            >
              {count} highlight{count === 1 ? "" : "s"}
            </span>
          ))}
        {inline && !onBack && !status && count === 0 && (
          <span className="flex-1" />
        )}
        {earlier.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 gap-1 px-2 text-muted-foreground text-xs"
                title="Highlights whose text isn't in this version of the PDF"
              >
                <HistoryIcon className="size-3.5" />
                {earlier.length} from earlier versions
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <p className="border-b px-3 py-2 text-muted-foreground text-xs">
                Not in this version of the PDF
              </p>
              <ul className="max-h-80 overflow-y-auto py-1">
                {earlier.map((a) => (
                  <li
                    key={a.key}
                    className="group flex items-start gap-2 px-3 py-1.5"
                  >
                    <span
                      className="mt-1 size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: a.color }}
                    />
                    <span className="min-w-0 flex-1 text-xs">
                      <span className="line-clamp-3">{a.text}</span>
                      {a.comment && (
                        <span className="mt-0.5 line-clamp-2 block text-muted-foreground">
                          {a.comment}
                        </span>
                      )}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                      title="Delete"
                      aria-label="Delete"
                      onClick={() => void removeHighlight(a)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        )}
        {outline.length > 0 && (
          <Contents
            entries={outline}
            onGo={(e) => goToRef.current?.(e.page, e.y)}
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={() => searchOpenRef.current?.()}
          title="Find in this paper (⌘F)"
          aria-label="Find in this paper"
        >
          <SearchIcon className="size-3.5" />
        </Button>
        {itemKey && <ReadingStatusButton itemKey={itemKey} />}
        {bookmark && readingPage !== bookmark && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => scrollToPageRef.current?.(bookmark)}
            title="Go to the bookmark"
          >
            <BookmarkIcon className="size-3.5" />
            p. {bookmark}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={toggleBookmark}
          title={
            bookmark === (readingPage ?? 1)
              ? "Remove the bookmark"
              : "Bookmark this page"
          }
          aria-label={
            bookmark === (readingPage ?? 1)
              ? "Remove the bookmark"
              : "Bookmark this page"
          }
        >
          <BookmarkIcon
            className="size-3.5"
            fill={bookmark === (readingPage ?? 1) ? "currentColor" : "none"}
          />
        </Button>
        {headerActions}
        {!inline && <FullWindowButton />}
        {!inline && paper.zotero && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => {
              const { itemKey } = paper.zotero ?? {};
              if (!itemKey) return;
              // To the Reference panel's preview, beside the editor.
              useDockStore.getState().setOpen("reference", true);
              useLibraryPreview.getState().ask({ itemKey, label: paper.label });
              useReadingStore.getState().close(paper.id);
            }}
            title="Move to the side panel"
            aria-label="Move to the side panel"
          >
            <PanelRightIcon className="size-3.5" />
          </Button>
        )}
        {IS_IPAD && canHighlight && (
          <Button
            variant={drawingOn ? "secondary" : "ghost"}
            size="icon"
            className="size-7"
            onClick={() => {
              if (drawingOn) commitInk();
              setDrawingOn(!drawingOn);
            }}
            title={drawingOn ? "Stop drawing" : "Draw with the Apple Pencil"}
            aria-label={
              drawingOn ? "Stop drawing" : "Draw with the Apple Pencil"
            }
            aria-pressed={drawingOn}
          >
            <PenLineIcon className="size-3.5" />
          </Button>
        )}
        {/* A pinch zooms on the iPad. */}
        {!IS_IPAD && (
          <>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => changeScale(scale - 0.1)}
              disabled={scale <= 0.25}
              title="Zoom out"
              aria-label="Zoom out"
            >
              <MinusIcon className="size-3.5" />
            </Button>
            <span className="w-10 text-center text-muted-foreground text-xs tabular-nums">
              {Math.round(scale * 100)}%
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => changeScale(scale + 0.1)}
              disabled={scale >= 4}
              title="Zoom in"
              aria-label="Zoom in"
            >
              <PlusIcon className="size-3.5" />
            </Button>
          </>
        )}
      </div>
      {visible && selection && (
        <SelectionToolbar
          anchor={{
            x: selection.position.left,
            y: selection.position.top,
            aboveY: selection.firstTop,
          }}
          contextLabel={paper.label}
          actions={actions}
          onDismiss={dismiss}
          onSendPrompt={(prompt) => {
            useClaudeChatStore.getState().sendPrompt(prompt, {
              label: paper.label,
              filePath: paper.label,
              selectedText: `[From “${paper.label}”, page ${selection.pageNumber}]\n${selection.text}`,
            });
            dismiss();
          }}
          onAction={(id) => {
            if (id === "copy") {
              navigator.clipboard
                .writeText(selection.text)
                .then(() => toast.success("Copied"))
                .catch(() => toast.error("Couldn't copy"));
              dismiss();
            } else if (id === "note") {
              setNoteFor(selection);
              setSelection(null);
            } else if (id === "file") {
              setFiling(selection);
              setSelection(null);
            } else if (id === "toread") {
              setCiting(selection);
              setSelection(null);
            } else if (id === "define" || id === "translate") {
              setLookup({
                kind: id,
                text: selection.text,
                at: selection.position,
              });
              dismiss();
            }
          }}
          onHighlight={
            canHighlight
              ? (color) => {
                  const made = selection;
                  dismiss();
                  highlightNow(made, color);
                }
              : undefined
          }
        />
      )}
      {highlightMenu && !highlightMenu.picking && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setHighlightMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setHighlightMenu(null);
            }}
          />
          <div
            className={cn(
              "highlight-menu glass fixed z-50 rounded-md border border-border bg-popover p-1 text-sm shadow-lg",
              IS_IPAD ? "w-80" : "w-60",
            )}
            style={{
              left: Math.min(
                highlightMenu.at.left,
                window.innerWidth - (IS_IPAD ? 330 : 250),
              ),
              top: Math.min(
                highlightMenu.at.top,
                window.innerHeight -
                  (highlightMenu.annotation.comment ? 320 : 200),
              ),
            }}
          >
            <div className="flex items-center gap-1.5 px-2 py-1.5">
              {(Object.keys(SWATCHES) as AnnotationColor[]).map((color) => (
                <button
                  key={color}
                  type="button"
                  title={`Make it ${color}`}
                  aria-label={`Make it ${color}`}
                  onClick={() => {
                    void recolor(highlightMenu.annotation, color);
                    setHighlightMenu(null);
                  }}
                  className="size-4 rounded-full ring-offset-1 ring-offset-popover hover:ring-2 hover:ring-ring"
                  style={{ backgroundColor: SWATCHES[color] }}
                />
              ))}
            </div>
            {/* The comment itself, to read where the highlight is (a tap
                on it edits it). */}
            {highlightMenu.annotation.comment && (
              <button
                type="button"
                title="Edit comment"
                onClick={() => {
                  setEditingNote({
                    annotation: highlightMenu.annotation,
                    at: highlightMenu.at,
                  });
                  setHighlightMenu(null);
                }}
                className="highlight-comment mx-1 mb-1 block max-h-44 w-[calc(100%-0.5rem)] overflow-y-auto whitespace-pre-wrap rounded-sm border-l-2 bg-muted/50 px-2.5 py-2 text-left text-[13px] text-foreground leading-snug hover:bg-muted"
                style={{
                  borderLeftColor:
                    SWATCHES[
                      highlightMenu.annotation.color as AnnotationColor
                    ] ?? undefined,
                }}
              >
                {highlightMenu.annotation.comment}
              </button>
            )}
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              onClick={() => {
                setEditingNote({
                  annotation: highlightMenu.annotation,
                  at: highlightMenu.at,
                });
                setHighlightMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
            >
              <MessageSquarePlusIcon className="size-3.5" />
              {highlightMenu.annotation.comment
                ? "Edit comment"
                : "Add comment"}
            </button>
            {
              <button
                type="button"
                onClick={() =>
                  setHighlightMenu({ ...highlightMenu, picking: true })
                }
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
              >
                <NotebookPenIcon className="size-3.5" />
                Add to note…
              </button>
            }
            {(() => {
              const quoting = highlightMenu.annotation.key
                ? (quotedIn.get(highlightMenu.annotation.key) ?? []).filter(
                    (n) => n.kind !== "paper",
                  )
                : [];
              return quoting.length > 0 ? (
                <>
                  <div className="my-1 h-px bg-border" />
                  <div className="px-2 py-1 text-muted-foreground text-xs">
                    In your vault
                  </div>
                  {quoting.map((n) => (
                    <button
                      key={n.path}
                      type="button"
                      onClick={() => {
                        openInVault(n.name);
                        setHighlightMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted"
                    >
                      <Link2Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{n.title}</span>
                    </button>
                  ))}
                </>
              ) : null;
            })()}
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              onClick={() => {
                void removeHighlight(highlightMenu.annotation);
                setHighlightMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-destructive text-xs hover:bg-destructive/10"
            >
              <Trash2Icon className="size-3.5" />
              Delete annotation
            </button>
          </div>
        </>
      )}
      {highlightMenu?.picking && (
        <NotePicker
          anchor={highlightMenu.at}
          marker={
            highlightMenu.annotation.key
              ? `annotation=${highlightMenu.annotation.key}`
              : undefined
          }
          onCancel={() => setHighlightMenu(null)}
          onPick={(name) => fileExisting(paper, highlightMenu.annotation, name)}
        />
      )}
      {lookup && <LookupCard lookup={lookup} onClose={() => setLookup(null)} />}
      {referring && (
        <ReferenceBubble
          text={referring.text}
          at={referring.position}
          findReference={findInReferences}
          onAdd={(cite) => {
            setCiting({
              text: citeText(cite),
              pageNumber: referring.pageNumber,
              position: referring.position,
            } as PdfTextSelection);
            setReferring(null);
          }}
          onClose={() => setReferring(null)}
        />
      )}
      {citing && (
        <CiteToRead
          text={citing.text}
          findReference={findInReferences}
          from={paper.label}
          page={citing.pageNumber}
          at={citing.position}
          onClose={() => {
            setCiting(null);
            window.getSelection()?.removeAllRanges();
          }}
        />
      )}
      {filing && (
        <NotePicker
          anchor={filing.position}
          onCancel={() => setFiling(null)}
          onPick={async (name) => {
            window.getSelection()?.removeAllRanges();
            await fileHighlight(paper, filing, name, onAdded);
          }}
        />
      )}
      {editingNote && (
        <div
          className="fixed z-50 w-72 rounded-lg border border-border bg-background p-2.5 shadow-xl"
          style={{
            left: Math.min(editingNote.at.left, window.innerWidth - 300),
            top: Math.min(editingNote.at.top + 8, window.innerHeight - 180),
          }}
        >
          <NoteInput
            placeholder="Your comment, saved in Zotero…"
            initial={editingNote.annotation.comment ?? ""}
            autoFocus
            submitLabel="Save"
            onSubmit={(text) => {
              void renote(editingNote.annotation, text.trim());
              setEditingNote(null);
            }}
            onCancel={() => setEditingNote(null)}
          />
        </div>
      )}
      {noteFor && (
        <QuickComment
          at={noteFor.position}
          color="yellow"
          placeholder={
            local ? "Your comment…" : "Your comment, saved in Zotero…"
          }
          onSave={(text, color) => {
            if (!text) return;
            void saveHighlight(paper, noteFor, color, text, false, onAdded);
            window.getSelection()?.removeAllRanges();
          }}
          onClose={() => setNoteFor(null)}
        />
      )}
      {justMade && (
        <QuickComment
          key={justMade.annotation.key}
          at={justMade.at}
          color={justMade.color}
          placeholder="Add a comment (optional)"
          // The iPad's keyboard would cover the page after each highlight
          // (the Pencil's especially): tapped into when wanted.
          focus={!IS_IPAD}
          onSave={(text, color) => {
            const a = justMade.annotation;
            if (color !== justMade.color) void recolor(a, color);
            if (text) void renote(a, text);
          }}
          onClose={() => setJustMade(null)}
        />
      )}
      {drawingOn && (
        <InkPalette
          choice={choice}
          at={paletteAt ?? undefined}
          onAway={() => setPaletteAt(null)}
          onChange={(next) => {
            commitInk();
            setChoice(next);
          }}
          onDone={() => {
            commitInk();
            setPaletteAt(null);
            setDrawingOn(false);
          }}
          onUndo={undoInk}
        />
      )}
      <PdfViewer
        pageLayout={IS_IPAD ? readerLayout : "scroll"}
        onPageLayoutChange={IS_IPAD ? setReaderLayout : undefined}
        progress={IS_IPAD && !chromeHidden}
        // Turning a page puts the controls away, as e-readers do.
        onPageTurn={() => useReaderChrome.setState({ hidden: true })}
        onTextSelect={setSelection}
        drawing={drawingOn ? drawingFor(choice) : null}
        onInk={onInk}
        onScrollBy={IS_IPAD ? onScrollBy : undefined}
        onPageTap={IS_IPAD ? onPageTap : undefined}
        onCitationTap={(cite) => setReferring(cite)}
        onHighlighterText={
          canHighlight
            ? (made) => {
                const color = nearestHighlight(choice.color.highlighter);
                if (!extendHighlight(made, color)) highlightNow(made, color);
              }
            : undefined
        }
        onHighlighterArea={
          canHighlight
            ? (area) => {
                const color = nearestHighlight(choice.color.highlighter);
                void saveHighlight(
                  paper,
                  area,
                  color,
                  undefined,
                  true,
                  onAdded,
                  "image",
                ).then((key) => {
                  if (!key) return;
                  // Its picture in the vault, for the paper's note to show.
                  if (paper.zotero) {
                    void ensureAreaImage(paper.data, {
                      key,
                      pageIndex: area.pageNumber - 1,
                      rect: area.rects[0],
                      pageHeight: area.pageHeight,
                    })
                      .then(() => refreshPaperNote(paper))
                      .catch(() => {});
                  }
                  // Its menu at once: a comment, Add to note (its picture).
                  setHighlightMenu({
                    annotation: {
                      key,
                      type: "image",
                      pageIndex: area.pageNumber - 1,
                      rects: area.rects,
                      color: ZOTERO_COLOR[color],
                    },
                    at: area.position,
                  });
                });
              }
            : undefined
        }
        onErase={onErase}
        onEraseEnd={onEraseEnd}
        onAnnotationContextMenu={
          canHighlight
            ? (annotation, at) => setHighlightMenu({ annotation, at })
            : undefined
        }
        data={paper.data}
        scale={scale}
        rootFileId={paper.id}
        onScaleChange={changeScale}
        scrollToPageRef={scrollToPageRef}
        focusAnnotationRef={focusAnnotationRef}
        searchOpenRef={searchOpenRef}
        onOutline={setOutline}
        goToRef={goToRef}
        onLoadSuccess={(pages) => {
          setLoaded(true);
          setPageCount(pages);
          // Its length, for the library's list.
          if (itemKey) usePageCounts.getState().remember(itemKey, pages);
        }}
        onCurrentPageChange={setReadingPage}
        onFirstPageSize={(width) => {
          pageWidthRef.current = width;
          fitIfNew();
        }}
        annotations={onPage}
        theme={theme}
        onThemeChange={setTheme}
      />
      {/* Where you are in it (iPad), with the bars. */}
      {IS_IPAD && pageCount ? (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute right-4 bottom-[calc(1rem+var(--ink-palette-room,0px)+env(safe-area-inset-bottom))] z-10 rounded-full border border-border bg-popover px-3 py-1 text-sm tabular-nums shadow transition-opacity duration-200",
            chromeHidden && "opacity-0",
          )}
        >
          {readingPage ?? 1} / {pageCount}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Another paper without leaving the reader (iPad, full screen): the ones
 * read lately, a tap away.
 */
function RecentPapers({ current }: { current?: string }) {
  const recent = useBookmarkStore((st) => st.recent);
  const others = recent.filter((r) => r.itemKey !== current).slice(0, 12);
  const [open, setOpen] = useState(false);
  if (!others.length) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className="h-10 shrink-0 gap-1.5 px-2 text-[15px]"
          title="Recent papers"
        >
          <LibraryIcon className="size-5" />
          Recent
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-1">
        <p className="px-3 pt-2 pb-1 text-muted-foreground text-xs">
          Read lately
        </p>
        <ul className="max-h-[60vh] overflow-y-auto">
          {others.map((r) => (
            <li key={r.itemKey}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center rounded-md px-3 py-2 text-left text-[15px] hover:bg-muted"
                onClick={() => {
                  setOpen(false);
                  useLibraryPreview
                    .getState()
                    .ask({ itemKey: r.itemKey, label: r.label });
                }}
              >
                <span className="line-clamp-2">{r.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** The paper's table of contents (when it has one): a tap goes there. */
function Contents({
  entries,
  onGo,
}: {
  entries: PdfOutlineEntry[];
  onGo: (entry: PdfOutlineEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          title="Contents"
          aria-label="Contents"
        >
          <ListTreeIcon className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1">
        <p className="px-3 pt-2 pb-1 text-muted-foreground text-xs">Contents</p>
        <ul className="max-h-[65vh] overflow-y-auto">
          {entries.map((e, i) => (
            <li key={`${e.page}-${i}`}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onGo(e);
                }}
                className={cn(
                  "flex w-full items-baseline gap-2 rounded-md py-1.5 pr-2 text-left hover:bg-muted",
                  IS_IPAD ? "min-h-11 text-[15px]" : "text-sm",
                  e.depth === 0 && "font-medium",
                )}
                style={{
                  paddingLeft: `${0.75 + Math.min(e.depth, 4) * 0.9}rem`,
                }}
              >
                <span className="min-w-0 flex-1">{e.title}</span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {e.page + 1}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The iPad reader's buttons for what's around the paper: the library slid
 * over it, and the vault (the paper's note, or a second paper) beside it.
 * Each sits on the side its panel comes from: the library's at the start
 * of the bar when it comes from the left (or top), else at the end.
 */
function PanelButtons({ at }: { at: "start" | "end" }) {
  const library = useIPadPanels((st) => st.library);
  const side = useIPadPanels((st) => st.side);
  const edges = useIPadPanels((st) => st.edges);
  const libraryFirst = edges.library === "left" || edges.library === "top";
  const showLibrary = (at === "start") === libraryFirst;
  const LibraryPanelIcon =
    edges.library === "right"
      ? PanelRightIcon
      : edges.library === "top"
        ? PanelTopIcon
        : PanelLeftIcon;
  return showLibrary ? (
    <Button
      variant={library ? "secondary" : "ghost"}
      size="icon"
      className="size-10 shrink-0"
      aria-pressed={library}
      title="Library"
      aria-label="Show the library"
      onClick={() =>
        useIPadPanels.setState({ library: !library, picking: false })
      }
    >
      <LibraryPanelIcon className="size-5" />
    </Button>
  ) : (
    <>
      <Button
        variant={side === "notebook" ? "secondary" : "ghost"}
        size="icon"
        className="size-10 shrink-0"
        aria-pressed={side === "notebook"}
        title="Notebook"
        aria-label="Show the notebook"
        onClick={() =>
          useIPadPanels.setState({
            side: side === "notebook" ? null : "notebook",
          })
        }
      >
        <NotebookPenIcon className="size-5" />
      </Button>
      <Button
        variant={side === "note" || side === "paper" ? "secondary" : "ghost"}
        size="icon"
        className="size-10 shrink-0"
        aria-pressed={side === "note" || side === "paper"}
        title="Vault"
        aria-label="Show the vault"
        onClick={() => {
          const st = useIPadPanels.getState();
          useIPadPanels.setState({
            side:
              st.side === "note" || st.side === "paper"
                ? null
                : st.lastSide === "paper" && st.second
                  ? "paper"
                  : st.second && !st.lastSide
                    ? "paper"
                    : "note",
          });
        }}
      >
        <NotebookTextIcon className="size-5" />
      </Button>
    </>
  );
}
