/**
 * A notebook in the vault: each page with something on it saved as a
 * picture (Notebooks/Pages/nb-<notebook>-<page>.svg), and shown in a note,
 * in a block of its own: the paper's note for a paper's notebook (below
 * the Zotero part, which the sync rewrites), or a note of its own
 * (Notebooks/<title>.md) for any other. Done a while after the writing
 * stops, and when the app goes away.
 */
import { onFlush } from "@/lib/flush";
import { useVaultStore } from "@/stores/vault-store";
import { END, safeNoteName } from "@/lib/vault/paper-note";
import { findNote } from "@/lib/vault/vault-index";
import type { NotebookMeta } from "./model";
import { hasInk, pageSvg } from "./render";
import { changedForVault, onVaultChange, pageKey, useNotebooks } from "./store";

const EXPORT_MS = 25_000;
const PAGES = "Notebooks/Pages";

export const pageFile = (id: string, page: string) => `nb-${id}-${page}.svg`;

const begin = (id: string) => `%% begin notebook ${id} %%`;
const END_BLOCK = "%% end notebook %%";

/**
 * The note with the notebook's block (its pages' pictures) put in, or
 * brought up to date: where it was, else just below the Zotero part, else
 * at the end. No pictures: the block goes.
 */
export function withNotebookBlock(
  text: string,
  id: string,
  title: string,
  files: string[],
): string {
  const start = text.indexOf(begin(id));
  const block = files.length
    ? `${begin(id)}\n## ${title}\n\n${files.map((f) => `![[${f}]]`).join("\n")}\n${END_BLOCK}`
    : "";
  if (start >= 0) {
    const stop = text.indexOf(END_BLOCK, start);
    const end = stop < 0 ? text.length : stop + END_BLOCK.length;
    const before = text.slice(0, start);
    let after = text.slice(end);
    if (!block) {
      after = after.replace(/^\n+/, "\n");
      return `${before.replace(/\n+$/, "\n")}${after}`;
    }
    return `${before}${block}${after}`;
  }
  if (!block) return text;
  const z = text.indexOf(END);
  if (z >= 0) {
    const at = z + END.length;
    return `${text.slice(0, at)}\n\n${block}${text.slice(at)}`;
  }
  return `${text.replace(/\s*$/, "")}\n\n${block}\n`;
}

let timer: number | null = null;
let running: Promise<void> | null = null;

function exportSoon() {
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void exportNow(), EXPORT_MS);
}

/** Pages changed since the vault last had them, written there now. */
export function exportNow(): Promise<void> {
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  if (running) return running.then(() => exportNow());
  if (!changedForVault.size) return Promise.resolve();
  running = writeChanged()
    .catch((err) => console.warn("notebook vault export", err))
    .finally(() => {
      running = null;
    });
  return running;
}

async function writeChanged() {
  const vault = useVaultStore.getState();
  if (!vault.source) await vault.ensureVault().catch(() => {});
  const { source } = useVaultStore.getState();
  // No vault: kept for when there is one.
  if (!source) return;
  const keys = [...changedForVault];
  changedForVault.clear();
  const { metas, pages } = useNotebooks.getState();
  const notebooks = new Set<string>();
  try {
    for (const key of keys) {
      const dot = key.indexOf(".");
      const id = key.slice(0, dot);
      const page = key.slice(dot + 1);
      const meta = metas[id];
      if (!meta) continue;
      notebooks.add(id);
      const content = pages[key];
      if (!meta.pages.includes(page) || !hasInk(content) || !content) continue;
      const name = pageFile(id, page);
      const path = `${PAGES}/${name}`;
      await source.writeAttachment(
        path,
        new TextEncoder().encode(pageSvg(content, meta.paper, meta.tone)),
      );
      useVaultStore.setState((s) => ({
        attachments: new Map(s.attachments).set(name.toLowerCase(), path),
      }));
    }
    for (const id of notebooks) await writeNote(metas[id]);
  } catch (err) {
    // Tried again with the next change, or when the app goes away.
    for (const k of keys) changedForVault.add(k);
    throw err;
  }
}

async function writeNote(meta: NotebookMeta) {
  const { source, index } = useVaultStore.getState();
  if (!source) return;
  const { pages } = useNotebooks.getState();
  const files = meta.pages
    .filter((p) => hasInk(pages[pageKey(meta.id, p)]))
    .map((p) => pageFile(meta.id, p));
  let path: string | undefined;
  if (meta.itemKey) {
    path = index?.list.find((n) => n.zoteroKey === meta.itemKey)?.path;
    // The paper isn't in the vault: its pictures wait there for its note.
    if (!path) return;
  } else {
    const name = safeNoteName(meta.title) || "Notebook";
    path = (index && findNote(index, name)?.path) ?? `Notebooks/${name}.md`;
  }
  let current: { text: string; version: string | null } | null = null;
  try {
    current = await source.readNote(path);
  } catch {
    current = null;
  }
  if (!current) {
    if (!files.length) return;
    const text = withNotebookBlock(
      "---\ntags:\n- notebook\n---\n",
      meta.id,
      "Handwritten notes",
      files,
    );
    await source.createNote(path, text);
    useVaultStore.getState().noteWritten(path, text);
    return;
  }
  const next = withNotebookBlock(
    current.text,
    meta.id,
    meta.itemKey ? "Handwritten notes" : "Pages",
    files,
  );
  if (next === current.text) return;
  await source.writeNote(path, next, current.version);
  useVaultStore.getState().noteWritten(path, next);
}

let started = false;
/** Watches for changed pages (once). */
export function startNotebookExport() {
  if (started) return;
  started = true;
  onVaultChange(exportSoon);
  onFlush(exportNow);
}
