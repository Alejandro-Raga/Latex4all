/**
 * A paper found from its reference, and a free copy of it found online.
 * Crossref (the DOI registry) and OpenAlex (an open catalogue that knows
 * where papers are freely available: repositories, preprints, open-access
 * journals) are both open to anyone, no account needed.
 */
import { type DoiPaper, lookupDoi } from "./doi";

export interface FoundPaper extends DoiPaper {
  doi?: string;
  /** Zotero's item type for it. */
  kind?:
    | "journalArticle"
    | "book"
    | "bookSection"
    | "conferencePaper"
    | "report"
    | "thesis"
    | "document";
}

const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);

/**
 * Whether a title found online is the one in the reference: nearly all its
 * words are there. A search always answers something, so this is what
 * tells a match from a near miss.
 */
export function titleMatches(title: string, reference: string): boolean {
  const want = words(title);
  if (want.length === 0) return false;
  const have = new Set(words(reference));
  const found = want.filter((w) => have.has(w)).length;
  return found / want.length >= 0.8;
}

/** The reference's first author's surname, as it starts. */
export function firstAuthor(reference: string): string | undefined {
  return /^\s*(?:\[\d+\]\s*|\d+\.\s*)?((?:(?:van|von|de|der|del|da|di|du|la|le)\s+)*\p{Lu}[\p{L}'’-]+)/u.exec(
    reference,
  )?.[1];
}

/**
 * Whether a found paper is by the reference's author, when both are known:
 * a review of a book has the book's title, but not its author.
 */
function byAuthor(authors: { lastName: string }[], surname?: string) {
  if (!surname) return true;
  // No authors to go by: likely a review or a notice, not the paper.
  if (authors.length === 0) return false;
  const want = words(surname).join(" ");
  return authors.some((a) => {
    const name = words(a.lastName).join(" ");
    return (
      name === want || name.endsWith(` ${want}`) || want.endsWith(` ${name}`)
    );
  });
}

const CROSSREF_KIND: Record<string, FoundPaper["kind"]> = {
  "journal-article": "journalArticle",
  book: "book",
  monograph: "book",
  "edited-book": "book",
  "book-chapter": "bookSection",
  "proceedings-article": "conferencePaper",
  report: "report",
  dissertation: "thesis",
};

async function getJson<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface CrossrefWork {
  DOI?: string;
  title?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  "container-title"?: string[];
  issued?: { "date-parts"?: number[][] };
  type?: string;
}

/** The reference's paper in Crossref, if its title is really there. */
export async function searchCrossref(
  reference: string,
  year?: string,
  author = firstAuthor(reference),
): Promise<FoundPaper | null> {
  const query = encodeURIComponent(reference.slice(0, 400));
  const data = await getJson<{ message?: { items?: CrossrefWork[] } }>(
    `https://api.crossref.org/works?query.bibliographic=${query}&rows=5&select=DOI,title,author,container-title,issued,type`,
  );
  for (const work of data?.message?.items ?? []) {
    const title = work.title?.[0]?.trim();
    if (!title || !titleMatches(title, reference)) continue;
    const found = work.issued?.["date-parts"]?.[0]?.[0]?.toString();
    if (year && found && Math.abs(Number(found) - Number(year)) > 1) continue;
    const authors = (work.author ?? []).map((a) => ({
      firstName: a.given ?? "",
      lastName: a.family ?? a.name ?? "",
    }));
    if (!byAuthor(authors, author)) continue;
    return {
      title,
      doi: work.DOI,
      authors,
      journal: work["container-title"]?.[0],
      year: found,
      kind: CROSSREF_KIND[work.type ?? ""] ?? "journalArticle",
    };
  }
  return null;
}

interface OpenAlexWork {
  doi?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  type?: string | null;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null } | null;
  best_oa_location?: { pdf_url?: string | null } | null;
  locations?: { pdf_url?: string | null }[];
  open_access?: { oa_url?: string | null } | null;
}

const OPENALEX_KIND: Record<string, FoundPaper["kind"]> = {
  article: "journalArticle",
  book: "book",
  "book-chapter": "bookSection",
  report: "report",
  dissertation: "thesis",
};

function fromOpenAlex(work: OpenAlexWork): FoundPaper | null {
  const title = work.display_name?.trim();
  if (!title) return null;
  return {
    title,
    doi: work.doi?.replace(/^https?:\/\/doi\.org\//i, "") || undefined,
    authors: (work.authorships ?? []).map((a) => {
      const name = a.author?.display_name ?? "";
      const at = name.lastIndexOf(" ");
      return at < 0
        ? { firstName: "", lastName: name }
        : { firstName: name.slice(0, at), lastName: name.slice(at + 1) };
    }),
    journal: work.primary_location?.source?.display_name,
    year: work.publication_year?.toString(),
    kind: OPENALEX_KIND[work.type ?? ""] ?? "journalArticle",
  };
}

const OPENALEX_FIELDS =
  "doi,display_name,publication_year,type,authorships,primary_location,best_oa_location,locations,open_access";

async function openAlexWork(paper: {
  doi?: string;
  title: string;
  year?: string;
  author?: string;
}): Promise<OpenAlexWork | null> {
  if (paper.doi) {
    const work = await getJson<OpenAlexWork>(
      `https://api.openalex.org/works/doi:${encodeURIComponent(paper.doi)}?select=${OPENALEX_FIELDS}`,
    );
    if (work) return work;
  }
  const data = await getJson<{ results?: OpenAlexWork[] }>(
    `https://api.openalex.org/works?search=${encodeURIComponent(paper.title.slice(0, 300))}&per-page=5&select=${OPENALEX_FIELDS}`,
  );
  return (
    data?.results?.find((w) => {
      const title = w.display_name ?? "";
      if (
        !titleMatches(title, paper.title) ||
        !titleMatches(paper.title, title)
      )
        return false;
      const y = w.publication_year;
      if (paper.year && y && Math.abs(y - Number(paper.year)) > 1) return false;
      return byAuthor(fromOpenAlex(w)?.authors ?? [], paper.author);
    }) ?? null
  );
}

/**
 * The paper a reference stands for: by its DOI if it has one, else by
 * searching Crossref, then OpenAlex, for the reference as written.
 */
export async function identify(reference: {
  text: string;
  doi?: string;
  title?: string;
  year?: string;
  /** Its first author's surname; else read from the start of `text`. */
  author?: string;
}): Promise<FoundPaper | null> {
  if (reference.doi) {
    const found = await lookupDoi(reference.doi);
    if (found) return { ...found, doi: reference.doi };
  }
  const author = reference.author ?? firstAuthor(reference.text);
  const crossref = await searchCrossref(reference.text, reference.year, author);
  if (crossref) return crossref;
  if (!reference.title) return null;
  const work = await openAlexWork({
    title: reference.title,
    year: reference.year,
    author,
  });
  return work ? fromOpenAlex(work) : null;
}

/**
 * Where a free copy of the paper can be downloaded, best first: the PDFs
 * OpenAlex knows of (publisher open access, repositories, preprints).
 */
export async function openCopies(paper: {
  doi?: string;
  title: string;
  year?: string;
}): Promise<string[]> {
  const work = await openAlexWork(paper);
  const doi =
    paper.doi ?? work?.doi?.replace(/^https?:\/\/doi\.org\//i, "") ?? undefined;
  // Semantic Scholar often knows other copies (an author's page, a mirror).
  const scholar = doi
    ? await getJson<{ openAccessPdf?: { url?: string } | null }>(
        `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=openAccessPdf`,
      )
    : null;
  const urls = [
    work?.best_oa_location?.pdf_url,
    ...(work?.locations ?? []).map((l) => l.pdf_url),
    scholar?.openAccessPdf?.url,
    work?.open_access?.oa_url,
  ].filter((u): u is string => !!u && /^https?:\/\//.test(u));
  return [...new Set(urls)];
}

/** "Rossman, 1998": a byline from a found paper's authors and year. */
export function foundByline(paper: FoundPaper): string {
  const names = paper.authors.map((a) => a.lastName).filter(Boolean);
  const who =
    names.length === 0
      ? ""
      : names.length === 1
        ? names[0]
        : names.length === 2
          ? `${names[0]} & ${names[1]}`
          : `${names[0]} et al.`;
  return [who, paper.year].filter(Boolean).join(", ");
}
