/**
 * Where you are in what you're reading, shown with the reader's controls
 * (a tap on the page), as e-readers do: the chapter, a bar to move through
 * the whole of it, the page of how many, and the pages left in the chapter.
 */
import { useState } from "react";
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
  // Dragged along the bar: where it would go, shown until let go.
  const [scrub, setScrub] = useState<number | null>(null);
  const at = scrub ?? page;
  const { title, next } = chapterOf(outline, at);
  const left = next !== null ? next - at : null;
  const go = () => {
    if (scrub !== null) onGo(scrub);
    setScrub(null);
  };
  if (count < 1) return null;
  return (
    <div className="ipad-above-home pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-14">
      <div
        className={cn(
          "pointer-events-auto w-full max-w-lg rounded-2xl border border-border bg-background/95 px-4 shadow-lg",
          IS_IPAD ? "py-3" : "py-2",
        )}
      >
        {title && (
          <div className="mb-1 truncate text-center font-medium text-xs">
            {title}
          </div>
        )}
        <input
          type="range"
          min={1}
          max={count}
          step={1}
          value={at}
          aria-label="Page"
          className="block w-full accent-primary"
          onChange={(e) => setScrub(Number(e.target.value))}
          onPointerUp={go}
          onKeyUp={go}
          onBlur={() => setScrub(null)}
        />
        <div className="mt-1 flex justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
          <span>
            Page {at} of {count}
          </span>
          <span>
            {left === null
              ? `${Math.round((at / count) * 100)}%`
              : left <= 1
                ? "Last page of the chapter"
                : `${left} pages left in the chapter`}
          </span>
        </div>
      </div>
    </div>
  );
}
