import { useEffect, useRef, useState, useCallback, useMemo, memo } from "react";
import { markerPath } from "./marker-path";
import { liveViewers } from "@/lib/mupdf/viewers";
import { inkOutline, strokePoints } from "./ink-tools";
import { IS_IPAD } from "@/lib/platform";
import { create } from "zustand";
import { mergeLineRects } from "@/lib/pdf-line-rects";
import { getMupdfClient } from "@/lib/mupdf/mupdf-client";
import { toast } from "sonner";
import { createLogger } from "@/lib/debug/logger";
import { noteDuration } from "@/lib/debug/frame-watch";
import { APP_VISIBILITY_RESTORED } from "@/lib/debug/log-store";
import type { StructuredTextData, LinkData } from "@/lib/mupdf/types";
import type { PdfAnnotationRect } from "./pdf-viewer";
import type { PdfMark } from "@/lib/annotations/pdf-placement";

/** Documents already told their pages have no text to select. */
const toldNoText = new Set<number>();

const log = createLogger("mupdf-page");
// On the iPad a pinch ends once (pdf-viewer): drawn sharp at once.
const RENDER_SCALE_DEBOUNCE_MS = IS_IPAD ? 0 : 260;

/**
 * A pinch under way (iPad): how far the pages are stretched. The pages in
 * view are drawn again that much sharper as it goes (the viewer sets it a
 * few times a pinch), so they don't stay blurred until it ends.
 */
export const usePinchSharpen = create<{ boost: number }>(() => ({
  boost: 1,
}));
/** The most pixels a page is drawn with on the iPad: past it the system
 * runs out of room for pages (they go blank or blurry and are drawn again),
 * so a page zoomed far in is drawn a little less sharp instead. */
/** A whole page's picture at most this big on the iPad (quick to draw);
 *  zoomed past it, the part in view is drawn sharp over it (detail). */
const IPAD_MAX_PAGE_PIXELS = 6_000_000;
/** The part in view, drawn sharp, at most this big. */
const IPAD_MAX_DETAIL_PIXELS = 12_000_000;

interface MupdfPageProps {
  /** Shown this much larger than `scale` (pages zoomed in the iPad's Pages
   *  layout): the part in view drawn that much sharper. */
  zoom?: number;
  docId: number;
  pageIndex: number;
  scale: number;
  pageWidth: number;
  pageHeight: number;
  isVisible: boolean;
  annotations?: PdfAnnotationRect[];
  /** The project's highlights and notes on this page. */
  notes?: PdfMark[];
  /** Filter that keeps the notes' true colors under a dark PDF theme. */
  overlayFilter?: string;
  /** Where a search found its text on this page (page points, top left),
   *  the one shown marked apart. */
  searchMarks?: { rect: [number, number, number, number]; current: boolean }[];
  /** Drawn in two colors (the App theme page colors): "#paper,#ink". */
  recolor?: string;
  /** A dark page: marks drawn in their own colors (globals.css). */
  dark?: boolean;
}

/** Check if a canvas appears blank (GPU context was silently invalidated).
 *  Uses a single getImageData call covering a small center region. */
function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  if (canvas.width === 0 || canvas.height === 0) return false;
  const ctx = canvas.getContext("2d");
  if (!ctx) return true; // context fully lost
  // Sample a 2x2 region from the center in one GPU readback
  const cx = Math.max(0, Math.floor(canvas.width / 2) - 1);
  const cy = Math.max(0, Math.floor(canvas.height / 2) - 1);
  const data = ctx.getImageData(cx, cy, 2, 2).data;
  // If all sampled pixels have zero alpha, canvas is blank
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) return false;
  }
  return true;
}

/**
 * Page pictures painted a few at a time: as many in a frame as fit in a
 * few milliseconds (always at least one), the rest in the frames after.
 */
const paints: Array<() => void> = [];
let painting = 0;
const PAINT_BUDGET_MS = 6;
function paintSoon(paint: () => void) {
  paints.push(paint);
  if (!painting) painting = requestAnimationFrame(paintSome);
}
function paintSome() {
  painting = 0;
  const from = performance.now();
  do {
    paints.shift()?.();
  } while (paints.length && performance.now() - from < PAINT_BUDGET_MS);
  if (paints.length) painting = requestAnimationFrame(paintSome);
}

export const MupdfPage = memo(function MupdfPage({
  docId,
  pageIndex,
  scale,
  pageWidth,
  pageHeight,
  isVisible,
  annotations,
  notes,
  overlayFilter,
  searchMarks,
  recolor,
  dark,
  zoom,
}: MupdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [textData, setTextData] = useState<StructuredTextData | null>(null);
  const [links, setLinks] = useState<LinkData[]>([]);
  const [renderScale, setRenderScale] = useState(scale);
  // Sharper while a pinch stretches it (only the pages in view).
  const pinchBoost = usePinchSharpen((st) => (isVisible ? st.boost : 1));
  const boost = zoom ?? pinchBoost;
  const renderGenRef = useRef(0);
  // The sharp drawing of the part in view (iPad), over the page's picture.
  const detailRef = useRef<HTMLCanvasElement>(null);
  const detailGenRef = useRef(0);
  /** Device pixels a CSS pixel the page's picture has (its sharpness). */
  const baseDensityRef = useRef(0);

  const cssW = pageWidth * scale;
  const cssH = pageHeight * scale;

  useEffect(() => {
    setRenderScale(scale);
  }, [docId, pageIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isVisible || docId <= 0) return;
    const timeout = window.setTimeout(
      () => setRenderScale(scale),
      RENDER_SCALE_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [docId, isVisible, scale]);

  /** Re-render the page onto the canvas via MuPDF worker. */
  const renderPage = useCallback(() => {
    if (!isVisible || docId <= 0) return;

    const gen = ++renderGenRef.current;
    const client = getMupdfClient();
    let dpr = window.devicePixelRatio || 1;
    if (IS_IPAD) {
      const pixels = pageWidth * pageHeight * (renderScale * dpr) ** 2;
      // Two papers open: each page a little less sharp, both within memory.
      const budget = IPAD_MAX_PAGE_PIXELS / (liveViewers.count > 1 ? 1.8 : 1);
      if (pixels > budget) {
        dpr *= Math.sqrt(budget / pixels);
      }
    }
    const dpi = renderScale * 72 * dpr;

    // Made into a picture in the worker: this thread only paints it.
    const began = performance.now();
    // Never drawn yet: a quick, rough picture first (a tenth of the pixels,
    // ahead of everything else waiting), sharpened when the full one comes.
    let sharp = false;
    if (baseDensityRef.current === 0) {
      client
        .drawPageArea(
          docId,
          pageIndex,
          dpi * 0.35,
          null,
          twoColors(recolor),
          true,
        )
        .then((bitmap) => {
          paintSoon(() => {
            const canvas = canvasRef.current;
            if (sharp || gen !== renderGenRef.current || !canvas) {
              bitmap.close();
              return;
            }
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
            bitmap.close();
          });
        })
        .catch(() => {});
    }
    client
      .drawPageArea(docId, pageIndex, dpi, null, twoColors(recolor))
      .then((bitmap) => {
        sharp = true;
        noteDuration(
          "page draw (MuPDF, waiting included)",
          performance.now() - began,
          (bitmap.width * bitmap.height) / 1e6,
        );
        // Painted in turn with the other pages: after a zoom every page in
        // view came back at once, and painting them all in one frame was
        // the stutter at the end of a pinch.
        paintSoon(() => {
          const canvas = canvasRef.current;
          if (gen !== renderGenRef.current || !canvas) {
            bitmap.close();
            return;
          }
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
          bitmap.close();
          baseDensityRef.current = dpr;
          renderDetailRef.current();
        });
      })
      .catch((err) => {
        if (gen !== renderGenRef.current) return;
        if (String(err).includes("document closed")) return;
        log.error(`Render error page ${pageIndex}`, { error: String(err) });
      });
  }, [
    docId,
    pageIndex,
    renderScale,
    isVisible,
    pageWidth,
    pageHeight,
    recolor,
  ]);

  /**
   * iPad: the part of the page in view (and a margin round it) drawn as
   * sharp as the screen, over the page's picture, when that isn't sharp
   * enough: zoomed in past what a whole page's picture can hold, or while a
   * pinch stretches it. Only that much is drawn, so it comes quickly at any
   * zoom (the whole page drawn again was slow, and came blurred first).
   */
  const renderDetail = useCallback(() => {
    const detail = detailRef.current;
    const canvas = canvasRef.current;
    if (!IS_IPAD || !detail || !canvas) return;
    const hide = () => {
      detailGenRef.current++;
      detail.style.display = "none";
    };
    if (!isVisible || docId <= 0) return hide();
    const dpr = window.devicePixelRatio || 1;
    const want = dpr * boost;
    if (baseDensityRef.current >= want * 0.92) return hide();
    // In view: the page's box on screen (stretched while pinching), and
    // the screen, a fifth more each way.
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return hide();
    const mx = window.innerWidth * 0.2;
    const my = window.innerHeight * 0.2;
    const left = Math.max(r.left, -mx);
    const top = Math.max(r.top, -my);
    const right = Math.min(r.right, window.innerWidth + mx);
    const bottom = Math.min(r.bottom, window.innerHeight + my);
    if (right <= left || bottom <= top) return hide();
    const area: [number, number, number, number] = [
      ((left - r.left) / r.width) * pageWidth,
      ((top - r.top) / r.height) * pageHeight,
      ((right - r.left) / r.width) * pageWidth,
      ((bottom - r.top) / r.height) * pageHeight,
    ];
    let dpi = scale * 72 * want;
    const pixels = (area[2] - area[0]) * (area[3] - area[1]) * (dpi / 72) ** 2;
    if (pixels > IPAD_MAX_DETAIL_PIXELS)
      dpi *= Math.sqrt(IPAD_MAX_DETAIL_PIXELS / pixels);
    const gen = ++detailGenRef.current;
    getMupdfClient()
      .drawPageArea(docId, pageIndex, dpi, area, twoColors(recolor))
      .then((bitmap) => {
        if (gen !== detailGenRef.current) {
          bitmap.close();
          return;
        }
        detail.width = bitmap.width;
        detail.height = bitmap.height;
        detail.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
        detail.style.left = `${(area[0] / pageWidth) * 100}%`;
        detail.style.top = `${(area[1] / pageHeight) * 100}%`;
        detail.style.width = `${((area[2] - area[0]) / pageWidth) * 100}%`;
        detail.style.height = `${((area[3] - area[1]) / pageHeight) * 100}%`;
        detail.style.display = "block";
      })
      .catch(() => {});
  }, [
    isVisible,
    docId,
    pageIndex,
    pageWidth,
    pageHeight,
    scale,
    boost,
    recolor,
  ]);
  const renderDetailRef = useRef(renderDetail);
  renderDetailRef.current = renderDetail;
  // Sharper as a pinch goes; drawn again where the page has been scrolled
  // to, once it stops.
  useEffect(() => {
    if (!IS_IPAD) return;
    renderDetail();
  }, [renderDetail]);
  useEffect(() => {
    if (!IS_IPAD || !isVisible) return;
    let timer = 0;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => renderDetailRef.current(), 140);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [isVisible]);

  // On the iPad, a page a moment out of view gives its picture back (drawn
  // again when it returns): kept, they filled the room the system allows
  // for pictures, and pages went blank.
  useEffect(() => {
    if (!IS_IPAD || isVisible) return;
    const timer = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas || canvas.width === 0) return;
      renderGenRef.current++;
      canvas.width = 0;
      canvas.height = 0;
      baseDensityRef.current = 0;
      const detail = detailRef.current;
      if (detail) {
        detailGenRef.current++;
        detail.width = 0;
        detail.height = 0;
        detail.style.display = "none";
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [isVisible]);

  // Render the canvas immediately on load, then at debounced high-quality zoom.
  useEffect(() => {
    if (!isVisible || docId <= 0) return;
    // iPad: a new size is drawn at once (no debounce); not first at the
    // size it's leaving (a picture thrown away, the worker kept busy).
    if (IS_IPAD && Math.abs(renderScale - scale) > 0.001) return;
    renderPage();
  }, [docId, pageIndex, renderScale, isVisible, renderPage]);

  // Text and link layers do not need to be refetched for every zoom change.
  useEffect(() => {
    if (!isVisible || docId <= 0) return;
    let cancelled = false;

    const client = getMupdfClient();

    client
      .getPageText(docId, pageIndex)
      .then((data) => {
        if (cancelled) return;
        setTextData(data);
      })
      .catch(() => {});

    client
      .getPageLinks(docId, pageIndex)
      .then((data) => {
        if (cancelled) return;
        setLinks(data);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [docId, pageIndex, isVisible]);

  // Re-render canvas when returning from background if content was lost
  useEffect(() => {
    const handleVisibilityRestored = () => {
      const canvas = canvasRef.current;
      if (!canvas || !isVisible || docId <= 0) return;
      if (isCanvasBlank(canvas)) {
        log.warn(
          `Canvas blank after visibility restore, re-rendering page ${pageIndex}`,
        );
        renderPage();
      }
    };

    window.addEventListener(APP_VISIBILITY_RESTORED, handleVisibilityRestored);
    return () =>
      window.removeEventListener(
        APP_VISIBILITY_RESTORED,
        handleVisibilityRestored,
      );
  }, [docId, pageIndex, scale, isVisible, renderPage]);

  // A page with next to no text (a scan): dragging over it selects
  // nothing, so say why, once per document.
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const textChars =
    textData?.blocks.reduce(
      (n, b) => n + b.lines.reduce((m, l) => m + l.text.trim().length, 0),
      0,
    ) ?? null;
  const noText = textChars !== null && textChars < 120;

  const textLayer = useMemo(
    () =>
      textData ? (
        <svg
          className="mupdf-text-layer"
          viewBox={`0 0 ${pageWidth} ${pageHeight}`}
          preserveAspectRatio="none"
          style={{ width: cssW, height: cssH }}
        >
          {textData.blocks.map(
            (block, bi) =>
              block.type === "text" &&
              block.lines.map((line, li) => (
                <text
                  key={`${bi}-${li}`}
                  data-block={`${pageIndex}:${bi}`}
                  // Each letter where it's printed, when mupdf says where;
                  // else the line stretched evenly over its printed width.
                  x={
                    line.chars
                      ? line.chars.map((c) => c[0]).join(" ")
                      : line.bbox.x
                  }
                  data-chars={line.chars
                    ?.map((c) => `${c[0]} ${c[1]}`)
                    .join(",")}
                  data-top={line.bbox.y}
                  data-height={line.bbox.h}
                  y={line.y}
                  fontSize={line.font.size}
                  fontFamily={line.font.family || line.font.name || "serif"}
                  textLength={
                    !line.chars && line.bbox.w > 0 ? line.bbox.w : undefined
                  }
                  lengthAdjust={line.chars ? undefined : "spacingAndGlyphs"}
                >
                  {line.text}
                </text>
              )),
          )}
        </svg>
      ) : null,
    [textData, pageIndex, pageWidth, pageHeight, cssW, cssH],
  );

  return (
    <div
      className="mupdf-page relative mb-4 shadow-lg"
      data-page-number={pageIndex + 1}
      data-dark={dark ? "" : undefined}
      style={{ width: cssW, height: cssH }}
      onPointerDown={(e) => {
        pressedAt.current = noText ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={(e) => {
        const from = pressedAt.current;
        pressedAt.current = null;
        if (!from || toldNoText.has(docId)) return;
        const moved = Math.hypot(e.clientX - from.x, e.clientY - from.y);
        if (moved < 8 || !window.getSelection()?.isCollapsed) return;
        toldNoText.add(docId);
        toast("This page has no text to select", {
          description:
            "It's a scanned image, so it can't be highlighted. OCR the PDF (Acrobat or ocrmypdf can) to add its text.",
        });
      }}
    >
      <canvas
        ref={canvasRef}
        // The page's picture: what a page turn draws (paged-stage.tsx).
        data-page-picture=""
        style={{ width: cssW, height: cssH, display: "block" }}
      />
      {IS_IPAD && (
        <canvas
          ref={detailRef}
          className="pointer-events-none absolute"
          style={{ display: "none" }}
        />
      )}

      {/* Text layer for selection: made once per text and size, not again
          each time the page's marks change (it holds every line). On the
          iPad only while the page is in view: kept on every page read, a
          zoom laid out thousands of lines on pages nowhere near. */}
      {(!IS_IPAD || isVisible) && textLayer}

      {/* Link layer */}
      {links.length > 0 && (
        <div className="mupdf-link-layer">
          {links.map((link, i) => (
            <a
              key={i}
              href={link.href}
              data-external={link.isExternal ? "true" : undefined}
              style={{
                left: `${(link.x / pageWidth) * 100}%`,
                top: `${(link.y / pageHeight) * 100}%`,
                width: `${(link.w / pageWidth) * 100}%`,
                height: `${(link.h / pageHeight) * 100}%`,
              }}
            >
              <span className="sr-only">Link</span>
            </a>
          ))}
        </div>
      )}

      {/* What a search found here. */}
      {searchMarks && searchMarks.length > 0 && (
        <div className="pdf-search-layer" aria-hidden="true">
          {searchMarks.map(({ rect: [x0, y0, x1, y1], current }, i) => (
            <div
              key={i}
              className={current ? "pdf-search-hit current" : "pdf-search-hit"}
              style={{
                left: `${(x0 / pageWidth) * 100}%`,
                top: `${(y0 / pageHeight) * 100}%`,
                width: `${((x1 - x0) / pageWidth) * 100}%`,
                height: `${((y1 - y0) / pageHeight) * 100}%`,
              }}
            />
          ))}
        </div>
      )}
      {/* Annotation layer — imported highlights/underlines (e.g. from Zotero).
          Rects arrive in raw PDF space (origin bottom-left, y up); flip to the
          top-left/y-down convention the other layers already use. Coordinates
          are normalized (min/max) rather than assumed pre-ordered, since a
          reversed pair would otherwise produce a negative — and so invisible
          — width/height. */}
      {annotations && annotations.length > 0 && (
        <div className="mupdf-annotation-layer">
          {(() => {
            log.info(
              `Annotation layer: page ${pageIndex}, pageSize ${pageWidth.toFixed(1)}x${pageHeight.toFixed(1)}, ${annotations.length} marks (${annotations.map((a) => a.type).join(",")})`,
            );
            return null;
          })()}
          {/* Highlights as a highlighter leaves them on paper: slanted ends
              from its chisel tip, edges not quite straight, ink a little past
              the letters (marker-path.ts). */}
          <svg
            className="mupdf-highlight-marks"
            viewBox={`0 0 ${pageWidth} ${pageHeight}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {annotations.map((ann, ai) =>
              ann.type === "highlight"
                ? mergeLineRects(ann.rects).map((rect, ri) => (
                    <path
                      key={`${ai}-${ri}`}
                      className="mupdf-annotation-highlight"
                      data-annotation={ann.key}
                      d={markerPath(rect, pageHeight, `${ann.key ?? ai}:${ri}`)}
                      fill={ann.color}
                    />
                  ))
                : null,
            )}
          </svg>
          {annotations.map((ann, ai) =>
            ann.type === "ink" || ann.type === "highlight"
              ? null
              : // One band per line, as Zotero draws them.
                mergeLineRects(ann.rects).map((rect, ri) => {
                  const x1 = Math.min(rect[0], rect[2]);
                  const x2 = Math.max(rect[0], rect[2]);
                  const y1 = Math.min(rect[1], rect[3]);
                  const y2 = Math.max(rect[1], rect[3]);
                  const left = (x1 / pageWidth) * 100;
                  const top = ((pageHeight - y2) / pageHeight) * 100;
                  const width = ((x2 - x1) / pageWidth) * 100;
                  const fullHeight = ((y2 - y1) / pageHeight) * 100;
                  const isUnderline = ann.type === "underline";
                  const style = {
                    left: `${left}%`,
                    top: isUnderline
                      ? `${top + fullHeight * 0.92}%`
                      : `${top}%`,
                    width: `${width}%`,
                    height: isUnderline
                      ? `${Math.max(fullHeight * 0.08, 0.3)}%`
                      : `${fullHeight}%`,
                    backgroundColor: ann.color,
                  };
                  // An area (a figure, a table): framed in its color.
                  if (ann.type === "image") {
                    return (
                      <div
                        key={`${ai}-${ri}`}
                        className="mupdf-annotation-area"
                        style={{
                          ...style,
                          backgroundColor: `${ann.color}1f`,
                          borderColor: ann.color,
                        }}
                      />
                    );
                  }
                  return (
                    <div
                      key={`${ai}-${ri}`}
                      className={
                        isUnderline
                          ? "mupdf-annotation-underline"
                          : "mupdf-annotation-highlight"
                      }
                      style={style}
                    />
                  );
                }),
          )}
        </div>
      )}
      {/* Drawings (ink): their strokes, in the page's own points, so
          they scale with it. */}
      {annotations?.some((a) => a.type === "ink") && (
        <svg
          className="mupdf-annotation-ink"
          // Ink keeps its own colors on every page color: the page's
          // filter isn't on it (globals.css).
          viewBox={`0 0 ${pageWidth} ${pageHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {annotations
            .filter((a) => a.type === "ink" && a.paths)
            .map((a, ai) => (
              <InkDrawing
                key={a.key ?? ai}
                annotation={a}
                pageHeight={pageHeight}
              />
            ))}
        </svg>
      )}
      {/* The project's own highlights and notes. Hover is detected by
          position in the viewer, so this layer never takes the pointer. */}
      {notes && notes.length > 0 && (
        <div
          className="pdf-notes-layer"
          style={overlayFilter ? { filter: "none" } : undefined}
        >
          {notes.map((mark) =>
            mark.rects.map((rect, i) => (
              <div
                key={`${mark.id}-${i}`}
                className={`pdf-note pdf-note-${mark.resolved ? "resolved" : mark.color}`}
                style={{
                  left: `${(rect.x / pageWidth) * 100}%`,
                  top: `${(rect.y / pageHeight) * 100}%`,
                  width: `${(rect.w / pageWidth) * 100}%`,
                  height: `${(rect.h / pageHeight) * 100}%`,
                }}
              />
            )),
          )}
          {notes
            .filter((mark) => mark.comments.length > 0 && mark.rects.length > 0)
            .map((mark) => {
              const last = mark.rects[mark.rects.length - 1];
              return (
                <svg
                  key={`${mark.id}-glyph`}
                  className={
                    mark.resolved
                      ? "pdf-note-glyph pdf-note-glyph-resolved"
                      : "pdf-note-glyph"
                  }
                  viewBox="0 0 24 24"
                  style={{
                    left: `${((last.x + last.w) / pageWidth) * 100}%`,
                    top: `${((last.y - 3) / pageHeight) * 100}%`,
                  }}
                  aria-hidden="true"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              );
            })}
        </div>
      )}
    </div>
  );
});

/** One drawing, as its pen draws it (ink-tools): each line's width
 * following the pressure it was drawn with, a fountain pen's thinning to a
 * point, a highlighter's see-through band. */
function InkDrawing({
  annotation: a,
  pageHeight,
}: {
  annotation: PdfAnnotationRect;
  pageHeight: number;
}) {
  const width = a.width ?? 2;
  const tool = a.tool ?? "pen";
  const paths = a.paths ?? [];
  const lines = paths.map((path, pi) => (
    <path
      key={pi}
      d={inkOutline(
        strokePoints(path, a.pressures?.[pi], pageHeight),
        tool,
        width,
      )}
      fill={a.color}
    />
  ));
  return tool === "highlighter" ? (
    <g opacity={0.38} style={{ mixBlendMode: "multiply" }}>
      {lines}
    </g>
  ) : (
    <g>{lines}</g>
  );
}

/**
 * An ink stroke as SVG path data, top-down: [x1, y1, x2, y2, …] in PDF
 * points (origin bottom left) through the midpoints between them, so it
 * reads as a pen line rather than a polygon.
 */
export function inkPathData(points: number[], pageHeight: number): string {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    pts.push([points[i], pageHeight - points[i + 1]]);
  }
  if (!pts.length) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  if (pts.length === 1) {
    const [x, y] = pts[0];
    return `M${f(x)} ${f(y)}L${f(x + 0.01)} ${f(y)}`;
  }
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  const [lx, ly] = pts[pts.length - 1];
  return `${d}L${f(lx)} ${f(ly)}`;
}

/** "#paper,#ink" as the worker takes two colors: RGB numbers each. */
function twoColors(
  recolor: string | undefined,
): { paper: number[]; ink: number[] } | undefined {
  if (!recolor) return undefined;
  const [paper, ink] = recolor
    .split(",")
    .map((hex) =>
      [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)),
    );
  if (!paper || !ink || [...paper, ...ink].some(Number.isNaN)) return undefined;
  return { paper, ink };
}
