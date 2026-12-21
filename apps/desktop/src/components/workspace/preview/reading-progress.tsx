/**
 * Where you are in what you're reading, shown with the reader's controls
 * (a tap on the page), as e-readers do: the chapter, a bar to move through
 * the whole of it, the page of how many, and the pages left in the chapter.
 */
import { useRef, useState } from "react";
import type { PdfOutlineEntry } from "@/lib/mupdf/mupdf-client";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";

/**
 * The chapter a page is in (the top level of the contents), as at the top
 * of the page: the last one begun before it, else the first begun on it;
 * and the page the next one starts on (1-based).
 */
function chapterOf(outline: PdfOutlineEntry[], page: number) {
  const depth = Math.min(...outline.map((e) => e.depth));
  const chapters = outline
    .filter((e) => e.depth === depth)
    // By page, keeping the contents' order on a page (in two columns,
    // a later section can sit higher up).
    .sort((a, b) => a.page - b.page);
  let current: PdfOutlineEntry | null = null;
  for (const e of chapters) {
    if (e.page + 1 < page) current = e;
  }
  current ??= chapters.find((e) => e.page + 1 === page) ?? null;
  const next = chapters.find((e) => e.page + 1 > page);
  return { title: current?.title ?? null, next: next ? next.page + 1 : null };
}

export function ReadingProgress({
  page,
  count,
  outline,
  onGo,
}: {
  page: number;
  count: number;
  outline: PdfOutlineEntry[];
  onGo: (page: number) => void;
}) {
  // Touched or dragged along the line: where it would go, until let go.
  const [scrub, setScrub] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  /** A finger on the line (state lags a quick tap). */
  const down = useRef(false);
  if (count < 1) return null;
  const at = scrub ?? page;
  const { title, next } = chapterOf(outline, at);
  const left = next !== null ? next - at : null;
  const share = count > 1 ? (at - 1) / (count - 1) : 1;
  /** The page at a point along the line. */
  const pageAt = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return at;
    const t = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return Math.round(1 + t * (count - 1));
  };
  const go = (n: number) => {
    setScrub(null);
    if (n !== page) onGo(n);
  };
  return (
    <div
      className={cn(
        "ipad-above-home pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center px-16 pt-10",
        IS_IPAD ? "pb-3" : "pb-2",
      )}
      // On a footing of its own: the page fades out above it, as into a
      // margin, so its words never sit on the page's.
      style={{
        background:
          "linear-gradient(to top, var(--background) 0%, var(--background) 58%, color-mix(in oklab, var(--background) 70%, transparent) 78%, transparent 100%)",
      }}
    >
      <div className="pointer-events-auto w-full max-w-xl">
        <div className="flex items-baseline gap-3 text-[11px] text-muted-foreground tabular-nums">
          <span className="min-w-0 flex-1 truncate">
            {scrub !== null ? `Page ${at} of ${count}` : (title ?? "")}
          </span>
          <span className="shrink-0">
            {scrub !== null
              ? (title ?? "")
              : left === null
                ? `${at} / ${count}`
                : left <= 1
                  ? `${at} / ${count} · last page of the chapter`
                  : `${at} / ${count} · ${left} pages left in the chapter`}
          </span>
        </div>
        {/* The line: touched anywhere it goes there; dragged, it follows. */}
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label="Page"
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={at}
          className={cn(
            "relative flex cursor-pointer touch-none items-center outline-none",
            IS_IPAD ? "h-7" : "h-5",
          )}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            down.current = true;
            setScrub(pageAt(e.clientX));
          }}
          onPointerMove={(e) => {
            if (down.current) setScrub(pageAt(e.clientX));
          }}
          onPointerUp={(e) => {
            if (!down.current) return;
            down.current = false;
            go(pageAt(e.clientX));
          }}
          onPointerCancel={() => {
            down.current = false;
            setScrub(null);
          }}
          onKeyDown={(e) => {
            const step =
              e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            go(Math.min(count, Math.max(1, page + step)));
          }}
        >
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-foreground/12">
            <div
              className="h-full rounded-full bg-foreground/40"
              style={{ width: `${share * 100}%` }}
            />
          </div>
          <div
            className={cn(
              "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/70 shadow-sm transition-[width,height] duration-150",
              scrub !== null ? "size-4" : "size-2.5",
            )}
            style={{ left: `${share * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
