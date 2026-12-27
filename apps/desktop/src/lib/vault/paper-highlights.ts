/**
 * A paper's highlights, many at a time: all filed in a note it's connected
 * with (a topic, usually), or taken out of one. Each passage is written as
 * one filed by hand would be (see add-passage.ts), and in Zotero each
 * highlight gets (or loses) the idea's or topic's tag, so a Zotero →
 * Obsidian sync agrees.
 */
import { noteReading } from "@/lib/plan/reading-sync";
import { addZoteroTag, removeZoteroTag, zoteroFetch } from "@/lib/zotero-api";
import { useVaultStore } from "@/stores/vault-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { addPaperToVault, fetchPaperData } from "./add-paper";
import { type Passage, passageMarkdown, withPassage } from "./add-passage";
import { areaFile, BEGIN, END, type PaperData } from "./paper-note";
import { withoutPassage } from "./passage-edits";
import { findNote, type VaultNote } from "./vault-index";

/** A highlight as a passage, with the colour it has in the PDF. */
export type Highlight = Passage & { color?: string };

/** The highlights a note can quote (words or an area), in reading order. */
export function passagesOf(paper: PaperData): Highlight[] {
  if (!paper.pdfKey) return [];
  const pdf = paper.pdfKey;
  return [...paper.annotations]
    .sort((a, b) => (a.sortIndex ?? "").localeCompare(b.sortIndex ?? ""))
    .filter((a) => (a.type === "image" ? true : !!a.text?.trim()))
    .filter((a) => a.type !== "ink" && a.type !== "note")
    .map((a) => ({
      itemKey: paper.key,
      attachmentKey: pdf,
      annotationKey: a.key,
      text: a.text ?? "",
      comment: a.comment,
      pageLabel: a.pageLabel,
      pageIndex: a.pageIndex,
      image: a.type === "image" ? areaFile(a.key) : undefined,
      color: a.color,
    }));
}

const marker = (key: string) => `annotation=${key}`;

/** The note with each passage filed under its paper; and those added. */
export function withPassages(
  text: string,
  paper: VaultNote,
  passages: Passage[],
): { text: string; added: Passage[] } {
  const added: Passage[] = [];
  let out = text;
  for (const p of passages) {
    if (out.includes(marker(p.annotationKey))) continue;
    out = withPassage(
      out,
      paper,
      p.annotationKey,
      passageMarkdown(paper.name, p),
    );
    added.push(p);
  }
  return { text: out, added };
}

/**
 * The note without a paper heading left with nothing under it, in the
 * part the app and the sync write (between the markers).
 */
export function withoutEmptyHeadings(text: string): string {
  const begin = text.indexOf(BEGIN);
  const end = text.indexOf(END, begin);
  if (begin < 0 || end < 0) return text;
  const lines = text.slice(begin, end).split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith("### ")) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j >= lines.length || /^#{2,3} /.test(lines[j])) {
        i = j - 1;
        continue;
      }
    }
    kept.push(lines[i]);
  }
  const block = kept.join("\n").replace(/\n{3,}/g, "\n\n");
  return text.slice(0, begin) + block + text.slice(end);
}

/** Highlights out of the note: their quotes, and headings left empty. */
export function withoutPassages(
  text: string,
  passages: { annotationKey: string; comment?: string }[],
): string {
  let out = text;
  for (const p of passages) {
    out = withoutPassage(out, p.annotationKey, p.comment);
  }
  return out === text ? text : withoutEmptyHeadings(out);
}

const isGroup = (n: VaultNote) => n.kind === "idea" || n.kind === "topic";

/** In Zotero, one at a time and in the background: tags on or off. */
function retag(keys: string[], tag: string, on: boolean) {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID || !keys.length) return;
  void (async () => {
    for (const key of keys) {
      await (on ? addZoteroTag : removeZoteroTag)(
        apiKey,
        userID,
        key,
        tag,
      ).catch(() => {});
    }
  })();
}

/** A paper's highlights, from Zotero, as passages. */
export async function paperPassages(itemKey: string): Promise<Highlight[]> {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) throw new Error("Connect Zotero first.");
  return passagesOf(await fetchPaperData(apiKey, userID, itemKey));
}

/**
 * Files a paper's highlights (all, or those given) in a note: each once,
 * under the paper's heading. Returns those it added.
 */
export async function fileHighlights(
  noteName: string,
  itemKey: string,
  only?: Passage[],
): Promise<Passage[]> {
  await useVaultStore.getState().ensureVault();
  const { source } = useVaultStore.getState();
  if (!source) throw new Error("Connect your vault first.");
  const passages = only ?? (await paperPassages(itemKey));
  if (!passages.length) return [];
  // The paper's note brought up to date, so each quote's link finds it.
  const { name: paperName } = await addPaperToVault(itemKey);
  const index = useVaultStore.getState().index;
  const paper = index ? findNote(index, paperName) : undefined;
  const target = index ? findNote(index, noteName) : undefined;
  if (!paper) throw new Error("The paper's note couldn't be found.");
  if (!target) throw new Error(`“${noteName}” isn't in the vault.`);
  if (target.path === paper.path) {
    throw new Error("The paper's own note has its highlights already.");
  }
  const current = await source.readNote(target.path);
  const { text, added } = withPassages(current.text, paper, passages);
  if (!added.length) return [];
  await source.writeNote(target.path, text, current.version);
  useVaultStore.getState().noteWritten(target.path, text);
  void noteReading(itemKey, "quoted");
  if (isGroup(target)) {
    retag(
      added.map((p) => p.annotationKey),
      `${target.kind}: ${target.name}`,
      true,
    );
  }
  return added;
}

/** A highlight's comment in Zotero, to take it out with its quote. */
async function commentOf(key: string): Promise<string | undefined> {
  const { apiKey, userID } = useZoteroStore.getState();
  if (!apiKey || !userID) return undefined;
  try {
    const item = (await (
      await zoteroFetch(apiKey, `/users/${userID}/items/${key}?format=json`)
    ).json()) as { data?: { annotationComment?: string } };
    return item.data?.annotationComment || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Takes highlights out of a note (their quotes and comments; the paper
 * stays connected). A comment not given is looked up in Zotero. Returns
 * how many went.
 */
export async function removeHighlights(
  noteName: string,
  passages: { annotationKey: string; comment?: string | null }[],
): Promise<number> {
  await useVaultStore.getState().ensureVault();
  const { source, index } = useVaultStore.getState();
  if (!source || !index) throw new Error("Connect your vault first.");
  const target = findNote(index, noteName);
  if (!target) throw new Error(`“${noteName}” isn't in the vault.`);
  const known = await Promise.all(
    passages.map(async (p) => ({
      annotationKey: p.annotationKey,
      comment:
        p.comment === undefined
          ? await commentOf(p.annotationKey)
          : (p.comment ?? undefined),
    })),
  );
  const current = await source.readNote(target.path);
  const there = known.filter((p) =>
    current.text.includes(marker(p.annotationKey)),
  );
  const text = withoutPassages(current.text, there);
  if (text === current.text) return 0;
  await source.writeNote(target.path, text, current.version);
  useVaultStore.getState().noteWritten(target.path, text);
  if (isGroup(target)) {
    retag(
      there.map((p) => p.annotationKey),
      `${target.kind}: ${target.name}`,
      false,
    );
  }
  return there.length;
}

/** The papers a topic or idea is connected with (in Zotero, so with highlights). */
export function papersOf(note: VaultNote, list: VaultNote[]): VaultNote[] {
  return list.filter(
    (n) =>
      n.kind === "paper" &&
      !!n.zoteroKey &&
      (note.outgoing.includes(n.name) || n.outgoing.includes(note.name)),
  );
}

/**
 * Every highlight of the papers connected with a note, filed in it: for
 * papers connected before their highlights came along. Paper by paper;
 * one that fails is counted and the rest go on.
 */
export async function collectHighlights(
  noteName: string,
  onPaper?: (done: number, of: number) => void,
): Promise<{ added: Passage[]; papers: number; failed: number }> {
  await useVaultStore.getState().ensureVault();
  const { index } = useVaultStore.getState();
  const note = index ? findNote(index, noteName) : undefined;
  if (!index || !note) throw new Error(`“${noteName}” isn't in the vault.`);
  const papers = papersOf(note, index.list);
  const added: Passage[] = [];
  let failed = 0;
  let withNew = 0;
  for (const [i, paper] of papers.entries()) {
    onPaper?.(i, papers.length);
    try {
      const more = await fileHighlights(note.name, paper.zoteroKey as string);
      if (more.length) withNew++;
      added.push(...more);
    } catch {
      failed++;
    }
  }
  return { added, papers: withNew, failed };
}
