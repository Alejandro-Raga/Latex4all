import { create } from "zustand";
import { persist } from "zustand/middleware";
import { toast } from "sonner";
import { homeDir } from "@tauri-apps/api/path";
import * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import {
  filesMap,
  layout,
  isPlaceholderName,
  metaMap,
  nameFromFolder,
} from "@/lib/collab/project-doc";
import { deviceId, markSharedWithPeople, myDevices } from "@/lib/collab/device";
import { cloudPlace } from "@/lib/collab/cloud-place";
import { diskWorkspace } from "@/lib/collab/disk-workspace";
import { type Known, ProjectSync } from "@/lib/collab/project-sync";
import {
  type SessionStatus,
  type PeerStatus,
  SharedSession,
  type SyncEvent,
} from "@/lib/collab/shared-session";
import { documentStoreWorkspace } from "@/lib/collab/store-workspace";
import { settleConcurrentEdits } from "@/lib/collab/concurrent-edits";
import {
  type SyncWarning,
  USAGE_WARNING_IDS,
  type Usage,
  usageWarnings,
  warningForError,
  warningForPeerProblem,
} from "@/lib/collab/sync-warnings";
import {
  type LinkInfo,
  compact,
  connect,
  createProjectFolder,
  createSharedProject,
  defaultCollabName,
  disconnect,
  listenForSyncEvents,
  loadChat,
  loadDoc,
  parseLink,
  publish,
  p2pPeers,
  readLink,
  removeLink,
  saveDoc,
  sendAwareness,
  writeLink,
} from "@/lib/tauri/collab";
import { join, scanProjectFolder } from "@/lib/tauri/fs";
import { exists } from "@tauri-apps/plugin-fs";
import {
  beforeProjectRelocates,
  onProjectRelocated,
  setSharedSaving,
  useDocumentStore,
} from "@/stores/document-store";
import { useHistoryStore } from "@/stores/history-store";
import { useProjectStore } from "@/stores/project-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useConnection } from "@/lib/collab/connection";
import { useChatStore } from "@/stores/chat-store";
import { fileUndoManager } from "@/lib/annotations/shared-annotations";
import {
  moveAnnotationsIntoShared,
  moveAnnotationsOutOfShared,
  takeLocalAnnotations,
} from "@/stores/annotations-store";
import { createLogger } from "@/lib/debug/logger";

const log = createLogger("collab");

/** How long joining waits for the relay before giving up. */
const JOIN_TIMEOUT_MS = 20_000;
/** Autosave runs 2 s after changes; snapshot history once it has. */
const HISTORY_DELAY_MS = 3000;

/** Where projects are kept unless the user picks somewhere else. */
export async function defaultProjectFolder() {
  return join(await homeDir(), "Documents", "Latex4All");
}

/** The colors people can pick for themselves in a shared project. */
export const PEER_COLORS = [
  "#e11d48",
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#65a30d",
];

export function peerColor(clientId: number) {
  return PEER_COLORS[clientId % PEER_COLORS.length];
}

export interface CollabPeer {
  clientId: number;
  name: string;
  color: string;
  /** relativePath of the file they have open. */
  file: string | null;
}

export interface JoinOptions {
  /** Where to make the project's folder (default: the usual place). */
  destParent?: string;
  /**
   * A folder of yours to join into instead, such as the project's copy in
   * Dropbox: its files are compared with the shared ones rather than
   * downloaded next to them.
   */
  into?: string;
  /**
   * Shown the files before anything is written; answers which to leave out
   * of the sync here (null: don't join after all).
   */
  chooseFiles?: (paths: string[]) => Promise<string[] | null>;
}

interface CollabState {
  /** `none` when the open project isn't shared. */
  status: "none" | SessionStatus;
  link: string | null;
  /** The link to give out: short, and opens the app. */
  shortLink: string | null;
  peers: CollabPeer[];
  displayName: string;
  /** Bumped whenever the shared files change shape, so editors rebind. */
  revision: number;
  /** Bumped when anyone's color changes, so what they wrote is redrawn. */
  peopleVersion: number;
  /** What a share or join in progress is doing. */
  progress: string | null;
  /** Problems with syncing, until they're resolved. */
  warnings: SyncWarning[];
  /** The relay's latest figures for the open project. */
  usage: Usage | null;
  /** Peer-to-peer sync, when it's on. */
  peerStatus: PeerStatus | null;

  setDisplayName: (name: string) => void;
  /** Your color in shared projects: cursor, notes and chat. Kept across
   *  sessions; one of PEER_COLORS, picked at random until you choose. */
  color: string;
  setColor: (color: string) => void;
  share: () => Promise<void>;
  /** `destParent` is the folder to save it in; defaults to the usual one. */
  join: (link: string, options?: JoinOptions) => Promise<void>;
  stopSyncing: () => Promise<void>;
}

interface Active {
  root: string;
  info: LinkInfo;
  session: SharedSession;
  sync: ProjectSync | null;
  undoManagers: Map<string, Y.UndoManager>;
  cleanup: Array<() => void>;
}

let active: Active | null = null;
/** Opening and closing happen one at a time, in order. */
let transition: Promise<void> = Promise.resolve();

/**
 * The shared project being synced, if it's the project open in the window.
 * While the app switches projects, the one being left is still connected
 * for a moment: its shared text was then handed to the next project's
 * editor (both had a main.tex), which saved one project's main.tex into
 * the other. Nothing reads from or writes to it once it isn't open.
 */
function current(): Active | null {
  const root = useDocumentStore.getState().projectRoot;
  if (!active?.sync || !root) return null;
  return active.root.normalize("NFC") === root.normalize("NFC") ? active : null;
}

function inSequence(step: () => Promise<void>) {
  transition = transition.then(step, step);
  return transition;
}

/** Set by the store; used by `followOpenProject`. */
let openShared: (root: string, info: LinkInfo) => Promise<void> =
  async () => {};
let closeShared: () => Promise<void> = async () => {};

/**
 * Connects shared projects as they open and disconnects them as they close.
 * Called once the app has mounted: the document store and this one import
 * each other (through the editor), so neither may use the other at load.
 */
/**
 * The .tex file the owner (who shared the project) last edited: kept in the
 * shared project, so the others' copies open on it. Before an owner is known
 * (projects shared before this), anyone's last edit counts.
 */
function trackLastTex(target: Active) {
  const meta = metaMap(target.session.doc);
  const record = (path: string) => {
    const owner = meta.get("owner");
    if (owner && !myDevices().has(owner)) return;
    if (meta.get("lastTex") !== path) meta.set("lastTex", path);
  };
  target.cleanup.push(
    useDocumentStore.subscribe((state, prev) => {
      if (state.files === prev.files) return;
      const file = state.files.find((f) => f.id === state.activeFileId);
      if (file?.type === "tex" && file.isDirty) record(file.id);
    }),
  );
}

/** Opens a co-author's copy on the owner's last .tex file, or the main one. */
function openOnLastTex(target: Active) {
  const meta = metaMap(target.session.doc);
  const owner = meta.get("owner");
  if (owner && myDevices().has(owner)) return;
  const documents = useDocumentStore.getState();
  const tex = documents.files.filter((f) => f.type === "tex");
  const pick =
    tex.find((f) => f.id === meta.get("lastTex")) ??
    (tex.some((f) => f.id === documents.activeFileId)
      ? undefined
      : (tex.find((f) => f.name === "main.tex") ?? tex[0]));
  if (pick && pick.id !== documents.activeFileId) {
    documents.setActiveFile(pick.id);
  }
}

const OWNERS = "latex4all-share-owners";

/**
 * Another folder that already syncs this shared project, if it's still
 * there with the same link; none, and `root` becomes its folder, otherwise.
 */
async function shareOwner(
  projectId: string,
  root: string,
): Promise<string | null> {
  let owners: Record<string, string> = {};
  try {
    owners = JSON.parse(localStorage.getItem(OWNERS) ?? "{}");
  } catch {
    owners = {};
  }
  const owner = owners[projectId];
  if (owner && owner !== root) {
    const there = await readLink(owner).catch(() => null);
    if (there?.projectId === projectId) return owner;
  }
  owners[projectId] = root;
  try {
    localStorage.setItem(OWNERS, JSON.stringify(owners));
  } catch {
    // Not kept: checked again next time.
  }
  return null;
}

/** A shared project's folder moved or renamed: its new place owns it. */
export function moveShareOwner(oldRoot: string, newRoot: string) {
  try {
    const owners: Record<string, string> = JSON.parse(
      localStorage.getItem(OWNERS) ?? "{}",
    );
    for (const id of Object.keys(owners)) {
      if (owners[id] === oldRoot) owners[id] = newRoot;
    }
    localStorage.setItem(OWNERS, JSON.stringify(owners));
  } catch {
    // Checked again on opening.
  }
}

export function followOpenProject() {
  const follow = (root: string | null) =>
    inSequence(async () => {
      await closeShared();
      if (!root) return;
      const info = await readLink(root).catch(() => null);
      if (!info || useDocumentStore.getState().projectRoot !== root) return;
      // A copy of a shared project's folder (made in Finder, or by a sync
      // app) carries its link: two folders syncing to one shared project
      // would overwrite each other. Only the first one syncs.
      const owner = await shareOwner(info.projectId, root);
      if (owner) {
        reportError(
          `This project has the same share link as “${owner.split(/[\\/]/).pop()}”, probably because one is a copy. It won't sync, so neither is overwritten. Stop sharing it here to use it separately.`,
        );
        return;
      }
      await openShared(root, info).catch((err) => {
        reportError(`Couldn't sync this project: ${String(err)}`);
        // Never leave the editor locked waiting for a sync that failed to
        // start: it's editable, and changes go once it connects.
        if (useCollabStore.getState().status === "syncing") {
          useCollabStore.setState({ status: "offline" });
        }
      });
    });
  void follow(useDocumentStore.getState().projectRoot);
  const unsubscribe = useDocumentStore.subscribe((state, prev) => {
    if (state.projectRoot !== prev.projectRoot) void follow(state.projectRoot);
  });
  // Renamed or moved: still the same project, in its new place. Its sync
  // stops first, so its last state is saved where the folder still is, and
  // goes with it (see relocateOpenProject).
  const offMoving = beforeProjectRelocates(async (oldRoot) => {
    if (active?.root !== oldRoot) return;
    // Never held up for long (an opening still waiting to connect).
    await Promise.race([
      inSequence(closeShared),
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ]);
  });
  const offMoved = onProjectRelocated(moveShareOwner);
  return () => {
    offMoving();
    offMoved();
    unsubscribe();
    void inSequence(closeShared);
  };
}

/**
 * Stops syncing the project at `root` on this computer, open or not: its
 * link and this computer's sync record go, and collaborators keep theirs.
 * With `keepNotes`, the shared highlights and notes are kept in the
 * project, as when it's stopped from the Share popover.
 */
export async function leaveSharedProject(
  root: string,
  { keepNotes }: { keepNotes: boolean },
) {
  if (active?.root === root) {
    await useCollabStore.getState().stopSyncing();
    return;
  }
  const info = await readLink(root).catch(() => null);
  // Not fetched back here by the library.
  if (info) {
    void import("@/stores/library-store").then((m) =>
      m.leftOnThisDevice(info.projectId),
    );
  }
  if (keepNotes) {
    const saved = await loadDoc(root).catch(() => null);
    if (saved) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, saved.data);
      const files = layout(doc);
      await moveAnnotationsOutOfShared(doc, root, (path) => {
        const file = files.get(path);
        return file?.kind === "text" ? file.text.toString() : undefined;
      }).catch((err) =>
        log.warn("Couldn't keep annotations", { error: String(err) }),
      );
      doc.destroy();
    }
  }
  await removeLink(root);
  const projects = useProjectStore.getState();
  for (const [projectId, path] of Object.entries(projects.sharedProjects)) {
    if (path === root || projectId === info?.projectId) {
      projects.forgetSharedProject(projectId);
    }
  }
}

/** The shared text for a file, while its project is open and shared. */
/** Projects shared without being opened (for linked devices): their owner
 * and local annotations go into the shared copy the first time they open. */
const FIRST_OPEN = "latex4all-share-first-open";

function firstOpens(): string[] {
  try {
    return JSON.parse(localStorage.getItem(FIRST_OPEN) ?? "[]");
  } catch {
    return [];
  }
}

function setFirstOpens(roots: string[]) {
  try {
    localStorage.setItem(FIRST_OPEN, JSON.stringify(roots));
  } catch {
    // Then the annotations stay local; nothing is lost.
  }
}

/**
 * Shares a project that isn't open: it gets a link now, and its files go
 * into the shared copy the next time it's opened (as when sharing it open).
 */
export async function shareInBackground(root: string): Promise<LinkInfo> {
  const there = await readLink(root).catch(() => null);
  if (there) return there;
  // A folder that's gone isn't shared (writing its link would make it again,
  // empty).
  if (!(await exists(root).catch(() => false))) {
    throw new Error("The project's folder isn't there.");
  }
  const info = await parseLink(await createSharedProject());
  await writeLink(root, info.link);
  useProjectStore.getState().rememberSharedProject(info.projectId, root);
  setFirstOpens([...firstOpens().filter((r) => r !== root), root]);
  return info;
}

/**
 * Fetches a shared project into a new folder in `destParent` without
 * opening it (and without touching the project open now): its files are
 * written the first time it's opened.
 */
export function fetchInBackground(
  link: string,
  destParent: string,
  /** The folder's name: the project's name in the library. */
  name?: string,
): Promise<string> {
  const run = backgroundQueue.then(() => fetchNow(link, destParent, name));
  backgroundQueue = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function fetchNow(
  link: string,
  destParent: string,
  listed?: string,
): Promise<string> {
  const info = await parseLink(link);
  // A channel of its own: two runs sharing one heard each other's changes.
  const channel = `fetch${++backgroundRuns}`;
  let resolve = () => {};
  let reject: (err: Error) => void = () => {};
  const caughtUp = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const session = new SharedSession(
    {
      publish: () => {},
      awareness: () => {},
      compact: () => {},
      save: async () => {},
    },
    {
      local: () => ({}),
      onCaughtUp: () => resolve(),
      onError: (code) => {
        if (code === "gone") reject(new Error(describeError("gone")));
      },
    },
  );
  const unlisten = await listenForSyncEvents((e) => session.handle(e), channel);
  const timeout = setTimeout(
    () => reject(new Error("Couldn't reach the shared project.")),
    JOIN_TIMEOUT_MS,
  );
  try {
    await connect(info.link, 0, null, channel);
    await caughtUp;
    if (!sameProject(session.doc, info.projectId)) throw new Error("X01");
    const shared = metaMap(session.doc).get("name");
    const name =
      listed && !isPlaceholderName(listed)
        ? listed
        : shared && !isPlaceholderName(shared)
          ? shared
          : "Shared project";
    const path = await createProjectFolder(destParent, name);
    await writeLink(path, info.link);
    await saveDoc(path, session.seq, "{}", Y.encodeStateAsUpdate(session.doc));
    useProjectStore.getState().rememberSharedProject(info.projectId, path);
    return path;
  } finally {
    clearTimeout(timeout);
    unlisten();
    await disconnect(channel).catch(() => {});
    session.doc.destroy();
  }
}

/** Edits in the open project, told to the linked devices (a few seconds
 * after the last, not on every keystroke) so they sync it next round. */
const changeNotes = new Map<string, ReturnType<typeof setTimeout>>();
function noteChangedSoon(projectId: string) {
  clearTimeout(changeNotes.get(projectId));
  changeNotes.set(
    projectId,
    setTimeout(() => {
      changeNotes.delete(projectId);
      void import("@/stores/library-store").then((m) =>
        m.noteProjectChanged(projectId),
      );
    }, 5000),
  );
}

/** Background syncs under way, by folder, so one runs at a time each. */
const inBackground = new Map<string, Promise<void>>();
/** Every background sync and fetch, one after another. */
let backgroundQueue: Promise<void> = Promise.resolve();
/** Numbers each run's channel. */
let backgroundRuns = 0;

/**
 * Syncs a shared project that isn't open: its files go into the shared
 * copy, and others' changes and files come onto disk, as opening it would,
 * on a connection of its own. For linked devices (a project shared from
 * here, or fetched here, with nothing opened). Does nothing for the
 * project open now: that one syncs live.
 */
export function syncInBackground(
  root: string,
  link: string,
  /** The project's name as the library has it, to mend a placeholder. */
  name?: string,
): Promise<void> {
  if (active?.root === root) return Promise.resolve();
  const running = inBackground.get(root);
  if (running) return running;
  // One at a time, whoever asks (the library's round, a click on a
  // project's pill), each on a channel of its own: two at once on one
  // channel heard each other, and wrote one project's files into another.
  const run = backgroundQueue
    .then(async () => {
      const channel = `bg${++backgroundRuns}`;
      const linkInfo = await parseLink(link);
      // The folder must still be this project, and the one that syncs it
      // here: a folder now shared as another project, or a copy of this
      // one, would get this project's files written into it.
      const here = await readLink(root).catch(() => null);
      if (here?.projectId !== linkInfo.projectId) {
        log.warn("Background sync skipped: the folder isn't this project", {
          root,
        });
        return;
      }
      if (await copyOfAnother(linkInfo.projectId, root)) {
        log.warn("Background sync skipped: another folder syncs it", { root });
        return;
      }
      const kept = await loadDoc(root).catch(() => null);
      const saved = ownSaved(kept, linkInfo.projectId);
      let known: Known = knownOf(kept);
      const library = await import("@/stores/library-store");
      let sync: ProjectSync | null = null;
      let resolve = () => {};
      const caughtUp = new Promise<void>((res) => {
        resolve = res;
      });
      const session = new SharedSession(
        {
          publish: (update) => {
            publish(update, channel).catch(() => {});
          },
          awareness: () => {},
          compact: (upTo, snapshot, blobs) => {
            compact(upTo, snapshot, blobs, channel).catch(() => {});
          },
          peers: (ids) => {
            p2pPeers(ids, channel).catch(() => {});
          },
          save: (seq, local, state) => saveDoc(root, seq, local, state),
        },
        {
          local: () => sync?.knownFiles() ?? known,
          onCaughtUp: () => resolve(),
        },
      );
      if (saved) session.load(saved.seq, saved.data);
      const unlisten = await listenForSyncEvents(
        (e) => session.handle(e),
        channel,
      );
      const workspace = diskWorkspace(root, link, session.doc);
      try {
        await connect(link, session.seq, root, channel);
        session.connecting();
        await Promise.race([
          caughtUp,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("offline")), 60_000),
          ),
        ]);
        if (active?.root === root) return;
        const meta = metaMap(session.doc);
        const info = await parseLink(link);
        if (!sameProject(session.doc, info.projectId)) {
          throw new Error("X01");
        }
        if (!saved) known = knownFor(known, session.doc);
        const owner = () =>
          ownsProject(session.doc, info.projectId, library.addedHere);
        nameFrom(session.doc, root, owner());
        noteWhoIsIn(session.doc, root);
        notePlace(session.doc, root);
        if (cloudCarries(session.doc, root)) {
          // The cloud app brings its files; they're synced live when it's
          // opened.
          log.info("Background sync left to the cloud app", { root });
          return;
        }
        if (
          name &&
          !isPlaceholderName(name) &&
          isPlaceholderName(meta.get("name"))
        ) {
          meta.set("name", name);
        }
        if (firstOpens().includes(root)) {
          setFirstOpens(firstOpens().filter((r) => r !== root));
          meta.set("owner", deviceId());
          await moveAnnotationsIntoShared(
            session.doc,
            root,
            await takeLocalAnnotations(root),
          ).catch(() => {});
        }
        await workspace.load();
        // A file whose shared copy is a different document (another
        // project's) is never written either way: ProjectSync checks each.
        sync = new ProjectSync(
          session.doc,
          workspace,
          known,
          {
            onError: (message) =>
              log.warn("Background sync", { root, message }),
            owner,
            me: () => ({
              name: useCollabStore.getState().displayName.trim() || "Anonymous",
              color:
                useCollabStore.getState().color ||
                peerColor(session.doc.clientID),
            }),
          },
          useSettingsStore.getState().notSynced[root] ?? [],
        );
        await sync.start();
        await sync.idle();
        // What came onto disk shows: the plan (priority, deadline, tasks) is
        // read again, for the home screen and the Planner.
        void import("@/lib/plan/plan-store").then(
          ({ usePlanStore, projectKey }) =>
            usePlanStore.getState().load(projectKey(root)),
        );
        // A moment for the last changes to reach the relay (what doesn't is
        // kept and sent next time).
        await new Promise((r) => setTimeout(r, 3000));
      } finally {
        sync?.stop();
        workspace.stop();
        unlisten();
        await session.destroy().catch(() => {});
        await disconnect(channel).catch(() => {});
      }
    })
    .finally(() => inBackground.delete(root));
  backgroundQueue = run.catch(() => {});
  inBackground.set(root, run);
  return run;
}

/** What this device knew of a project's files when it last saved; a damaged
 * record is no record (the files are then compared afresh). */
function knownOf(saved: { local: string } | null): Known {
  if (!saved) return {};
  try {
    const known = JSON.parse(saved.local || "{}");
    return known && typeof known === "object" ? (known as Known) : {};
  } catch {
    return {};
  }
}

/**
 * A folder's saved copy of its shared project, if it's this project's: it
 * says so in its own document. One saved under another project (a folder
 * renamed, a new one at an old path) or before copies said whose they are
 * is left unused, and the project is fetched whole instead; what this
 * device knows of its files is kept either way (another project's file ids
 * match nothing here).
 */
function ownSaved<T extends { data: Uint8Array }>(
  saved: T | null,
  projectId: string,
): T | null {
  if (!saved) return null;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, saved.data);
    return metaMap(doc).get("projectId") === projectId ? saved : null;
  } catch {
    return null;
  } finally {
    doc.destroy();
  }
}

/**
 * What this device knew of a project's files, from a saved copy that isn't
 * this project's (a folder that was another project at this path): only
 * what matches this project's files counts. Another project's file ids
 * would read as files deleted by everyone else, and the folder's files
 * were deleted, then replaced with this project's.
 */
function knownFor(known: Known, doc: Y.Doc): Known {
  const files = filesMap(doc);
  return Object.fromEntries(
    Object.entries(known).filter(([fileId]) => files.has(fileId)),
  );
}

/**
 * Whether this computer is the project's owner: the one that shared it,
 * or, for projects shared before that was noted, the one that added it to
 * the library. Exactly one computer, never all of one person's: two
 * putting a file right at once would write it twice over.
 */
function ownsProject(
  doc: Y.Doc,
  projectId: string,
  addedHere: (projectId: string) => boolean | null,
): boolean {
  const owner = metaMap(doc).get("owner");
  if (owner) return owner === deviceId();
  return addedHere(projectId) === true;
}

/**
 * The project's name, from its folder: on the owner's computer the folder's
 * name is the project's (a copy fetched elsewhere once named it "paper",
 * and every computer showed that); elsewhere only a placeholder is named.
 */
function nameFrom(doc: Y.Doc, root: string, owner: boolean) {
  nameFromFolder(doc, root);
  if (!owner) return;
  const folder = root.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const meta = metaMap(doc);
  if (!isPlaceholderName(folder) && meta.get("name") !== folder) {
    meta.set("name", folder);
  }
}

/**
 * Whether another folder on this computer already syncs this project (one
 * is a copy of the other, link and all): only that one is synced.
 */
async function copyOfAnother(projectId: string, root: string) {
  const same = (a: string, b: string) =>
    a.normalize("NFC") === b.normalize("NFC");
  const recorded = useProjectStore.getState().sharedProjects[projectId];
  let owners: Record<string, string> = {};
  try {
    owners = JSON.parse(localStorage.getItem(OWNERS) ?? "{}");
  } catch {
    owners = {};
  }
  for (const other of new Set([recorded, owners[projectId]])) {
    if (!other || same(other, root)) continue;
    const there = await readLink(other).catch(() => null);
    if (there?.projectId === projectId) return true;
  }
  return false;
}

/**
 * The shared copy belongs to this project: it says so (and is marked so if
 * it doesn't yet). A copy that took in another project's changes carries
 * that project's id instead, and is never synced into this folder.
 */
function sameProject(doc: Y.Doc, projectId: string): boolean {
  const meta = metaMap(doc);
  const id = meta.get("projectId");
  if (!id) {
    meta.set("projectId", projectId);
    return true;
  }
  return id === projectId;
}

export function getSharedText(relativePath: string): Y.Text | null {
  return current()?.sync?.textAt(relativePath)?.text ?? null;
}

/** The shared document of the project at `root`, while it's open and synced. */
export function getSharedDoc(root: string): Y.Doc | null {
  const open = current();
  return open && open.root === root ? open.session.doc : null;
}

/**
 * In a shared project's document: name → the color that person uses now.
 * Notes and messages keep the color they were written in; they're drawn in
 * this one instead, so changing your color changes it everywhere.
 */
function peopleMap(doc: Y.Doc) {
  return doc.getMap<string>("people");
}

/**
 * Shared with other people, or only between one's own devices: anyone but
 * you among those who've worked in it says it's shared with people.
 */
/**
 * Where each computer has the project inside a cloud app's folder, by
 * device (see cloud-place), so the computers can tell when the cloud app
 * carries its files to all of them.
 */
function placesMap(doc: Y.Doc) {
  return doc.getMap<{ key: string; at: number }>("places");
}

/** Records where this computer has the project (or that it's in no cloud). */
function notePlace(doc: Y.Doc, root: string) {
  const key = cloudPlace(root);
  const places = placesMap(doc);
  const me = deviceId();
  const was = places.get(me);
  if (!key) {
    if (was) places.delete(me);
    return;
  }
  if (was?.key !== key || Date.now() - was.at > 7 * 24 * 60 * 60 * 1000) {
    places.set(me, { key, at: Date.now() });
  }
}

/**
 * Whether a cloud app carries this project's files to everyone on it: each
 * computer that said where it has it has it at this same place in the
 * cloud, and there are at least as many of those as people on the project
 * (anyone who hasn't said, an older version, counts against it). Then the
 * cloud app is the one route for its files while it's closed: syncing them
 * in the background too wrote them twice, and the cloud app made conflicted
 * copies of what differed.
 */
function cloudCarries(doc: Y.Doc, root: string) {
  const key = cloudPlace(root);
  if (!key) return false;
  const places = [...placesMap(doc).values()];
  if (places.length < 2 || !places.every((p) => p.key === key)) return false;
  return places.length >= Math.max(1, peopleMap(doc).size);
}

function noteWhoIsIn(doc: Y.Doc, root: string) {
  const me = useCollabStore.getState().displayName.trim() || "Anonymous";
  const others = [...peopleMap(doc).keys()].some(
    (name) => name.trim() && name.trim() !== me,
  );
  if (others) markSharedWithPeople(root);
}

let introduceTimer: ReturnType<typeof setTimeout> | null = null;

/** A change to your own entry in the people map; not something to undo. */
const INTRODUCING = Symbol("introducing");

/**
 * Whether to take the color a project already has for your name, or give it
 * yours. A name is a person, so the same name on another computer is you:
 * opening a project, or taking a name it knows, takes that name's color;
 * picking one yourself gives it yours.
 */
export function settleColor(
  known: string | undefined,
  mine: string,
  picked: boolean,
): { use: string; record: boolean } {
  if (!picked && known && PEER_COLORS.includes(known)) {
    return { use: known, record: false };
  }
  return { use: mine, record: Boolean(mine) && known !== mine };
}

function myName() {
  // As notes and messages are signed; see currentAuthor.
  return useCollabStore.getState().displayName.trim() || "Me";
}

/** Shows your color on your cursor, for the others. */
function showColor(color: string) {
  const awareness = getCollabAwareness();
  const user = awareness?.getLocalState()?.user;
  if (awareness && user) {
    awareness.setLocalStateField("user", {
      ...user,
      color,
      colorLight: `${color}33`,
    });
  }
}

/**
 * Settles your name's color in the open shared project: `picked` when you
 * just chose it.
 */
function introduce(picked = false) {
  if (!active?.sync) return;
  const { color } = useCollabStore.getState();
  const name = myName();
  const people = peopleMap(active.session.doc);
  const { use, record } = settleColor(people.get(name), color, picked);
  if (use !== color) {
    useCollabStore.setState({ color: use });
    showColor(use);
  }
  if (record) {
    active.session.doc.transact(() => people.set(name, use), INTRODUCING);
  }
}

/**
 * The color to draw `name` in: theirs as it is now, or `fallback` (what was
 * stored with what they wrote) if it isn't known.
 */
export function colorOf(name: string, fallback: string) {
  const { displayName, color } = useCollabStore.getState();
  if (color && name === (displayName.trim() || "Me")) return color;
  const open = current();
  return (open && peopleMap(open.session.doc).get(name)) || fallback;
}

/** `colorOf`, redrawing whenever someone's color changes. */
export function useColorOf() {
  useCollabStore((s) => s.peopleVersion);
  useCollabStore((s) => s.color);
  useCollabStore((s) => s.displayName);
  return colorOf;
}

export function getCollabAwareness(): Awareness | null {
  return current()?.session.awareness ?? null;
}

/** One per file for the session, so undo history survives switching files. */
export function getSharedUndoManager(
  relativePath: string,
): Y.UndoManager | null {
  const open = current();
  const shared = open?.sync?.textAt(relativePath);
  if (!open || !shared) return null;
  let manager = open.undoManagers.get(shared.fileId);
  if (!manager) {
    manager = fileUndoManager(open.session.doc, shared.text, shared.fileId);
    open.undoManagers.set(shared.fileId, manager);
  }
  return manager;
}

function describeError(code: string) {
  switch (code) {
    case "quota":
      return "This shared project has reached its 100 MB limit.";
    case "too-large":
      return "A file is too large to share (25 MB at most).";
    case "gone":
      return "This shared project no longer exists.";
    case "outdated":
      return "This shared project needs a newer version of Latex4All. Update to keep syncing.";
    case "chat-too-large":
      return "That message is too large to send.";
    case "chat-quota":
      return "The chat can't take more messages right now.";
    default:
      return code;
  }
}

/** Points the user to text two people changed at once. */
function showConflicts(
  found: Array<{ path: string; from: number }>,
  message = found.length === 1
    ? "You and someone else edited the same text."
    : `You and someone else edited the same text in ${found.length} places.`,
) {
  useSettingsStore.getState().setShowAnnotations(true);
  const [first] = found;
  toast.warning(message, {
    duration: 10_000,
    action: {
      label: "Show",
      onClick: () => {
        const documents = useDocumentStore.getState();
        if (documents.activeFileId !== first.path) {
          documents.setActiveFile(first.path);
        }
        documents.requestJumpToPosition(first.from);
      },
    },
  });
}

function announce(warning: SyncWarning) {
  if (warning.level === "error") toast.error(warning.text);
  else toast.warning(warning.text);
}

/** Keeps a problem on show in the Shared button, and says so once. */
function warnAbout(message: string) {
  log.warn("Sync problem", { message });
  const warning = warningForError(message);
  if (!warning) return;
  const { warnings } = useCollabStore.getState();
  if (warnings.some((w) => w.id === warning.id)) return;
  useCollabStore.setState({ warnings: [...warnings, warning] });
  announce(warning);
}

/** A problem by its code alone (see sync-warnings). */
function warnAboutCode(code: string) {
  const warning = warningForPeerProblem(code);
  const { warnings } = useCollabStore.getState();
  if (warnings.some((w) => w.id === warning.id)) return;
  log.warn("Sync problem", { code });
  useCollabStore.setState({ warnings: [...warnings, warning] });
  announce(warning);
}

/** Peer-to-peer problems as they stand: new ones shown, gone ones cleared. */
function applyPeerProblems(codes: string[]) {
  const { warnings } = useCollabStore.getState();
  const fresh = codes.map(warningForPeerProblem);
  for (const warning of fresh) {
    if (!warnings.some((w) => w.id === warning.id)) {
      log.warn("Sync problem", { code: warning.code });
      announce(warning);
    }
  }
  useCollabStore.setState({
    warnings: [...warnings.filter((w) => !w.id.startsWith("peer:")), ...fresh],
  });
}

/** The relay's figures: warns as the project or the relay fills up. */
function applyUsage(usage: Usage) {
  const { warnings } = useCollabStore.getState();
  const fresh = usageWarnings(usage);
  for (const warning of fresh) {
    if (!warnings.some((w) => w.id === warning.id)) announce(warning);
  }
  useCollabStore.setState({
    usage,
    warnings: [
      ...warnings.filter((w) => !USAGE_WARNING_IDS.includes(w.id)),
      ...fresh,
    ],
  });
}

const shownErrors = new Set<string>();
function reportError(message: string) {
  log.warn("Sync problem", { message });
  if (shownErrors.has(message)) return;
  shownErrors.add(message);
  toast.error(message);
}

export const useCollabStore = create<CollabState>()(
  persist(
    (set, get) => {
      function bumpRevision() {
        set((s) => ({ revision: s.revision + 1 }));
      }

      function trackPeople(target: Active) {
        const people = peopleMap(target.session.doc);
        const changed = (event: Y.YMapEvent<string>) => {
          if (active !== target) return;
          set((s) => ({ peopleVersion: s.peopleVersion + 1 }));
          // You, on another computer, picked another color.
          if (!event.transaction.local && event.keysChanged.has(myName())) {
            introduce();
          }
        };
        people.observe(changed);
        target.cleanup.push(() => people.unobserve(changed));
        introduce();
      }

      function trackPresence(target: Active) {
        const { awareness, doc } = target.session;
        const color = get().color || peerColor(doc.clientID);
        awareness.setLocalState({
          user: {
            name: get().displayName.trim() || "Anonymous",
            color,
            colorLight: `${color}33`,
          },
          file: useDocumentStore.getState().activeFileId || null,
        });
        const refresh = () => {
          if (active !== target) return;
          const peers: CollabPeer[] = [];
          awareness.getStates().forEach((state, clientId) => {
            if (clientId === doc.clientID || !state.user) return;
            peers.push({
              clientId,
              name: state.user.name ?? "Anonymous",
              color: state.user.color ?? peerColor(clientId),
              file: state.file ?? null,
            });
          });
          set({ peers });
        };
        awareness.on("change", refresh);
        target.cleanup.push(() => awareness.off("change", refresh));
        target.cleanup.push(
          useDocumentStore.subscribe((state, prev) => {
            if (state.activeFileId !== prev.activeFileId) {
              awareness.setLocalStateField("file", state.activeFileId || null);
            }
          }),
        );
      }

      /** Snapshots history once others' changes have been saved to disk. */
      function recordCollaboratorChanges(target: Active) {
        const timer = setTimeout(async () => {
          if (active !== target) return;
          try {
            await useDocumentStore.getState().saveAllFiles();
            await useHistoryStore
              .getState()
              .createSnapshot(target.root, "Changes from collaborators");
          } catch (err) {
            log.warn("Couldn't snapshot history", { error: String(err) });
          }
        }, HISTORY_DELAY_MS);
        target.cleanup.push(() => clearTimeout(timer));
      }

      async function open(root: string, info: LinkInfo) {
        // A background sync of it finishes first: never two on one folder.
        await inBackground.get(root)?.catch(() => {});
        const kept = await loadDoc(root).catch(() => null);
        // Only this project's saved copy is used (see ownSaved).
        const saved = ownSaved(kept, info.projectId);
        let known: Known = knownOf(kept);
        let buffered: SyncEvent[] | null = [];
        // The relay's copy, in full, the first time it's been sent.
        let caughtUp: (() => void) | null = null;
        const firstCatchUp = new Promise<void>((resolve) => {
          caughtUp = resolve;
        });

        const target: Active = {
          root,
          info,
          session: null as unknown as SharedSession,
          sync: null,
          undoManagers: new Map(),
          cleanup: [],
        };
        target.session = new SharedSession(
          {
            publish: (update) => {
              publish(update).catch((err) => warnAbout(String(err)));
              noteChangedSoon(info.projectId);
            },
            awareness: (data) => {
              sendAwareness(data).catch(() => {});
            },
            compact: (upTo, snapshot, blobs) => {
              compact(upTo, snapshot, blobs).catch(() => {});
            },
            peers: (ids) => {
              p2pPeers(ids).catch(() => {});
            },
            save: (seq, local, state) =>
              saveDoc(root, seq, local, state).catch((err) => {
                warnAbout(
                  "Couldn't save this project's sync progress on this computer. Check there's free disk space.",
                );
                throw err;
              }),
          },
          {
            local: () => target.sync?.knownFiles() ?? known,
            onStatus: (status) => {
              if (active === target) set({ status });
            },
            onPeerStatus: (peerStatus) => {
              if (active !== target) return;
              set({ peerStatus });
              applyPeerProblems(peerStatus.problems ?? []);
            },
            onCaughtUp: (changed) => {
              caughtUp?.();
              caughtUp = null;
              if (changed) recordCollaboratorChanges(target);
            },
            onConcurrentEdits: (base, mine, theirs) => {
              const { doc } = target.session;
              const found = settleConcurrentEdits(doc, base, mine, theirs, {
                name: get().displayName.trim() || "Anonymous",
                color: get().color || peerColor(doc.clientID),
              });
              if (found.length > 0 && active === target) {
                showConflicts(found);
              }
            },
            onError: (code) => {
              if (code.startsWith("chat-")) {
                useChatStore.getState().markFailed();
                reportError(describeError(code));
              } else {
                warnAbout(code);
              }
            },
          },
        );
        const { session } = target;
        if (saved) session.load(saved.seq, saved.data);
        active = target;
        useConnection.getState().reset(info.link);
        set({
          status: "syncing",
          link: info.link,
          shortLink: info.short,
          peers: [],
          warnings: [],
          usage: null,
          peerStatus: null,
        });

        const chat = useChatStore.getState();
        chat.reset();
        loadChat(root)
          .then((list) => {
            if (active === target) useChatStore.getState().loadHistory(list);
          })
          .catch((err) =>
            log.warn("Couldn't read the chat", { error: String(err) }),
          );
        target.cleanup.push(
          await listenForSyncEvents((event) => {
            if (active === target) useConnection.getState().record(event);
            // Chat has nothing to do with the document; it's shown as it comes.
            if (event.type === "chat") {
              useChatStore.getState().receive(event);
              return;
            }
            if (event.type === "usage") {
              if (active === target) applyUsage(event);
              return;
            }
            if (event.type === "caughtUp") {
              useChatStore.getState().setDays(event.chatDays);
            }
            if (buffered) buffered.push(event);
            else session.handle(event);
          }),
        );
        // A restore point from before anything of anyone else's lands here.
        await useHistoryStore
          .getState()
          .createSnapshot(root, "Before syncing with collaborators")
          .catch(() => null);

        // Connected before the folder is settled, so local changes found
        // there have somewhere to go; what the relay sends waits until then,
        // so an edit made while the app was closed isn't mistaken for stale.
        if (!saved) {
          // No record of this project on this computer (its folder synced
          // from another one, or kept from before records moved out of the
          // project): the shared copy comes first, then the folder is
          // compared with it. Compared with nothing, every file looked new
          // here, and came back from the relay as a "(2)" copy.
          for (const event of buffered.splice(0)) session.handle(event);
          buffered = null;
        }
        await connect(info.link, session.seq, root);
        session.connecting();
        if (!saved) {
          // Offline, it waits (shown as syncing) rather than guess.
          await firstCatchUp;
          if (active !== target) return;
        }
        if (!sameProject(session.doc, info.projectId)) {
          warnAboutCode("X01");
          return;
        }
        // A saved copy that wasn't this project's: only what this device
        // knew of this project's files counts (see knownFor).
        if (!saved) known = knownFor(known, session.doc);
        const library = await import("@/stores/library-store");
        if (active !== target) return;
        const owner = () =>
          ownsProject(session.doc, info.projectId, library.addedHere);
        // A file whose shared copy is a different document (another
        // project's) is never written either way: ProjectSync checks each,
        // and the owner's copy is put back in the shared one.
        nameFrom(session.doc, root, owner());
        noteWhoIsIn(session.doc, root);
        notePlace(session.doc, root);
        const notSynced = () =>
          useSettingsStore.getState().notSynced[root] ?? [];
        target.sync = new ProjectSync(
          session.doc,
          documentStoreWorkspace(root, info.link, session.doc),
          known,
          {
            onLayoutChanged: bumpRevision,
            onError: warnAbout,
            owner,
            me: () => ({
              name: get().displayName.trim() || "Anonymous",
              color: get().color || peerColor(session.doc.clientID),
            }),
            onDifferences: (found) => {
              if (active !== target) return;
              const files = new Set(found.map((f) => f.path)).size;
              showConflicts(
                found,
                files === 1
                  ? `Your copy of ${found[0].path} differs from the shared one. The differences are marked as notes in it.`
                  : `Your copies of ${files} files differ from the shared ones. The differences are marked as notes in them.`,
              );
            },
            onSynced: (path) => {
              const { warnings } = useCollabStore.getState();
              const ids = [`share:${path}`, `get:${path}`, `file:${path}`];
              if (warnings.some((w) => ids.includes(w.id))) {
                useCollabStore.setState({
                  warnings: warnings.filter((w) => !ids.includes(w.id)),
                });
              }
            },
          },
          notSynced(),
        );
        target.cleanup.push(
          useSettingsStore.subscribe((state, prev) => {
            if (state.notSynced[root] !== prev.notSynced[root]) {
              target.sync?.setNotSynced(notSynced());
            }
          }),
        );
        await target.sync.start();
        if (active !== target) return;
        // Once everything's in: copies made by mistake that are identical to
        // their file go (earlier versions made some).
        void target.sync
          .idle()
          .then(() =>
            active === target ? target.sync?.dropIdenticalCopies() : [],
          )
          .then((removed) => {
            if (removed?.length) {
              log.info("Removed identical copies", { removed });
            }
          })
          .catch(() => {});
        for (const event of buffered?.splice(0) ?? []) session.handle(event);
        buffered = null;
        if (firstOpens().includes(root)) {
          setFirstOpens(firstOpens().filter((r) => r !== root));
          metaMap(session.doc).set("owner", deviceId());
          await moveAnnotationsIntoShared(
            session.doc,
            root,
            await takeLocalAnnotations(root),
          ).catch((err) =>
            log.warn("Couldn't move annotations", { error: String(err) }),
          );
        }
        openOnLastTex(target);
        trackLastTex(target);
        trackPresence(target);
        trackPeople(target);
        bumpRevision();
      }

      async function close() {
        const current = active;
        if (!current) return;
        active = null;
        current.sync?.stop();
        for (const fn of current.cleanup.splice(0)) fn();
        // Goodbye (and a save) first, then drop the connection.
        await current.session.destroy().catch((err) =>
          log.warn("Couldn't save the shared document", {
            error: String(err),
          }),
        );
        await disconnect().catch(() => {});
        useConnection.getState().reset(null);
        useChatStore.getState().reset();
        set((s) => ({
          status: "none",
          link: null,
          shortLink: null,
          peers: [],
          warnings: [],
          usage: null,
          peerStatus: null,
          revision: s.revision + 1,
        }));
      }

      openShared = open;
      closeShared = close;

      return {
        status: "none",
        link: null,
        shortLink: null,
        peers: [],
        displayName: "",
        color: "",
        revision: 0,
        peopleVersion: 0,
        progress: null,
        warnings: [],
        usage: null,
        peerStatus: null,

        setColor: (color) => {
          set({ color });
          showColor(color);
          introduce(true);
        },

        setDisplayName: (name) => {
          set({ displayName: name });
          // Once they've stopped typing it.
          if (introduceTimer) clearTimeout(introduceTimer);
          introduceTimer = setTimeout(() => introduce(), 1500);
          const awareness = getCollabAwareness();
          const user = awareness?.getLocalState()?.user;
          if (awareness && user) {
            awareness.setLocalStateField("user", {
              ...user,
              name: name.trim() || "Anonymous",
            });
          }
        },

        share: async () => {
          const root = useDocumentStore.getState().projectRoot;
          if (!root || active || get().progress) return;
          set({ progress: "Sharing…" });
          try {
            await useDocumentStore.getState().saveAllFiles();
            const annotations = await takeLocalAnnotations(root);
            const info = await parseLink(await createSharedProject());
            await writeLink(root, info.link);
            markSharedWithPeople(root);
            useProjectStore
              .getState()
              .rememberSharedProject(info.projectId, root);
            await inSequence(() => open(root, info));
            const doc = getSharedDoc(root);
            if (doc) {
              metaMap(doc).set("owner", deviceId());
              await moveAnnotationsIntoShared(doc, root, annotations);
            }
          } finally {
            set({ progress: null });
          }
        },

        join: async (text, { destParent, into, chooseFiles } = {}) => {
          if (get().progress) return;
          const info = await parseLink(text);
          const projects = useProjectStore.getState();
          if (into) {
            // Already this project (its folder came by Dropbox or similar,
            // link and all): it's opened, not joined again.
            const there = await readLink(into).catch(() => null);
            if (there?.projectId === info.projectId) {
              projects.rememberSharedProject(info.projectId, into);
              await useDocumentStore.getState().openProject(into);
              projects.addRecentProject(into);
              return;
            }
            if (there) {
              throw new Error(
                "This folder is already shared as another project. Choose another folder.",
              );
            }
          }
          const existing = projects.sharedProjects[info.projectId];
          if (existing) {
            const there = await readLink(existing).catch(() => null);
            if (there?.projectId === info.projectId) {
              await useDocumentStore.getState().openProject(existing);
              projects.addRecentProject(existing);
              return;
            }
            projects.forgetSharedProject(info.projectId);
          }

          set({ progress: "Downloading…" });
          let path = "";
          try {
            await inSequence(close);
            // Fetch the project into memory first, to learn its name.
            let resolve = () => {};
            let reject: (err: Error) => void = () => {};
            const caughtUp = new Promise<void>((res, rej) => {
              resolve = res;
              reject = rej;
            });
            const session = new SharedSession(
              {
                publish: () => {},
                awareness: () => {},
                compact: () => {},
                save: async () => {},
              },
              {
                local: () => ({}),
                onCaughtUp: () => resolve(),
                onError: (code) => {
                  if (code === "gone") reject(new Error(describeError("gone")));
                },
              },
            );
            const unlisten = await listenForSyncEvents((e) =>
              session.handle(e),
            );
            const timeout = setTimeout(
              () =>
                reject(
                  new Error(
                    "Couldn't reach the shared project. Check your connection.",
                  ),
                ),
              JOIN_TIMEOUT_MS,
            );
            try {
              await connect(info.link, 0, null);
              await caughtUp;
              clearTimeout(timeout);
              // A folder with none of the project's files isn't a copy of it,
              // and joining would share everything in it with everyone.
              if (into) {
                const shared = new Set(layout(session.doc).keys());
                const mine = (await scanProjectFolder(into)).files;
                if (
                  shared.size > 0 &&
                  !mine.some((f) => shared.has(f.relativePath))
                ) {
                  throw new Error(
                    "This folder has none of the project's files. Choose the project's own folder, or join into a new one.",
                  );
                }
              }
              // Nothing is on disk yet: what's left out is never downloaded.
              let notSynced: string[] = [];
              if (chooseFiles) {
                // The folder's own files too, or those only there would be
                // shared with everyone without a say.
                const paths = new Set(layout(session.doc).keys());
                if (into) {
                  for (const f of (await scanProjectFolder(into)).files) {
                    paths.add(f.relativePath);
                  }
                }
                set({ progress: "Choosing files…" });
                const chosen = await chooseFiles([...paths]);
                if (chosen === null) return;
                notSynced = chosen;
                set({ progress: "Downloading…" });
              }
              const name = metaMap(session.doc).get("name") || "Shared project";
              // Into a folder of your own, its files are compared with the
              // shared ones as they're opened: the same stay, others differ.
              path =
                into ??
                (await createProjectFolder(
                  destParent ?? (await defaultProjectFolder()),
                  name,
                ));
              if (notSynced.length) {
                useSettingsStore.getState().setNotSynced(path, notSynced);
              }
              await writeLink(path, info.link);
              await saveDoc(
                path,
                session.seq,
                "{}",
                Y.encodeStateAsUpdate(session.doc),
              );
              projects.rememberSharedProject(info.projectId, path);
            } finally {
              clearTimeout(timeout);
              unlisten();
              await disconnect().catch(() => {});
              session.doc.destroy();
            }
          } finally {
            set({ progress: null });
          }
          markSharedWithPeople(path);
          // Opening it connects again and writes every file into the folder.
          await useDocumentStore.getState().openProject(path);
          projects.addRecentProject(path);
        },

        stopSyncing: async () => {
          const current = active;
          if (!current) return;
          void import("@/stores/library-store").then((m) =>
            m.leftOnThisDevice(current.info.projectId),
          );
          await moveAnnotationsOutOfShared(
            current.session.doc,
            current.root,
          ).catch((err) =>
            log.warn("Couldn't keep annotations", { error: String(err) }),
          );
          await inSequence(close);
          await removeLink(current.root);
          useProjectStore
            .getState()
            .forgetSharedProject(current.info.projectId);
        },
      };
    },
    {
      name: "latex4all-collab",
      partialize: (state) => ({
        displayName: state.displayName,
        color: state.color,
      }),
      onRehydrateStorage: () => (state) => {
        if (state && !PEER_COLORS.includes(state.color)) {
          const color =
            PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];
          useCollabStore.setState({ color });
        }
        if (state && !state.displayName) {
          defaultCollabName()
            .then((name) => {
              if (name && !useCollabStore.getState().displayName) {
                useCollabStore.setState({ displayName: name });
              }
            })
            .catch(() => {});
        }
      },
    },
  ),
);

// A shared project saves after everyone pauses (document-store.ts).
useCollabStore.subscribe((state, prev) => {
  if (!!state.link !== !!prev.link) setSharedSaving(!!state.link);
});
