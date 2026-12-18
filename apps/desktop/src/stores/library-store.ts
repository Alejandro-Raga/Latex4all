import { invoke } from "@tauri-apps/api/core";
/**
 * Linked devices (Settings → Devices): one person's
 * computers with the same projects.
 *
 * The library is a shared document of its own, synced like a shared
 * project (relay and peer to peer) on a connection kept beside the open
 * project's. It lists every project by its share link. Each device shares
 * its projects (without opening them) and adds them to the list, and fetches
 * the ones it doesn't have into its projects folder; a fetched project's
 * files are written the first time it's opened, and from then on it syncs
 * like any shared project.
 */

import { IS_IPAD } from "@/lib/platform";
import { trashLeftoverCopies } from "@/lib/ipad-paths";
import { create } from "zustand";
import * as Y from "yjs";
import { appLocalDataDir } from "@tauri-apps/api/path";
import { SharedSession, type SyncEvent } from "@/lib/collab/shared-session";
import {
  compact,
  connect,
  createSharedProject,
  disconnect,
  listenForSyncEvents,
  loadDoc,
  savedAt,
  p2pPeers,
  parseLink,
  publish,
  readLink,
  removeLink,
  resolveCode,
  saveDoc,
  sendAwareness,
  writeLink,
} from "@/lib/tauri/collab";
import { join } from "@/lib/tauri/fs";
import {
  deviceId,
  deviceName,
  markSharedWithPeople,
  PathSet,
  setLinkedDevices,
  sharedWithPeople,
  unmarkSharedWithPeople,
} from "@/lib/collab/device";
import {
  defaultProjectFolder,
  fetchInBackground,
  moveShareOwner,
  shareInBackground,
  syncInBackground,
  useCollabStore,
} from "@/stores/collab-store";
import { exists, rename } from "@tauri-apps/plugin-fs";
import { folderFingerprint, folderState } from "@/lib/tauri/fs";
import type { StoredPreview } from "@/lib/project-preview-store";
import { useDocumentStore } from "@/stores/document-store";
import { useProjectStore } from "@/stores/project-store";
import { getSyncSettings } from "@/lib/tauri/sync-settings";
import { projectKey, usePlanStore } from "@/lib/plan/plan-store";
import { isPlaceholderName } from "@/lib/collab/project-doc";
import { readProjectMeta, writeProjectType } from "@/lib/project-meta";
import { createLogger } from "@/lib/debug/logger";
import { lastActivityAt, noteDuration } from "@/lib/debug/frame-watch";
import { type AppKnown, syncAppData } from "@/lib/collab/app-data-sync";
import {
  local,
  pathMap,
  portable,
  type StateKnown,
  syncAppState,
} from "@/lib/collab/app-state-sync";

const log = createLogger("library");
const CHANNEL = "library";

export type ProjectSyncState = "syncing" | "synced" | "offline" | "error";

function setState(root: string, state: ProjectSyncState) {
  // Unchanged: nothing (each change re-renders the Library, which the
  // iPad keeps open).
  if (useLibraryStore.getState().states[root] === state) return;
  useLibraryStore.setState((st) => ({
    states: { ...st.states, [root]: state },
  }));
}

/** The same as before, by value: kept, so the screen isn't re-rendered. */
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export interface LinkedDevice {
  id: string;
  name: string;
  /** Last seen, ms. */
  at: number;
}

interface LibraryState {
  /** The library's link, once this device is linked. */
  link: string | null;
  status: "off" | "syncing" | "synced" | "offline";
  devices: LinkedDevice[];
  /** Projects in the library, and how many are on this device. */
  projects: number;
  list: LibraryProject[];
  here: number;
  /** Working through the list (sharing, fetching). */
  busy: string | null;
  /** Bumped when which projects are in the library changes. */
  revision: number;
  /** Projects found in more than one folder; the first path is the one
   * that syncs. */
  copies: Array<{ name: string; paths: string[] }>;
  /** Copies no longer used (see `leftovers`), to show and remove. */
  leftovers: string[];
  /** How each library project's last background sync went, by folder. */
  states: Record<string, ProjectSyncState>;
  /** Projects synced so far in this round, and the one under way. */
  progress: { done: number; total: number; name: string } | null;
  error: string | null;

  /** Connects, if this device is linked (on start). */
  init: () => Promise<void>;
  /** Makes a library of this device's projects, to link others to. */
  create: () => Promise<void>;
  /** Links this device to another's library (its link or code). */
  linkTo: (text: string) => Promise<void>;
  /** This device leaves; its projects stay, and stay shared. */
  unlink: () => Promise<void>;
  /** Everything now: projects listed and fetched, each one synced, app data. */
  syncNow: () => Promise<void>;
  /** One project (by folder) synced now. */
  syncProject: (root: string) => Promise<void>;
  /** A project on, or off, the other devices. */
  setOnDevices: (id: string, on: boolean) => void;
  /** A new library (new key): for a lost device, which keeps the old one. */
  startOver: () => Promise<void>;
}

/** Where the library's link and document are kept on this device. */
async function libraryRoot() {
  return join(await appLocalDataDir(), "library");
}

interface Entry {
  link: string;
  name: string;
  /** Who added it, and when. */
  by: string;
  at: number;
  /** Taken off the other devices: kept (so it isn't added again), not
   * fetched; copies already on a device stay there. */
  removed?: boolean;
  /** Shared with other people too, not only between one's devices. */
  people?: boolean;
  /** Its type on the home screen (Article, Thesis…), one's own setting. */
  type?: string | null;
  /** Starred on the home screen. */
  favorite?: boolean;
  /** Where its folder is, under the home folder (`@home/Seafile/…`): a
   * device whose cloud app already put it there uses that folder. */
  where?: string;
  /** Retired as the same folder as another entry. */
  duplicateOf?: string;
  /** Devices it was deleted or stopped on: not fetched there again. */
  skipOn?: Record<string, boolean>;
  /** Devices that have it at `where`, the same place a cloud app keeps in
   * step for them: when every device does, that app carries its files. */
  cloud?: Record<string, boolean>;
}

export interface LibraryProject {
  id: string;
  name: string;
  removed: boolean;
}

let session: SharedSession | null = null;
const cleanup: Array<() => void> = [];
let reconciling: Promise<void> | null = null;
let again = false;
/**
 * A project deleted, or stopped syncing, on this device: not fetched here
 * again. The other devices keep theirs.
 */
export function leftOnThisDevice(projectId: string) {
  const projects = session && projectsMap(session.doc);
  const entry = projects?.get(projectId);
  if (!projects || !entry) return;
  projects.set(projectId, {
    ...entry,
    skipOn: { ...(entry.skipOn ?? {}), [deviceId()]: true },
  });
}

/** Stores changed by another device: read again from what's saved. */
async function reloadStores(keys: string[]) {
  const loaders: Record<string, () => Promise<unknown>> = {
    "latex4all-settings": () =>
      import("@/stores/settings-store").then((m) =>
        m.useSettingsStore.persist.rehydrate(),
      ),
    "latex4all-projects": () =>
      Promise.resolve(useProjectStore.persist.rehydrate()),
    "project-folders": () =>
      import("@/stores/project-folders-store").then((m) =>
        m.useProjectFolders.persist.rehydrate(),
      ),
    "latex4all-bookmarks": () =>
      import("@/stores/bookmark-store").then((m) =>
        m.useBookmarkStore.persist.rehydrate(),
      ),
    "latex4all-dock": () =>
      import("@/stores/dock-store").then((m) =>
        m.useDockStore.persist.rehydrate(),
      ),
    "latex4all-vault": () =>
      import("@/stores/vault-store").then((m) =>
        m.useVaultStore.persist.rehydrate(),
      ),
    "latex4all-zotero": () =>
      import("@/stores/zotero-store").then((m) =>
        m.useZoteroStore.persist.rehydrate(),
      ),
    "latex4all-ai-usage": () =>
      import("@/lib/ai-usage").then((m) => m.useAiUsage.persist.rehydrate()),
    "latex4all-agent-accounts": () =>
      import("@/lib/agent-accounts").then((m) =>
        m.useAgentAccounts.persist.rehydrate(),
      ),
    "planner-own-lists": () =>
      import("@/lib/plan/plan-store").then((m) =>
        m.useOwnLists.persist.rehydrate(),
      ),
    "reading-queue": () =>
      import("@/components/planner/reading-home").then((m) =>
        m.useQueue.persist.rehydrate(),
      ),
    "latex4all-collab": () =>
      Promise.resolve(useCollabStore.persist.rehydrate()),
  };
  for (const key of keys) {
    await loaders[key]?.().catch((err) =>
      log.warn("Couldn't reload a synced store", { key, error: String(err) }),
    );
  }
}

/** Copies fetched before a project's own (cloud-synced) folder was found
 * here: off the home screen, left on disk for the person to remove. */
const LEFTOVERS = "latex4all-library-leftovers";
const leftovers = new Set<string>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(LEFTOVERS) ?? "[]") as string[];
    } catch {
      return [];
    }
  })(),
);

/** What each project's folder was like when it last synced here, and when
 * (see `needsSync`). Kept across restarts. */
const SYNCED = "latex4all-background-synced";
type SyncedRecord = Record<
  string,
  {
    fp: string;
    at: number;
    /** The other devices' note of their last change (see headsMap), as it
     * was when this one synced: a different note means a change there. */
    head?: string;
  }
>;
function syncedRecords(): SyncedRecord {
  try {
    return JSON.parse(localStorage.getItem(SYNCED) ?? "{}");
  } catch {
    return {};
  }
}
function recordSynced(
  root: string,
  fp: string,
  at = Date.now(),
  head?: string,
) {
  const all = syncedRecords();
  all[root] = head === undefined ? { fp, at } : { fp, at, head };
  try {
    localStorage.setItem(SYNCED, JSON.stringify(all));
  } catch {
    // Synced again next round.
  }
}

/** When each project last changed, and where: devices note their changes
 * here, so the others sync a project only when it changed. */
function headsMap(doc: Y.Doc) {
  return doc.getMap<{ at: number; by: string }>("heads");
}

/** A change note as a value to compare: never by its time, since the
 * computers' clocks needn't agree (one running behind had its changes
 * taken for older than the last sync, and skipped). */
function headKey(head: { at: number; by: string } | undefined) {
  return head ? `${head.by}:${head.at}` : "";
}

/** A project changed on this device (edited while open, say): the others
 * sync it next round. */
export function noteProjectChanged(projectId: string) {
  if (!session) return;
  headsMap(session.doc).set(projectId, { at: Date.now(), by: deviceId() });
}

/** Project card previews (see project-preview-store), by project: made on
 * the device that built the PDF, shown on the others. */
function previewsMap(doc: Y.Doc) {
  return doc.getMap<StoredPreview>("previews");
}

/** The library's project for a folder on this device, if it's in it. */
function libraryIdOf(projectPath: string): string | null {
  if (!session) return null;
  const projects = projectsMap(session.doc);
  const want = projectPath.normalize("NFC");
  for (const [id, root] of Object.entries(
    useProjectStore.getState().sharedProjects,
  )) {
    if (root.normalize("NFC") !== want) continue;
    const entry = projects.get(id);
    if (entry && !entry.removed) return id;
  }
  return null;
}

/** Whether this device added the project to the library (null: not in
 * it, or the library isn't open). */
export function addedHere(projectId: string): boolean | null {
  const entry = session && projectsMap(session.doc).get(projectId);
  if (!entry || entry.removed) return null;
  return entry.by === deviceId();
}

/** The card preview another device (or this one) shared for a project. */
export function libraryPreview(projectPath: string): StoredPreview | null {
  const id = libraryIdOf(projectPath);
  return (id && session && previewsMap(session.doc).get(id)) || null;
}

/** A preview made here goes to the linked devices (if it's new to them). */
export function sharePreview(projectPath: string, preview: StoredPreview) {
  const id = libraryIdOf(projectPath);
  if (!id || !session) return;
  const size = preview.img.byteLength + (preview.next?.byteLength ?? 0);
  if (size > 400 * 1024) return;
  const map = previewsMap(session.doc);
  const there = map.get(id);
  if (there && there.fp === preview.fp && there.by === preview.by) return;
  if (there && there.at >= preview.at) return;
  const { seen: _, ...shared } = preview;
  map.set(id, shared);
}

const previewListeners = new Set<(paths: string[]) => void>();
/** Told the folders whose preview came in from another device. */
export function onPreviewsChanged(fn: (paths: string[]) => void) {
  previewListeners.add(fn);
  return () => {
    previewListeners.delete(fn);
  };
}

/** Sync now pressed: this round syncs every project. */
let forceAll = false;

/** When each project last synced in the background, by folder. */
const lastBackground = new Map<string, number>();

/** Projects that are in the library (synced between one's own devices),
 * as opposed to shared with other people. */
const LIBRARY_ROOTS = "latex4all-library-roots";

export function libraryRoots(): Set<string> {
  try {
    const set = new PathSet();
    for (const p of JSON.parse(localStorage.getItem(LIBRARY_ROOTS) ?? "[]")) {
      set.add(p);
    }
    return set;
  } catch {
    return new PathSet();
  }
}

function markLibrary(root: string) {
  const roots = libraryRoots();
  if (roots.has(root)) return;
  roots.add(root);
  try {
    localStorage.setItem(LIBRARY_ROOTS, JSON.stringify([...roots]));
  } catch {
    // Shown as shared until next time.
  }
  useLibraryStore.setState((st) => ({ revision: st.revision + 1 }));
}

/**
 * A project fetched before its name was known ("Shared project 2") gets
 * its own name once the shared copy says it: the folder is renamed.
 */
async function nameFetched(
  root: string,
  listed?: string,
  /** Fetched here by the library (another device added the project): its
   * folder takes the project's name, whatever it was made as. */
  fetchedHere = false,
) {
  // Never the folder of the project open now.
  if (useDocumentStore.getState().projectRoot === root) return;
  const parts = root.split(/[\\/]/);
  const base = parts.pop() ?? "";
  if (!isPlaceholderName(base) && !fetchedHere) return;
  const saved = await loadDoc(root).catch(() => null);
  if (!saved && !fetchedHere) return;
  const doc = new Y.Doc();
  try {
    if (saved) Y.applyUpdate(doc, saved.data);
    const shared = doc.getMap<string>("meta").get("name")?.trim();
    // The library's name (from the device that has the project) for a
    // fetched copy; otherwise the shared copy's, never a placeholder.
    const name =
      fetchedHere && !isPlaceholderName(listed)
        ? listed?.trim()
        : !isPlaceholderName(shared)
          ? shared
          : !isPlaceholderName(listed)
            ? listed?.trim()
            : undefined;
    if (!name || name === base || /[\\/:*?"<>|]/.test(name)) return;
    const target = [...parts, name].join(root.includes("\\") ? "\\" : "/");
    if (await exists(target).catch(() => true)) return;
    const history = await invoke<string>("history_location", {
      projectRoot: root,
    }).catch(() => null);
    await rename(root, target);
    if (history) {
      await invoke("history_relocate", {
        from: history,
        projectRoot: target,
      }).catch(() => {});
    }
    // This computer's sync record goes with the folder (it's kept by
    // folder): without it, the next sync compared every file afresh.
    if (saved) {
      await saveDoc(target, saved.seq, saved.local, saved.data).catch((err) =>
        log.warn("Couldn't carry the sync record", { error: String(err) }),
      );
    }
    const projects = useProjectStore.getState();
    projects.renameRecentProject(root, target);
    void usePlanStore.getState().load(projectKey(target));
    moveShareOwner(root, target);
    const info = await readLink(target).catch(() => null);
    if (info) projects.rememberSharedProject(info.projectId, target);
    const roots = libraryRoots();
    roots.delete(root);
    roots.add(target);
    localStorage.setItem(LIBRARY_ROOTS, JSON.stringify([...roots]));
  } catch (err) {
    log.warn("Couldn't name a fetched project", { root, error: String(err) });
  } finally {
    doc.destroy();
  }
}

/** The last pass synced, fetched and shared nothing: the next can wait. */
let lastPassQuiet = false;

/** App data as it was when last in step (see app-data-sync). */
let appKnown: AppKnown = {};
/** Each project's type as last in step with the library, by project id. */
let typesKnown: Record<string, string | null> = {};
/** Each saved store as last in step with the library (app-state-sync). */
let stateKnown: StateKnown = {};

function projectsMap(doc: Y.Doc) {
  return doc.getMap<Entry>("projects");
}

function devicesMap(doc: Y.Doc) {
  return doc.getMap<LinkedDevice>("devices");
}

export const useLibraryStore = create<LibraryState>()((set, get) => {
  function refresh() {
    if (!session) return;
    const devices = [...devicesMap(session.doc).values()].sort(
      (a, b) => b.at - a.at,
    );
    setLinkedDevices(devices.map((d) => d.id));
    const shared = useProjectStore.getState().sharedProjects;
    const all = [...projectsMap(session.doc).entries()];
    const ids = all.filter(([, e]) => !e.removed).map(([id]) => id);
    const next = {
      devices,
      projects: ids.length,
      here: ids.filter((id) => shared[id]).length,
      list: all
        .map(([id, e]) => ({ id, name: e.name, removed: !!e.removed }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
    const now = get();
    if (
      same(
        [now.devices, now.projects, now.here, now.list],
        [next.devices, next.projects, next.here, next.list],
      )
    )
      return;
    set(next);
  }

  /** This device's projects into the list; the list's onto this device. */
  async function reconcile() {
    if (reconciling) {
      again = true;
      return reconciling;
    }
    reconciling = (async () => {
      do {
        again = false;
        const began = performance.now();
        await reconcileOnce().catch((err) => {
          log.warn("Library sync failed", { error: String(err) });
          set({ error: err instanceof Error ? err.message : String(err) });
        });
        if (IS_IPAD) {
          log.info(`pass took ${Math.round(performance.now() - began)} ms`);
        }
      } while (again && session);
    })().finally(() => {
      reconciling = null;
      set({ busy: null });
    });
    return reconciling;
  }

  async function reconcileOnce() {
    const s = session;
    if (!s || s.status !== "synced") return;
    const doc = s.doc;
    // Each folder's link read once a pass (it was read up to five times,
    // each a call into the app's native side, for every project).
    const links = new Map<string, ReturnType<typeof readLink>>();
    const linkOf = (path: string) => {
      let got = links.get(path);
      if (!got) {
        got = readLink(path);
        links.set(path, got);
      }
      return got;
    };
    // A sync record written only when something changed in the pass.
    let updates = 0;
    const counting = () => {
      updates++;
    };
    doc.on("update", counting);
    lastPassQuiet = false;
    try {
      await passBody();
    } finally {
      doc.off("update", counting);
    }
    async function passBody() {
      if (!s) return;
      const me = deviceId();
      const devices = devicesMap(doc);
      const mine = devices.get(me);
      // Its name put right too (an iPad once listed itself as a Mac).
      if (
        !mine ||
        mine.name !== deviceName() ||
        Date.now() - mine.at > 60 * 60 * 1000
      ) {
        devices.set(me, { id: me, name: deviceName(), at: Date.now() });
      }
      const projects = projectsMap(doc);
      // What went wrong this pass, with its code (docs/sync.md).
      const problems: string[] = [];

      // This device's projects, shared (if they aren't) and listed.
      const recent = useProjectStore.getState().recentProjects;
      for (const project of recent) {
        if (session !== s) return;
        let info = await linkOf(project.path).catch(() => null);
        if (!info && useDocumentStore.getState().projectRoot === project.path) {
          // The open one: shared as from the Share button, to sync right away.
          set({ busy: `Sharing ${project.name}…` });
          await useCollabStore
            .getState()
            .share()
            .catch(() => {});
          // For the library, not for people.
          unmarkSharedWithPeople(project.path);
          links.delete(project.path);
          info = await linkOf(project.path).catch(() => null);
        }
        if (!info) {
          set({ busy: `Sharing ${project.name}…` });
          info = await shareInBackground(project.path).catch((err) => {
            log.warn("Couldn't share for linked devices", {
              path: project.path,
              error: String(err),
            });
            problems.push(`Couldn't add ${project.name} (L03)`);
            return null;
          });
          // Its link is new: read afresh by the rest of the pass.
          links.delete(project.path);
        }
        if (info) markLibrary(project.path);
        if (info && !projects.has(info.projectId)) {
          projects.set(info.projectId, {
            link: info.link,
            name: project.name,
            by: me,
            at: Date.now(),
            people: sharedWithPeople().has(project.path),
          });
        }
      }

      // Where each project's folder is, as this device has it.
      const homeMap = await pathMap({});
      // A cloud folder counts only if it was chosen as storage (Settings →
      // Sharing); other cloud copies of a project are left alone, and the
      // device gets the app's own copy.
      const chosen = await getSyncSettings().catch(() => null);
      const cloudRoot =
        chosen?.storage === "folder" && chosen.folder
          ? chosen.folder.replace(/[\\/]+$/, "")
          : null;
      const inCloud = (path: string | null) =>
        Boolean(
          cloudRoot &&
            path &&
            path.replace(/\\/g, "/").startsWith(cloudRoot.replace(/\\/g, "/")),
        );
      for (const [id, entry] of projects) {
        const root = useProjectStore.getState().sharedProjects[id];
        if (!root || entry.removed) continue;
        const info = await linkOf(root).catch(() => null);
        if (info?.projectId !== id) continue;
        // Its place as the device that added it has it: each device writing
        // its own made them overwrite each other, and two projects could seem
        // to share a place.
        if (entry.by !== me && entry.where) continue;
        const where = portable(root, homeMap);
        if (where.startsWith("@home") && entry.where !== where) {
          projects.set(id, { ...(projects.get(id) ?? entry), where });
        }
      }
      // Two entries for one folder (each device shared its cloud copy before
      // they were linked): the first stays, the other is retired.
      const byWhere = new Map<string, string>();
      for (const [id, entry] of [...projects.entries()].sort(
        (a, b) => a[1].at - b[1].at,
      )) {
        if (entry.removed || !entry.where) continue;
        const first = byWhere.get(entry.where);
        if (first && first !== id) {
          projects.set(id, {
            ...(projects.get(id) ?? entry),
            removed: true,
            duplicateOf: first,
          });
        } else byWhere.set(entry.where, id);
      }

      // A project already here because a cloud app syncs its folder: that
      // folder is used, rather than a copy fetched beside it.
      for (const [id, entry] of projects) {
        if (session !== s || entry.removed || !entry.where) continue;
        const there = local(entry.where, homeMap);
        if (!inCloud(there)) continue;
        if (!there || !(await exists(there).catch(() => false))) continue;
        const current = useProjectStore.getState().sharedProjects[id];
        if (current === there) continue;
        if (useDocumentStore.getState().projectRoot === there) continue;
        const link = await linkOf(there).catch(() => null);
        // A folder that's another project keeps its identity: never relinked.
        if (link && link.projectId !== id) continue;
        if (!link) {
          await writeLink(there, entry.link);
          links.delete(there);
        }
        const projectsStore = useProjectStore.getState();
        projectsStore.rememberSharedProject(id, there);
        projectsStore.addRecentProject(there);
        markLibrary(there);
        if (current && current !== there) {
          // The copy fetched earlier: off the home screen, left on disk.
          projectsStore.removeRecentProject(current);
          leftovers.add(current);
          try {
            localStorage.setItem(LEFTOVERS, JSON.stringify([...leftovers]));
          } catch {
            // Shown until the app closes.
          }
          useLibraryStore.setState({ leftovers: [...leftovers] });
        }
      }

      // The list's projects this device lacks, fetched into its folder.
      const store = useProjectStore.getState();
      const parent = store.lastProjectFolder ?? (await defaultProjectFolder());
      // Every project here by its id, wherever it is now (a moved or renamed
      // folder isn't fetched again as a copy).
      const hereIds = new Set<string>();
      for (const p of useProjectStore.getState().recentProjects) {
        const info = await linkOf(p.path).catch(() => null);
        if (info) {
          hereIds.add(info.projectId);
          const current =
            useProjectStore.getState().sharedProjects[info.projectId];
          if (current === p.path) continue;
          // Already at a folder that still is this project: kept (with copies
          // of one project in several folders, the one in use doesn't change).
          const still = current
            ? await linkOf(current).catch(() => null)
            : null;
          if (still?.projectId === info.projectId) continue;
          useProjectStore
            .getState()
            .rememberSharedProject(info.projectId, p.path);
        }
      }
      for (const [id, entry] of projects) {
        if (entry.removed || hereIds.has(id) || entry.skipOn?.[me]) continue;
        if (session !== s) return;
        const there = store.sharedProjects[id];
        if (there) {
          const link = await linkOf(there).catch(() => null);
          if (link?.projectId === id) continue;
        }
        set({ busy: `Getting ${entry.name}…` });
        try {
          const path = await fetchInBackground(entry.link, parent, entry.name);
          useProjectStore.getState().addRecentProject(path);
          markLibrary(path);
          if (entry.people) markSharedWithPeople(path);
        } catch (err) {
          log.warn("Couldn't fetch a linked project", {
            name: entry.name,
            error: String(err),
          });
          problems.push(`Couldn't get ${entry.name} (L02)`);
        }
      }
      // Every project's files, brought up to date in the background (one at
      // a time; each at most every ten minutes; the open one syncs live).
      const due: Array<{ root: string; entry: Entry; changedHere: boolean }> =
        [];
      for (const [id, entry] of projects) {
        if (session !== s || entry.removed) continue;
        const info = await parseLink(entry.link).catch(() => null);
        const root =
          info && useProjectStore.getState().sharedProjects[info.projectId];
        if (!root) continue;
        // Still this project's folder (it may since have been shared as
        // another, or be gone): otherwise not synced, never written into.
        const linked = await linkOf(root).catch(() => null);
        if (linked?.projectId !== info.projectId) continue;
        markLibrary(root);
        // In a folder a cloud app syncs to every linked device (the same
        // place under the home folder on each): that app carries its files,
        // and a second sync writing them too makes conflicted copies. If any
        // device has it elsewhere, it's synced here as usual.
        const atWhere = Boolean(
          entry.where && local(entry.where, homeMap) === root && inCloud(root),
        );
        if (Boolean(entry.cloud?.[me]) !== atWhere) {
          const fresh = projects.get(id) ?? entry;
          projects.set(id, {
            ...fresh,
            cloud: { ...(fresh.cloud ?? {}), [me]: atWhere },
          });
        }
        const everyone = [...devicesMap(doc).keys()];
        const allInCloud =
          atWhere &&
          everyone.length > 1 &&
          everyone.every((d) => d === me || entry.cloud?.[d]);
        if (allInCloud) {
          setState(root, "synced");
          continue;
        }
        // A copy fetched here takes the project's name (a cheap check).
        const base = root.split(/[\\/]/).pop() ?? "";
        if (entry.by !== me && entry.name && base !== entry.name) {
          await nameFetched(root, entry.name, true).catch(() => {});
          if (useProjectStore.getState().sharedProjects[id] !== root) continue;
        }
        const last = lastBackground.get(root) ?? 0;
        if (Date.now() - last < 10 * 60 * 1000) continue;
        // Only if something changed: here (the folder), on another device
        // (its note in the library), or, shared with people, an hour on.
        let record = syncedRecords()[root];
        const head = headsMap(doc).get(id);
        const now = await folderState(root).catch(() => null);
        const fp = now?.fp ?? "";
        // Never recorded (first start of a version that records): unchanged
        // if no file is newer than this computer's last synced copy.
        if (!record && now && !forceAll) {
          const saved = await savedAt(root);
          if (saved && now.newest > 0 && now.newest <= saved) {
            record = { fp, at: saved };
            recordSynced(root, fp, saved);
          }
        }
        const changedHere = forceAll || !record || !fp || record.fp !== fp;
        const changedThere = Boolean(
          head &&
            head.by !== me &&
            (record?.head !== undefined
              ? headKey(head) !== record.head
              : // Recorded by an earlier version: by time, this once.
                head.at > (record?.at ?? 0)),
        );
        const peopleDue =
          Boolean(entry.people) &&
          Date.now() - (record?.at ?? 0) > 60 * 60 * 1000;
        if (!changedHere && !changedThere && !peopleDue) {
          setState(root, "synced");
          continue;
        }
        due.push({ root, entry, changedHere });
      }
      for (const [i, { root, entry, changedHere }] of due.entries()) {
        if (session !== s) break;
        lastBackground.set(root, Date.now());
        set({
          busy: `Syncing ${entry.name}…`,
          progress: { done: i, total: due.length, name: entry.name },
        });
        setState(root, "syncing");
        try {
          await syncInBackground(root, entry.link, entry.name);
          setState(root, "synced");
          // Changes from here went out: the other devices are told.
          const info = await parseLink(entry.link).catch(() => null);
          if (changedHere && info && syncedRecords()[root]) {
            headsMap(doc).set(info.projectId, { at: Date.now(), by: me });
          }
          recordSynced(
            root,
            await folderFingerprint(root).catch(() => ""),
            Date.now(),
            headKey(info ? headsMap(doc).get(info.projectId) : undefined),
          );
          // Renamed after its record, which follows it to the new name.
          await nameFetched(root, entry.name, entry.by !== me);
          const moved =
            info && useProjectStore.getState().sharedProjects[info.projectId];
          if (moved && moved !== root) {
            const all = syncedRecords();
            if (all[root]) {
              recordSynced(moved, all[root].fp, all[root].at, all[root].head);
            }
          }
        } catch (err) {
          lastBackground.set(root, 0);
          setState(root, String(err).includes("offline") ? "offline" : "error");
          log.warn("Background sync failed", {
            name: entry.name,
            error: String(err),
          });
          if (String(err).includes("offline")) break;
          // (A copy that disagreed was once set aside and fetched again: that
          // left "(set aside)" folders, and the fresh copy came from the same
          // shared copy. Nothing is written when they disagree; the owner's
          // computer puts the shared copy right.)
          problems.push(
            String(err).includes("X01")
              ? `Didn't sync ${entry.name}. Its shared copy holds another project's changes (X01)`
              : `Couldn't sync ${entry.name} (L02)`,
          );
        }
      }
      set({ progress: null });
      lastPassQuiet = due.length === 0 && problems.length === 0;

      // Each project's type: changed here goes to the library, changed on
      // another device comes here.
      for (const [id, entry] of projects) {
        if (session !== s || entry.removed) continue;
        const root = useProjectStore.getState().sharedProjects[id];
        if (!root) continue;
        const mine = await readProjectMeta(root).catch(() => null);
        if (!mine) continue;
        const here =
          typeof mine.type === "string" && mine.type ? mine.type : null;
        const known = id in typesKnown ? typesKnown[id] : undefined;
        const theirs = entry.type ?? null;
        if (
          here !== (known ?? null) &&
          (known !== undefined || here !== null)
        ) {
          // Changed here (or first seen with one): into the library.
          if (theirs !== here) {
            projects.set(id, { ...(projects.get(id) ?? entry), type: here });
          }
          typesKnown[id] = here;
        } else if (theirs !== (known ?? null)) {
          // Changed on another device: onto this one.
          await writeProjectType(root, theirs).catch(() => {});
          useProjectStore.getState().cacheProjectType(root, theirs);
          typesKnown[id] = theirs;
        }
      }

      // The app's own data (Planner lists, highlights) too.
      if (session === s) {
        appKnown = await syncAppData(doc, appKnown);
        // And everything else it keeps: a replica (app-state-sync).
        const roots: Record<string, string> = {};
        const shared = useProjectStore.getState().sharedProjects;
        for (const id of projects.keys())
          if (shared[id]) roots[id] = shared[id];
        const result = syncAppState(doc, stateKnown, await pathMap(roots));
        stateKnown = result.known;
        if (result.changed.length) await reloadStores(result.changed);
        if (updates > 0 || result.changed.length) s.scheduleSave();
      }
      // One project in several folders (copies made outside the app, link and
      // all): listed so the person can keep one.
      const byId = new Map<string, string[]>();
      for (const p of useProjectStore.getState().recentProjects) {
        const info = await linkOf(p.path).catch(() => null);
        if (!info) continue;
        byId.set(info.projectId, [...(byId.get(info.projectId) ?? []), p.path]);
      }
      const copies: Array<{ name: string; paths: string[] }> = [];
      for (const [id, paths] of byId) {
        if (paths.length < 2) continue;
        const main = useProjectStore.getState().sharedProjects[id];
        copies.push({
          name: projects.get(id)?.name ?? paths[0].split(/[\\/]/).pop() ?? "",
          paths: [...paths].sort((a) => (a === main ? -1 : 1)),
        });
      }
      if (!same(get().copies, copies)) set({ copies });
      const error = problems.length ? problems.join(" · ") : null;
      if (get().error !== error) set({ error });
      refresh();
    }
  }

  async function start(link: string) {
    await stop();
    const root = await libraryRoot();
    const saved = await loadDoc(root).catch(() => null);
    try {
      const local = JSON.parse(saved?.local || "{}");
      appKnown = local.app ?? {};
      typesKnown = local.types ?? {};
      stateKnown = local.state ?? {};
    } catch {
      appKnown = {};
    }
    const s = new SharedSession(
      {
        publish: (update) => {
          publish(update, CHANNEL).catch(() => {});
        },
        awareness: (data) => {
          sendAwareness(data, CHANNEL).catch(() => {});
        },
        compact: (upTo, snapshot, blobs) => {
          compact(upTo, snapshot, blobs, CHANNEL).catch(() => {});
        },
        peers: (ids) => {
          p2pPeers(ids, CHANNEL).catch(() => {});
        },
        save: (seq, local, state) => saveDoc(root, seq, local, state),
      },
      {
        local: () => ({
          app: appKnown,
          types: typesKnown,
          state: stateKnown,
        }),
        onStatus: (status) => {
          if (session !== s) return;
          set({
            status:
              status === "synced"
                ? "synced"
                : status === "syncing"
                  ? "syncing"
                  : "offline",
          });
          if (status === "synced") void reconcile();
        },
        onCaughtUp: () => {
          if (session === s) void reconcile();
        },
      },
    );
    if (saved) s.load(saved.seq, saved.data);
    session = s;
    const unlisten = await listenForSyncEvents(
      (e: SyncEvent) => s.handle(e),
      CHANNEL,
    );
    cleanup.push(unlisten);
    // Another device's additions, as they come.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      refresh();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void reconcile(), 2000);
    };
    projectsMap(s.doc).observe(changed);
    devicesMap(s.doc).observe(changed);
    // Previews from the other devices: their cards redrawn.
    const previewsIn = (event: Y.YMapEvent<StoredPreview>) => {
      if (event.transaction.local) return;
      const roots = useProjectStore.getState().sharedProjects;
      const paths = [...event.keysChanged]
        .map((id) => roots[id])
        .filter((p): p is string => Boolean(p));
      if (paths.length) for (const fn of previewListeners) fn(paths);
    };
    previewsMap(s.doc).observe(previewsIn);
    cleanup.push(() => {
      if (timer) clearTimeout(timer);
      projectsMap(s.doc).unobserve(changed);
      devicesMap(s.doc).unobserve(changed);
      previewsMap(s.doc).unobserve(previewsIn);
    });
    // Projects added on this device: listed too.
    // App data changed on this device: looked at now and then.
    // Every 30 s while there's work; quiet passes stretch it to 2 min.
    // Never during a scroll, a pinch, a page turn or a stroke: a moment
    // after it instead (a pass blocked the screen for a tenth of a second).
    let delay = 30_000;
    let next: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = (ms: number) => {
      if (stopped) return;
      next = setTimeout(async () => {
        if (Date.now() - lastActivityAt() < 3000) return schedule(3000);
        const began = performance.now();
        await reconcile();
        noteDuration("linked-devices sync pass", performance.now() - began);
        delay = lastPassQuiet ? Math.min(delay * 2, 120_000) : 30_000;
        schedule(delay);
      }, ms);
    };
    schedule(delay);
    cleanup.push(() => {
      stopped = true;
      if (next) clearTimeout(next);
    });
    cleanup.push(
      useProjectStore.subscribe((state, prev) => {
        if (state.recentProjects.length > prev.recentProjects.length) {
          changed();
        }
      }),
    );
    set({ link, status: "syncing", error: null });
    refresh();
    await connect(link, s.seq, root, CHANNEL);
    s.connecting();
  }

  async function stop() {
    const s = session;
    session = null;
    for (const fn of cleanup.splice(0)) fn();
    if (!s) return;
    await s.destroy().catch(() => {});
    await disconnect(CHANNEL).catch(() => {});
  }

  return {
    link: null,
    status: "off",
    devices: [],
    projects: 0,
    list: [],
    here: 0,
    busy: null,
    revision: 0,
    states: {},
    progress: null,
    copies: [],
    leftovers: [...leftovers],
    error: null,

    syncNow: async () => {
      // Pressed: every project, changed or not.
      lastBackground.clear();
      forceAll = true;
      try {
        await reconcile();
      } finally {
        forceAll = false;
      }
    },

    syncProject: async (root) => {
      const s = session;
      if (!s) return;
      for (const [, entry] of projectsMap(s.doc)) {
        const info = await parseLink(entry.link).catch(() => null);
        if (
          !info ||
          useProjectStore.getState().sharedProjects[info.projectId] !== root
        ) {
          continue;
        }
        setState(root, "syncing");
        lastBackground.set(root, Date.now());
        try {
          await syncInBackground(root, entry.link, entry.name);
          setState(root, "synced");
          await nameFetched(root, entry.name);
        } catch (err) {
          setState(root, String(err).includes("offline") ? "offline" : "error");
        }
        return;
      }
    },

    setOnDevices: (id, on) => {
      const projects = session && projectsMap(session.doc);
      const entry = projects?.get(id);
      if (!projects || !entry) return;
      projects.set(id, { ...entry, removed: !on });
      refresh();
      if (on) void reconcile();
    },

    startOver: async () => {
      await get().unlink();
      await get().create();
    },

    init: async () => {
      if (session) return;
      if (IS_IPAD) {
        // Copies fetched again after the app's folder moved (ipad-paths.ts).
        const projects = useProjectStore.getState();
        const gone = await trashLeftoverCopies(
          projects.sharedProjects,
          async (root) => (await readLink(root))?.projectId ?? null,
        ).catch(() => []);
        for (const root of gone) projects.removeRecentProject(root);
      }
      const info = await readLink(await libraryRoot()).catch(() => null);
      if (info) await start(info.link);
    },

    create: async () => {
      if (get().link) return;
      const info = await parseLink(await createSharedProject());
      await writeLink(await libraryRoot(), info.link);
      await start(info.link);
    },

    linkTo: async (text) => {
      const trimmed = text.trim();
      const link = /^[\s\w-]{12,20}$/.test(trimmed)
        ? await resolveCode(trimmed).catch((err) => {
            throw new Error(
              `${err instanceof Error ? err.message : err} (L01)`,
            );
          })
        : trimmed;
      const info = await parseLink(link);
      await writeLink(await libraryRoot(), info.link);
      await start(info.link);
    },

    unlink: async () => {
      if (session) devicesMap(session.doc).delete(deviceId());
      await stop();
      await removeLink(await libraryRoot()).catch(() => {});
      setLinkedDevices([]);
      set({
        link: null,
        status: "off",
        devices: [],
        projects: 0,
        list: [],
        here: 0,
        busy: null,
        error: null,
      });
    },
  };
});
