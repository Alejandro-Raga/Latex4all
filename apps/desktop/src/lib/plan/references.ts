/**
 * An in-text citation, "(Rossman, 1998)" or "[12]", found in the paper's own
 * reference list: the entry it stands for, to add to a reading list with its
 * title rather than just a name and a year.
 */

/** A citation's author and year ("1998a" keeps its letter), or its number. */
export interface Cite {
  surname?: string;
  year?: string;
  number?: number;
}

/** A line of the paper's text, and where it starts on the page. */
export interface TextLine {
  text: string;
  x: number;
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const PREFIX =
  "(?:(?:van|von|de|der|del|della|da|di|du|dos|das|la|le|ten|ter)\\s+)*";
const NAME = `${PREFIX}\\p{Lu}[\\p{L}'’-]+`;
const YEAR = /\b((?:1[89]|20)\d{2})([a-z])?\b/g;

/** Words a citation is made of besides names and years. */
const CITE_WORDS = new Set([
  "and",
  "et",
  "al",
  "y",
  "und",
  "see",
  "also",
  "cf",
  "p",
  "pp",
  "for",
  "a",
  "review",
  "in",
  "press",
  "forthcoming",
  // Inside an organization's name ("Executive Office of the President").
  "of",
  "the",
  "on",
  "to",
  "de",
  "del",
  "la",
]);

/**
 * The citations in a selection, if that's what it is: "(Rossman, 1998)",
 * "Rossman (1998)", "Cohen and Levinthal 1990", "(e.g., Smith et al., 2001;
 * Jones, 2003a, 2005)", "[12]" or "[3, 5–7]". A whole reference entry, or
 * any other passage, isn't one: null.
 */
export function inTextCites(text: string): Cite[] | null {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat || flat.length > 160) return null;

  const numbered = /^\[\s*(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)\s*\]$/.exec(flat);
  if (numbered) {
    const out: Cite[] = [];
    for (const part of numbered[1].split(/\s*[,;]\s*/)) {
      const [a, b] = part.split(/\s*[–-]\s*/).map(Number);
      for (let n = a; n <= (b && b - a < 30 ? b : a); n++)
        out.push({ number: n });
    }
    return out.length ? out : null;
  }

  // Anything else long in it (a title, a sentence): not a citation.
  const words = flat
    .replace(/\b(?:e\.g|i\.e|cf|n\.d)\./gi, " ")
    .replace(/[()[\],;:.&]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const other = words.filter(
    (w) =>
      !/^\p{Lu}/u.test(w) &&
      !/^\d/.test(w) &&
      !CITE_WORDS.has(w.toLowerCase().replace(/\.$/, "")) &&
      !/^(?:van|von|de|der|del|della|da|di|du|dos|das|la|le|ten|ter)$/.test(w),
  );
  if (other.length > 1) return null;

  // Each year is the first name's since the year before ("Mowery, 2009,
  // Arora et al., 2018"), or the same one's ("Jones, 2003a, 2005").
  const out: Cite[] = [];
  const names = new RegExp(NAME, "gu");
  const all = flat
    .replace(/^\(|\)$/g, "")
    .replace(/\b(?:e\.g\.|see|cf\.|also)\b,?/gi, (m) => " ".repeat(m.length));
  let surname: string | undefined;
  let from = 0;
  for (const m of all.matchAll(YEAR)) {
    const at = m.index ?? 0;
    names.lastIndex = from;
    const name = names.exec(all);
    if (name && name.index < at) surname = name[0].replace(/['’]s$/, "");
    if (surname) out.push({ surname, year: `${m[1]}${m[2] ?? ""}` });
    from = at + m[0].length;
  }
  return out.length ? out : null;
}

const HEADING =
  /^\s*(?:\d+\.?\s*|[IVX]+\.\s*)?(?:references(?: cited)?|reference list|bibliography|works cited|literature cited|literature|sources|referencias(?: bibliográficas)?|bibliografía|bibliografia|literaturverzeichnis|références(?: bibliographiques)?)\s*:?\s*$/i;

/** A line an entry starts with: "[12] …", "12. Name…", or "Surname, X." */
function startsEntry(text: string): boolean {
  return (
    /^\[\d{1,3}\]/.test(text) ||
    /^\d{1,3}\.\s+\p{Lu}/u.test(text) ||
    new RegExp(
      `^${NAME}(?:\\s\\p{Lu}[\\p{L}'’-]+)?,\\s+(?:\\p{Lu}\\.|\\p{Lu}\\p{Ll}+[\\s,.])`,
      "u",
    ).test(text) ||
    new RegExp(`^${NAME}\\s+\\p{Lu}{1,3}[,\\s(]`, "u").test(text)
  );
}

/**
 * The entry starting at line `i`: its next lines while they go on with it
 * (indented under it, or not starting an entry of their own), joined.
 */
function entryAt(lines: TextLine[], i: number): string {
  let text = lines[i].text.trim();
  for (let j = i + 1; j < lines.length && j < i + 8; j++) {
    const line = lines[j].text.trim();
    if (!line || HEADING.test(line)) break;
    const indent = lines[j].x - lines[i].x;
    const hanging = indent > 4 && indent < 40;
    if (!hanging && startsEntry(line)) break;
    text = /[a-z]-$/.test(text)
      ? `${text.slice(0, -1)}${line}`
      : `${text} ${line}`;
  }
  return text;
}

/** Where the reference list starts: after its last heading, if it has one. */
function listStart(lines: TextLine[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (HEADING.test(lines[i].text)) return i + 1;
  }
  return 0;
}

/**
 * The reference entry a citation stands for, from the paper's lines in
 * reading order, or null if it can't be told. An author's entries are told
 * apart by year, and "1998a" from "1998b".
 */
export function findReference(cite: Cite, lines: TextLine[]): string | null {
  const start = listStart(lines);
  if (cite.number !== undefined) {
    const n = cite.number;
    const own = new RegExp(`^(?:\\[${n}\\]|${n}\\.\\s)`);
    for (let i = start; i < lines.length; i++) {
      if (own.test(lines[i].text.trim())) return entryAt(lines, i);
    }
    return null;
  }
  if (!cite.surname || !cite.year) return null;
  const surname = norm(cite.surname);
  const last = surname.split(/\s+/).pop() ?? surname;
  const year = cite.year.slice(0, 4);
  const letter = cite.year.slice(4);
  let best: { text: string; score: number } | null = null;
  for (let i = start; i < lines.length; i++) {
    const line = norm(lines[i].text.trim()).replace(
      /^(?:\[\d+\]|\d+\.)\s*/,
      "",
    );
    const named = [surname, last].some(
      (s) => line.startsWith(s) && !/\p{L}/u.test(line[s.length] ?? ""),
    );
    if (!named) continue;
    const text = entryAt(lines, i);
    const head = text.slice(0, 260);
    if (!head.includes(year)) continue;
    const score = letter
      ? new RegExp(`${year}${letter}\\b`).test(head)
        ? 2
        : /\d{4}[a-z]\b/.test(head)
          ? 0
          : 1
      : new RegExp(`${year}[a-z]\\b`).test(head)
        ? 1
        : 2;
    if (score > 0 && (!best || score > best.score)) best = { text, score };
    if (best?.score === 2) break;
  }
  return best?.text ?? null;
}

/** "Rossman, 1998": a citation as people write it. */
export const citeText = (cite: Cite) =>
  cite.number !== undefined
    ? `[${cite.number}]`
    : `${cite.surname}, ${cite.year}`;

/**
 * The citation printed around a letter of a line, if one is: "[12]",
 * "[3, 5–7]", "(Rossman, 1998)", "(Kuhn 1962; Popper 1959)" or
 * "Rossman (1998)". Checked as inTextCites reads them, so a parenthesis
 * that merely holds a year isn't one.
 */
export function citationAt(
  line: string,
  offset: number,
  /** On a citation's own link: names and a year needn't be in brackets
   *  ("(see Murray, Stern, & MacCormack, 2012, as one example…"). */
  linked = false,
): string | null {
  // A page or two after a year: "2018: 12", "2018, p. 4", "2018, pp. 4–6".
  const pages = String.raw`(?:\s*[,:]\s*(?:pp?\.\s*)?\d+(?:\s*[–-]\s*\d+)?)?`;
  const years = String.raw`\d{4}[a-z]?(?:\s*[,;]\s*\d{4}[a-z]?)*`;
  const patterns = [
    /\[\s*\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\s*\]/g,
    new RegExp(
      String.raw`\p{Lu}[\p{L}'’-]+(?:\s+(?:et al\.?|and|&)\s*(?:\p{Lu}[\p{L}'’-]+)?)?\s*\(${years}${pages}\)`,
      "gu",
    ),
    new RegExp(String.raw`\([^()]{2,240}?\b\d{4}[a-z]?${pages}\)`, "gu"),
    ...(linked
      ? [
          new RegExp(
            String.raw`\p{Lu}[\p{L}'’-]+(?:(?:,\s*|\s+)(?:&\s*|and\s+)?\p{Lu}[\p{L}'’-]+)*(?:\s+et al\.?)?,?\s+${years}`,
            "gu",
          ),
        ]
      : []),
  ];
  for (const re of patterns) {
    for (const m of line.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (offset >= start && offset <= end && inTextCites(m[0])) return m[0];
    }
  }
  return null;
}
