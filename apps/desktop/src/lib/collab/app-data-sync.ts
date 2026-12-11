/**
 * App data between linked devices: the app's own Planner lists (Inbox,
 * lists of one's own, reading — when there's no vault to keep them) and
 * highlights on PDFs that aren't in Zotero, handwritten notebooks. Each file is a text in the
 * library's document, under its path in the app's folder.
 *
 * A file changed here goes in as the words that changed, so edits made on
 * two devices at once both stay; the merged text comes back to disk. A JSON
 * file that doesn't parse once merged takes this device's version instead.
 * A file deleted on one device is deleted on the others, unless it changed
 * there since.
 */

import * as Y from "yjs";
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readTextFile } from "@tauri-apps/plugin-fs";
import { applyTextChange, textHash } from "./project-doc";
import { writeTextSafely } from "@/lib/safe-write";
import { trashFileFromDisk } from "@/lib/tauri/fs";
import { INBOX, listKey, READING, usePlanStore } from "@/lib/plan/plan-store";
import { combineLists, dedupeListText } from "@/lib/plan/plan-merge";
import { notebookFileSynced } from "@/lib/notebook/store";

/**
 * What's synced, each in a map of its own in the library's document: the
 * folders (inside the app's data folder) a map holds, and how big a file
 * may be. Notebooks have a map of their own, which versions before them
 * never read: those took files in a folder they didn't know for files
 * deleted (they couldn't write them), and deleted them everywhere.
 */
const CHANNELS = [
  {
    map: "appFiles",
    folders: ["planner", "pdf-notes"],
    maxBytes: 2 * 1024 * 1024,
    knownPrefix: "",
  },
  {
    map: "notebookFiles",
    folders: ["notebooks"],
    maxBytes: 12 * 1024 * 1024,
    knownPrefix: "notebookFiles:",
  },
] as const;
type Channel = (typeof CHANNELS)[number];
const FOLDERS: string[] = CHANNELS.flatMap((c) => [...c.folders]);

export function appFiles(doc: Y.Doc, map = "appFiles") {
  return doc.getMap<Y.Text>(map);
}

/** What each file was the last time it was in step: path → hash. */
export type AppKnown = Record<string, string>;

/**
 * The channel's files here, and every file there is (a file too big to
 * sync, or that couldn't be read just now, is still there: never taken
 * for deleted).
 */
async function localFiles(
  channel: Channel,
): Promise<{ files: Map<string, string>; there: Set<string> }> {
  const base = await appDataDir();
  const files = new Map<string, string>();
  const there = new Set<string>();
  for (const folder of channel.folders) {
    const dir = await join(base, folder);
    if (!(await exists(dir).catch(() => false))) continue;
    for (const entry of await readDir(dir).catch(() => [])) {
      if (!entry.isFile || !/\.(md|json)$/.test(entry.name)) continue;
      const path = `${folder}/${entry.name}`;
      there.add(path);
      const text = await readTextFile(await join(dir, entry.name)).catch(
        () => null,
      );
      if (text !== null && text.length <= channel.maxBytes) {
        files.set(path, text);
      }
    }
  }
  return { files, there };
}

async function writeLocal(path: string, text: string) {
  const [folder, name] = path.split("/");
  if (!FOLDERS.includes(folder) || !name || name.includes("..")) return;
  const dir = await join(await appDataDir(), folder);
  await mkdir(dir, { recursive: true }).catch(() => {});
  await writeTextSafely(await join(dir, name), text);
}

async function removeLocal(path: string) {
  const [folder, name] = path.split("/");
  if (!FOLDERS.includes(folder) || !name || name.includes("..")) return;
  // Deleted on another device: to the Trash here, so it can be got back.
  await trashFileFromDisk(await join(await appDataDir(), folder, name)).catch(
    () => {},
  );
}

function parses(path: string, text: string) {
  if (!path.endsWith(".json")) return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Two versions of a file that grew apart before the devices were linked:
 * a list keeps theirs, plus this device's tasks it has nowhere, each in its
 * section; highlights keep every note of both.
 */
export function combine(path: string, theirs: string, mine: string): string {
  if (path.endsWith(".json")) {
    try {
      const a = JSON.parse(theirs);
      const b = JSON.parse(mine);
      const seen = new Set<string>();
      const notes = [...(a.notes ?? []), ...(b.notes ?? [])].filter((n) => {
        const key = n?.id ?? JSON.stringify(n);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return JSON.stringify({ ...b, ...a, notes });
    } catch {
      return parses(path, mine) ? mine : theirs;
    }
  }
  return combineLists(theirs, mine);
}

/** A Planner list (not highlights). */
const isList = (path: string) => /^planner\/.+\.md$/.test(path);

/**
 * A list in the document with its repeated tasks made one: both devices
 * changing one task's line at once leaves both versions in the merge.
 */
function tidy(path: string, shared: Y.Text): string {
  const text = shared.toString();
  if (!isList(path)) return text;
  const clean = dedupeListText(text);
  if (clean !== text) applyTextChange(shared, clean);
  return clean;
}

/** The Planner list a file in `planner/` is, to read it again. */
function planKeyOf(path: string) {
  const m = /^planner\/(.+)\.md$/.exec(path);
  if (!m) return null;
  if (m[1] === "Inbox") return INBOX;
  if (m[1] === "Reading") return READING;
  return listKey(m[1]);
}

/**
 * One pass: this device's changes into the document, others' onto disk.
 * Returns what's known afterwards, to keep with the library's document.
 */
export async function syncAppData(
  doc: Y.Doc,
  known: AppKnown,
): Promise<AppKnown> {
  let next = known;
  for (const channel of CHANNELS) {
    next = await syncChannel(doc, channel, next);
  }
  return next;
}

async function syncChannel(
  doc: Y.Doc,
  channel: Channel,
  knownAll: AppKnown,
): Promise<AppKnown> {
  const files = appFiles(doc, channel.map);
  const { files: local, there } = await localFiles(channel);
  const mine = (path: string) =>
    (channel.folders as readonly string[]).includes(path.split("/")[0]);
  // This channel's part of what's known (by path).
  const pre = channel.knownPrefix;
  const known: AppKnown = {};
  for (const [k, v] of Object.entries(knownAll)) {
    if (!k.startsWith(pre) || (pre === "" && k.includes(":"))) continue;
    const path = k.slice(pre.length);
    if (mine(path)) known[path] = v;
  }
  // Nothing here while files are known: the folder isn't readable now, not
  // emptied; nothing is passed on (or deleted) this time.
  if (local.size === 0 && Object.keys(known).length > 0) return knownAll;
  const next: AppKnown = { ...known };
  const written: string[] = [];

  for (const [path, read] of local) {
    const shared = files.get(path);
    let text = read;
    if (shared && isList(path)) {
      // Repeats already in the file (from earlier merges) made one, and
      // passed on as a change made here.
      text = dedupeListText(read);
      if (text !== read) {
        await writeLocal(path, text);
        written.push(path);
      }
    }
    const hash = textHash(text);
    if (!shared) {
      // Deleted on another device, and unchanged here since: deleted here.
      if (known[path] === hash) {
        await removeLocal(path);
        delete next[path];
        written.push(path);
        continue;
      }
      const t = new Y.Text();
      t.insert(0, text);
      files.set(path, t);
      next[path] = hash;
      continue;
    }
    if (known[path] === undefined && shared.toString() !== text) {
      // Both devices had it before they met (each its own Inbox): put
      // together, a task in both kept once.
      const merged = combine(path, shared.toString(), text);
      applyTextChange(shared, merged);
      await writeLocal(path, merged);
      written.push(path);
      next[path] = textHash(merged);
      continue;
    }
    if (hash !== known[path]) {
      // Changed here: the changed words in, so others' edits stay.
      const before = shared.toString();
      applyTextChange(shared, text);
      let merged = tidy(path, shared);
      if (!parses(path, merged)) {
        doc.transact(() => {
          shared.delete(0, shared.length);
          shared.insert(0, text);
        });
        merged = text;
      }
      if (merged !== text) {
        await writeLocal(path, merged);
        written.push(path);
      }
      if (merged !== before || merged !== text) next[path] = textHash(merged);
      else next[path] = hash;
    } else {
      const theirs = tidy(path, shared);
      if (textHash(theirs) !== hash && parses(path, theirs)) {
        await writeLocal(path, theirs);
        written.push(path);
      }
      next[path] = textHash(theirs);
    }
  }

  for (const [path, shared] of files) {
    // Another folder's (not this channel's, or one this version doesn't
    // know): left alone, never taken for deleted here.
    if (!mine(path) || local.has(path) || there.has(path)) continue;
    if (known[path] !== undefined) {
      // Deleted here: deleted for the others too.
      files.delete(path);
      delete next[path];
      continue;
    }
    const text = tidy(path, shared);
    if (!parses(path, text)) continue;
    await writeLocal(path, text);
    next[path] = textHash(text);
    written.push(path);
  }

  for (const path of written) {
    const key = planKeyOf(path);
    if (key) void usePlanStore.getState().load(key);
    if (path.startsWith("notebooks/"))
      void notebookFileSynced(path.slice("notebooks/".length));
  }
  // Back with the other channels' part of what's known.
  const all: AppKnown = {};
  for (const [k, v] of Object.entries(knownAll)) {
    const path = k.startsWith(pre) ? k.slice(pre.length) : null;
    if (path !== null && (pre !== "" || !k.includes(":")) && mine(path))
      continue;
    all[k] = v;
  }
  for (const [path, v] of Object.entries(next)) all[pre + path] = v;
  return all;
}
