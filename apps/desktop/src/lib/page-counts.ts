/**
 * How long a paper is: the pages its PDF has (counted when it was opened in
 * the reader, kept on this computer), else what Zotero says (its pages,
 * "1477–1492", or a book's number of pages).
 */
import { create } from "zustand";

const KEY = "latex4all-pdf-pages";

function load(): Record<string, number> {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

export const usePageCounts = create<{
  counts: Record<string, number>;
  remember: (itemKey: string, pages: number) => void;
}>((set, get) => ({
  counts: load(),
  remember: (itemKey, pages) => {
    if (!itemKey || !Number.isInteger(pages) || pages < 1) return;
    if (get().counts[itemKey] === pages) return;
    const counts = { ...get().counts, [itemKey]: pages };
    set({ counts });
    try {
      localStorage.setItem(KEY, JSON.stringify(counts));
    } catch {
      // Kept for this session.
    }
  },
}));

/** Pages from one page number to another: "1477–92" reads as 1477–1492. */
function span(from: string, to: string): number | null {
  const a = Number(from);
  let b = Number(to);
  if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
  if (b < a && to.length < from.length) {
    b = Number(from.slice(0, from.length - to.length) + to);
  }
  return b >= a ? b - a + 1 : null;
}

/**
 * The pages Zotero gives: a book's number of pages ("250"), or an article's
 * page range ("1477-1492", "1477–92", "10-12, 15-20"). A single page number
 * says where it starts, not how long it is: none then.
 */
export function zoteroPageCount(
  pages?: string,
  numPages?: string,
): number | null {
  const n = Number(numPages?.trim());
  if (Number.isInteger(n) && n > 0 && n < 10000) return n;
  if (!pages) return null;
  let total = 0;
  for (const part of pages.split(/[,;]/)) {
    const m = /^\s*(\d+)\s*[-–—]+\s*(\d+)\s*$/.exec(part);
    if (!m) return null;
    const count = span(m[1], m[2]);
    if (count === null) return null;
    total += count;
  }
  return total > 0 && total < 10000 ? total : null;
}
