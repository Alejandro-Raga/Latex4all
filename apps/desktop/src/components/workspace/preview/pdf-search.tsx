/**
 * Searching a PDF: the bar over the pages (what to find, how many there
 * are, the one shown, back and on), and the list of every place found with
 * the words around it. The finding itself is the PDF worker's
 * (searchDocument), the marks on the pages MupdfPage's.
 */
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ListIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PdfSearchHit } from "@/lib/mupdf/mupdf-client";
import { IS_IPAD } from "@/lib/platform";
import { cn } from "@/lib/utils";

export function PdfSearchBar({
  query,
  onQuery,
  hits,
  current,
  searching,
  onGo,
  onClose,
}: {
  query: string;
  onQuery: (q: string) => void;
  hits: PdfSearchHit[];
  current: number;
  searching: boolean;
  onGo: (index: number) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => input.current?.focus(), []);
  const step = (by: number) => {
    if (!hits.length) return;
    onGo((current + by + hits.length) % hits.length);
  };
  const button =
    "flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-40";
  const size = IS_IPAD ? "size-10" : "size-7";
  return (
    <div
      className={cn(
        "absolute right-3 z-30 w-[min(26rem,calc(100%-1.5rem))] rounded-xl border border-border bg-popover shadow-lg",
        // Below the iPad reader's floating bar.
        IS_IPAD ? "top-[4.25rem]" : "top-2",
      )}
    >
      <div className="flex items-center gap-1 p-1.5">
        <SearchIcon className="ml-1.5 size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="Find in this paper"
          aria-label="Find in this paper"
          className={cn(
            "min-w-0 flex-1 bg-transparent px-1 outline-none",
            IS_IPAD ? "h-10 text-base" : "h-7 text-sm",
          )}
        />
        <span className="shrink-0 px-1 text-muted-foreground text-xs tabular-nums">
          {searching
            ? "…"
            : query.trim()
              ? hits.length
                ? `${current + 1} of ${hits.length}`
                : "None"
              : ""}
        </span>
        <button
          type="button"
          className={cn(button, size)}
          onClick={() => step(-1)}
          disabled={!hits.length}
          aria-label="Previous"
          title="Previous (⇧↩)"
        >
          <ChevronUpIcon className="size-4" />
        </button>
        <button
          type="button"
          className={cn(button, size)}
          onClick={() => step(1)}
          disabled={!hits.length}
          aria-label="Next"
          title="Next (↩)"
        >
          <ChevronDownIcon className="size-4" />
        </button>
        <button
          type="button"
          className={cn(button, size, listOpen && "bg-muted text-foreground")}
          onClick={() => setListOpen(!listOpen)}
          disabled={!hits.length}
          aria-pressed={listOpen}
          aria-label="Every place it's found"
          title="Every place it's found"
        >
          <ListIcon className="size-4" />
        </button>
        <button
          type="button"
          className={cn(button, size)}
          onClick={onClose}
          aria-label="Close"
          title="Close (Esc)"
        >
          <XIcon className="size-4" />
        </button>
      </div>
      {listOpen && hits.length > 0 && (
        <ul className="max-h-[50vh] overflow-y-auto border-border border-t p-1">
          {hits.map((hit, i) => (
            <li key={`${hit.page}-${i}`}>
              <button
                type="button"
                onClick={() => onGo(i)}
                className={cn(
                  "flex w-full gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted",
                  IS_IPAD ? "min-h-11 text-[15px]" : "text-xs",
                  i === current && "bg-muted",
                )}
              >
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  p. {hit.page + 1}
                </span>
                <span className="line-clamp-2 min-w-0">{hit.snippet}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
