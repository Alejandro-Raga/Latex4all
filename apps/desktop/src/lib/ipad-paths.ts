/**
 * The iPad app's folder moves: iPadOS gives an app a new container (its
 * home folder, /var/mobile/Containers/Data/Application/<id>) when it's
 * reinstalled or updated, with everything in it. Paths the app saved with
 * the old one then lead nowhere, and linked projects were fetched again
 * as "Name (2)", "(3)"… So at start, before anything reads them, saved
 * paths are moved onto this launch's folder; then copies left over from
 * before go to the app's Trash.
 */
import { homeDir, join } from "@tauri-apps/api/path";
import { exists, readDir } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { createLogger } from "@/lib/debug/logger";

const log = createLogger("ipad");

/** An app container's home, whichever launch it was from. */
const CONTAINER =
  /(?:\/private)?\/var\/mobile\/Containers\/Data\/Application\/[0-9A-Fa-f-]{36}/g;

/** A saved text with every container home made `home`. */
export function rebase(text: string, home: string): string {
  return text.replace(CONTAINER, home);
}

/**
 * Saved paths onto this launch's folder. True if any changed: the page is
 * then loaded again, so no store keeps an old path in memory.
 */
export async function settleIPadPaths(): Promise<boolean> {
  const home = (await homeDir()).replace(/\/+$/, "");
  let changed = false;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k) keys.push(k);
  }
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value === null) continue;
    const newKey = rebase(key, home);
    const newValue = rebase(value, home);
    if (newKey === key && newValue === value) continue;
    if (newKey !== key) localStorage.removeItem(key);
    localStorage.setItem(newKey, newValue);
    changed = true;
  }
  if (changed) log.info("saved paths moved onto this launch's folder");
  return changed;
}

/**
 * Copies of a linked project other than the one in use (fetched again
 * after a move) go to the app's Trash, and off the project list.
 */
export async function trashLeftoverCopies(
  inUse: Record<string, string>,
  readId: (root: string) => Promise<string | null>,
): Promise<string[]> {
  const base = await join(await homeDir(), "Documents", "Latex4All");
  if (!(await exists(base))) return [];
  const using = new Set(Object.values(inUse));
  const trashed: string[] = [];
  for (const entry of await readDir(base)) {
    if (!entry.isDirectory) continue;
    const folder = await join(base, entry.name);
    if (using.has(folder)) continue;
    const id = await readId(folder).catch(() => null);
    const kept = id ? inUse[id] : undefined;
    // Only a second copy of a project that's here in its own folder.
    if (!kept || kept === folder || !(await exists(kept))) continue;
    try {
      await invoke("trash_file", { path: folder });
      trashed.push(folder);
    } catch (err) {
      log.warn("Couldn't put a leftover copy away", {
        folder,
        error: String(err),
      });
    }
  }
  if (trashed.length) {
    log.info(`${trashed.length} leftover copies put in the Trash`);
  }
  return trashed;
}
