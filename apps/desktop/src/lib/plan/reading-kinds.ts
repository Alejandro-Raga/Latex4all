/**
 * What kind of thing each reading is, for the Reading page's filters:
 * from its Zotero item type, else from its link (a book file, a web page).
 */
import type { LibraryMirror } from "@/lib/zotero-library";
import type { ReadingItem } from "./reading";

export type ReadingKind =
  | "papers"
  | "books"
  | "theses"
  | "articles"
  | "web"
  | "other";

/** In the order the filters show. */
export const READING_KINDS: { id: ReadingKind; label: string }[] = [
  { id: "papers", label: "Papers" },
  { id: "books", label: "Books" },
  { id: "theses", label: "Theses" },
  { id: "articles", label: "Articles" },
  { id: "web", label: "Web" },
  { id: "other", label: "Other" },
];

/** Zotero's item types, grouped as a reader would. */
const BY_TYPE: Record<string, ReadingKind> = {
  journalArticle: "papers",
  conferencePaper: "papers",
  preprint: "papers",
  report: "papers",
  manuscript: "papers",
  book: "books",
  bookSection: "books",
  thesis: "theses",
  magazineArticle: "articles",
  newspaperArticle: "articles",
  encyclopediaArticle: "articles",
  dictionaryEntry: "articles",
  webpage: "web",
  blogPost: "web",
  forumPost: "web",
};

export function kindOf(
  item: ReadingItem,
  mirror: LibraryMirror | null,
): ReadingKind {
  if (item.itemKey) {
    const type = mirror?.items[item.itemKey]?.itemType;
    return (type && BY_TYPE[type]) || "other";
  }
  const url = item.url?.toLowerCase() ?? "";
  if (url.startsWith("file://"))
    return url.endsWith(".epub") ? "books" : "papers";
  if (item.doi) return "papers";
  if (url.startsWith("http")) return "web";
  return "other";
}
