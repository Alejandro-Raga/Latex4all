/**
 * The notebooks on this device: kept in the app's folder (notebooks/), a
 * file for each notebook (`<id>.json`: its title, paper, page order) and one
 * for each page (`<id>.<page>.json`), synced with linked devices as the
 * app's other files are (app-data-sync). Saved a moment after each change,
 * and at once when the app goes away (flush).
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readTextFile } from "@tauri-apps/plugin-fs";
import { create } from "zustand";
import { onFlush } from "@/lib/flush";
import { writeTextSafely } from "@/lib/safe-write";
import { trashFileFromDisk } from "@/lib/tauri/fs";
import {
  emptyPage,
  newId,
  type NotebookMeta,
  type Page,
  type PaperStyle,
  type PaperTone,
  pageText,
  paperNotebookId,
  parsePage,
} from "./model";

const FOLDER = "notebooks";
const SAVE_MS = 700;

async function dir(): Promise<string> {
  const d = await join(await appDataDir(), FOLDER);
  await mkdir(d, { recursive: true }).catch(() => {});
  return d;
}
const metaName = (id: string) => `${id}.json`;
const pageName = (id: string, page: string) => `${id}.${page}.json`;
export const pageKey = (id: string, page: string) => `${id}.${page}`;

interface History {
  undo: { page: string; was: Page; group?: string }[];
  redo: { page: string; was: Page }[];
}

interface NotebookState {
  ready: boolean;
  metas: Record<string, NotebookMeta>;
  /** Pages loaded, by pageKey. */
  pages: Record<string, Page>;
  history: Record<string, History>;
  load: () => Promise<void>;
  /** Its pages read (once). */
  open: (id: string) => Promise<void>;
  /** A paper's own notebook, made the first time it's asked for. */
  forPaper: (itemKey: string, title: string) => Promise<string>;
  createNotebook: (title: string) => Promise<string>;
  rename: (id: string, title: string) => void;
  setPaper: (id: string, paper: PaperStyle, tone: PaperTone) => void;
  remove: (id: string) => Promise<void>;
  addPage: (id: string, after?: number) => string;
  deletePage: (id: string, page: string) => void;
  /**
   * A page changed. Changes with the same `group` (one eraser stroke, one
   * drag) are undone together.
   */
  edit: (id: string, page: string, next: Page, group?: string) => void;
  undo: (id: string) => void;
  redo: (id: string) => void;
}

// What's waiting to be written: file names → text producers.
const dirty = new Map<string, () => string>();
let saveTimer: number | null = null;
/** Pages changed since the vault last had their pictures (export.ts). */
export const changedForVault = new Set<string>();
const vaultListeners = new Set<() => void>();
export const onVaultChange = (f: () => void) => {
  vaultListeners.add(f);
  return () => vaultListeners.delete(f);
};

async function saveNow() {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty.size) return;
  const d = await dir();
  const all = [...dirty];
  dirty.clear();
  await Promise.all(
    all.map(([name, text]) =>
      writeTextSafely(`${d}/${name}`, text()).catch((err) => {
        console.warn("notebook save", name, err);
      }),
    ),
  );
}

function saveSoon() {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), SAVE_MS);
}

onFlush(saveNow);

export const useNotebooks = create<NotebookState>((set, get) => {
  const metaChanged = (id: string) => {
    dirty.set(metaName(id), () => {
      const m = get().metas[id];
      return m ? `${JSON.stringify(m, null, 1)}\n` : "{}";
    });
    saveSoon();
  };
  const touch = (id: string, change: Partial<NotebookMeta> = {}) => {
    const m = get().metas[id];
    if (!m) return;
    set({
      metas: { ...get().metas, [id]: { ...m, ...change, updated: Date.now() } },
    });
    metaChanged(id);
  };
  const pageChanged = (id: string, page: string) => {
    const key = pageKey(id, page);
    dirty.set(pageName(id, page), () =>
      pageText(get().pages[key] ?? emptyPage()),
    );
    changedForVault.add(key);
    for (const f of vaultListeners) f();
    touch(id);
  };
  const putPage = (id: string, page: string, next: Page) => {
    set({ pages: { ...get().pages, [pageKey(id, page)]: next } });
    pageChanged(id, page);
  };
  const newNotebook = (id: string, title: string, itemKey?: string) => {
    const first = newId();
    const now = Date.now();
    const meta: NotebookMeta = {
      id,
      title,
      ...(itemKey ? { itemKey } : {}),
      paper: "lined",
      tone: "theme",
      pages: [first],
      created: now,
      updated: now,
    };
    set({
      metas: { ...get().metas, [id]: meta },
      pages: { ...get().pages, [pageKey(id, first)]: emptyPage() },
    });
    metaChanged(id);
    dirty.set(pageName(id, first), () => pageText(emptyPage()));
    saveSoon();
    return id;
  };

  return {
    ready: false,
    metas: {},
    pages: {},
    history: {},

    load: async () => {
      if (get().ready) return;
      const d = await dir();
      const metas: Record<string, NotebookMeta> = {};
      for (const entry of await readDir(d).catch(() => [])) {
        const m = /^([a-z0-9-]+)\.json$/.exec(entry.name);
        if (!entry.isFile || !m) continue;
        try {
          const meta = JSON.parse(await readTextFile(`${d}/${entry.name}`));
          if (meta?.id === m[1] && Array.isArray(meta.pages))
            metas[m[1]] = meta;
        } catch {
          // Half written, or not one of these: left as it is.
        }
      }
      // Made here before the folder was read (a paper's, opened at once).
      set({ metas: { ...metas, ...get().metas }, ready: true });
    },

    open: async (id) => {
      const meta = get().metas[id];
      if (!meta) return;
      const d = await dir();
      const pages = { ...get().pages };
      let read = false;
      for (const page of meta.pages) {
        const key = pageKey(id, page);
        if (pages[key]) continue;
        const file = `${d}/${pageName(id, page)}`;
        try {
          pages[key] = (await exists(file))
            ? parsePage(await readTextFile(file))
            : emptyPage();
        } catch {
          pages[key] = emptyPage();
        }
        read = true;
      }
      if (read) set({ pages: { ...get().pages, ...pages } });
    },

    forPaper: async (itemKey, title) => {
      await get().load();
      const id = paperNotebookId(itemKey);
      if (get().metas[id]) return id;
      return newNotebook(id, title, itemKey);
    },

    createNotebook: async (title) => {
      await get().load();
      return newNotebook(`nb-${newId()}`, title);
    },

    rename: (id, title) => touch(id, { title }),

    setPaper: (id, paper, tone) => touch(id, { paper, tone }),

    remove: async (id) => {
      const meta = get().metas[id];
      if (!meta) return;
      const metas = { ...get().metas };
      delete metas[id];
      const pages = { ...get().pages };
      for (const p of meta.pages) delete pages[pageKey(id, p)];
      set({ metas, pages });
      const d = await dir();
      for (const name of [
        metaName(id),
        ...meta.pages.map((p) => pageName(id, p)),
      ]) {
        dirty.delete(name);
        await trashFileFromDisk(`${d}/${name}`).catch(() => {});
      }
    },

    addPage: (id, after) => {
      const meta = get().metas[id];
      if (!meta) return "";
      const page = newId();
      const order = [...meta.pages];
      order.splice(after === undefined ? order.length : after + 1, 0, page);
      set({ pages: { ...get().pages, [pageKey(id, page)]: emptyPage() } });
      touch(id, { pages: order });
      dirty.set(pageName(id, page), () => pageText(emptyPage()));
      saveSoon();
      return page;
    },

    deletePage: (id, page) => {
      const meta = get().metas[id];
      if (!meta || meta.pages.length <= 1) return;
      touch(id, { pages: meta.pages.filter((p) => p !== page) });
      changedForVault.add(pageKey(id, page));
      for (const f of vaultListeners) f();
      void dir().then((d) =>
        trashFileFromDisk(`${d}/${pageName(id, page)}`).catch(() => {}),
      );
    },

    edit: (id, page, next, group) => {
      const was = get().pages[pageKey(id, page)] ?? emptyPage();
      const h = get().history[id] ?? { undo: [], redo: [] };
      const last = h.undo[h.undo.length - 1];
      const same = group && last?.group === group && last.page === page;
      set({
        history: {
          ...get().history,
          [id]: {
            undo: same ? h.undo : [...h.undo.slice(-99), { page, was, group }],
            redo: [],
          },
        },
      });
      putPage(id, page, next);
    },

    undo: (id) => {
      const h = get().history[id];
      const step = h?.undo[h.undo.length - 1];
      if (!h || !step) return;
      const now = get().pages[pageKey(id, step.page)] ?? emptyPage();
      set({
        history: {
          ...get().history,
          [id]: {
            undo: h.undo.slice(0, -1),
            redo: [...h.redo, { page: step.page, was: now }],
          },
        },
      });
      putPage(id, step.page, step.was);
    },

    redo: (id) => {
      const h = get().history[id];
      const step = h?.redo[h.redo.length - 1];
      if (!h || !step) return;
      const now = get().pages[pageKey(id, step.page)] ?? emptyPage();
      set({
        history: {
          ...get().history,
          [id]: {
            undo: [...h.undo, { page: step.page, was: now }],
            redo: h.redo.slice(0, -1),
          },
        },
      });
      putPage(id, step.page, step.was);
    },
  };
});

/**
 * A notebook file written here by sync (changed on another device): read
 * again, unless it has changes here still to save (those win; the next
 * sync merges them).
 */
export async function notebookFileSynced(name: string) {
  const s = useNotebooks.getState();
  if (dirty.has(name)) return;
  const d = await dir();
  const text = await readTextFile(`${d}/${name}`).catch(() => null);
  if (text === null) return;
  const meta = /^([a-z0-9-]+)\.json$/.exec(name);
  const page = /^([a-z0-9-]+)\.([a-z0-9]+)\.json$/.exec(name);
  try {
    if (meta) {
      const m = JSON.parse(text);
      if (m?.id === meta[1])
        useNotebooks.setState({ metas: { ...s.metas, [m.id]: m } });
    } else if (page) {
      const key = pageKey(page[1], page[2]);
      if (s.pages[key])
        useNotebooks.setState({
          pages: { ...s.pages, [key]: parsePage(text) },
        });
    }
  } catch {
    // Not whole yet: the next sync brings it.
  }
}
