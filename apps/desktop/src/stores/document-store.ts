import { create, type StoreApi } from "zustand";
import { IS_IPAD } from "@/lib/platform";
import { invoke } from "@tauri-apps/api/core";
import {
  scanProjectFolder,
  readTexFileContent,
  writeTexFileContent,
  readImageAsDataUrl,
  createFileOnDisk,
  copyFileToProject,
  deleteFileFromDisk,
  deleteFolderFromDisk,
  renameFileOnDisk,
  getUniqueTargetName,
  createDirectory,
  join,
  LARGE_FILE_THRESHOLD,
  type ProjectFileType,
} from "@/lib/tauri/fs";
import { useHistoryStore } from "@/stores/history-store";
import { useClaudeChatStore } from "@/stores/claude-chat-store";
import { clearDocCache } from "@/lib/mupdf/pdf-doc-cache";
import { clearScrollPositionCache } from "@/components/workspace/preview/pdf-viewer";
import { clearZoomCache } from "@/components/workspace/preview/pdf-preview";
import { clearEditorStateCache } from "@/components/workspace/editor/editor-state-cache";
import { useProjectStore } from "@/stores/project-store";
import { loadDoc, saveDoc } from "@/lib/tauri/collab";
import { toast } from "sonner";
import {
  hasOtherWindows,
  openElsewhere,
  setProjectHere,
} from "@/lib/window-projects";
import { createLogger } from "@/lib/debug/logger";
import { onFlush } from "@/lib/flush";
import { mergeText } from "@/lib/text-merge";

const log = createLogger("document");
const PROJECT_RENAME_LOCK_RETRY_DELAYS_MS = [150, 300, 600, 1000];

export interface ProjectFile {
  id: string; // relativePath is the id
  name: string;
  relativePath: string;
  absolutePath: string;
  type: ProjectFileType;
  content?: string;
  dataUrl?: string;
  isDirty: boolean;
  /** The text as last read from or saved to disk, to tell what someone else
   *  (Claude, another editor) changed there from unsaved edits here. */
  diskContent?: string;
  /** File size in bytes (from stat). Used to skip auto-loading large files. */
  fileSize?: number;
  /** Couldn't be read from disk: never saved, so it can't be written over. */
  unreadable?: boolean;
}

/**
 * `file` once its copy on disk reads `disk`: whatever changed on disk since
 * it was last read or saved is merged into the unsaved edits here, so
 * neither side's changes are lost.
 */
export function withDiskContent(file: ProjectFile, disk: string): ProjectFile {
  if (file.diskContent === disk && file.content !== undefined) return file;
  if (
    !file.isDirty ||
    file.content === undefined ||
    file.diskContent === undefined
  ) {
    return { ...file, content: disk, diskContent: disk, isDirty: false };
  }
  const { text } = mergeText(file.diskContent, file.content, disk);
  return { ...file, content: text, diskContent: disk, isDirty: text !== disk };
}

// ── PDF bytes cache (kept outside Zustand to avoid React diffing large buffers) ──
// Keyed by rootFileId. Consumers read via getPdfBytes() / getCurrentPdfBytes().
const _pdfBytesCache = new Map<string, Uint8Array>();
/** Current active PDF root file id (mirrors what Zustand tracks via pdfRevision). */
let _currentPdfRootId: string | null = null;

/** Get PDF bytes for a specific root file id. */
export function getPdfBytes(rootFileId: string): Uint8Array | undefined {
  return _pdfBytesCache.get(rootFileId);
}

/** Get the current active PDF bytes (convenience for components that don't know the rootId). */
export function getCurrentPdfBytes(): Uint8Array | null {
  return _currentPdfRootId
    ? (_pdfBytesCache.get(_currentPdfRootId) ?? null)
    : null;
}

/** Get the root file id for the currently displayed PDF, if any. */
export function getCurrentPdfRootId(): string | null {
  return _currentPdfRootId;
}

/** Check if any PDF data exists for the current root. */
export function hasPdfData(): boolean {
  return _currentPdfRootId != null && _pdfBytesCache.has(_currentPdfRootId);
}

export function clearPdfBytesCache() {
  _pdfBytesCache.clear();
  _currentPdfRootId = null;
}

interface DocumentState {
  projectRoot: string | null;
  files: ProjectFile[];
  folders: string[];
  activeFileId: string;
  cursorPosition: number;
  selectionRange: { start: number; end: number } | null;
  jumpToPosition: number | null;
  isThreadOpen: boolean;
  /** Bumped whenever PDF bytes change — triggers re-render without storing bytes in state. */
  pdfRevision: number;
  compileError: string | null;
  isCompiling: boolean;
  /** When true, a recompile will be triggered after the current compile finishes. */
  pendingRecompile: boolean;
  isSaving: boolean;
  initialized: boolean;
  /** Incremented on every file content change; used to skip no-op recompiles. */
  contentGeneration: number;
  /** Per-root-file cache: rootFileId → compile error message. */
  compileErrorCache: Map<string, string>;
  /** Per-root-file: rootFileId → contentGeneration at last successful compile. */
  lastCompiledGenerations: Map<string, number>;

  openProject: (rootPath: string) => Promise<void>;
  renameProject: (newName: string) => Promise<void>;
  /** Moves the open project's folder into `destinationParent`. */
  moveProject: (destinationParent: string) => Promise<void>;
  closeProject: () => void;
  setActiveFile: (id: string) => void;
  addFile: (file: Omit<ProjectFile, "id" | "isDirty">) => string;
  deleteFile: (id: string) => void;
  deleteFolder: (folderPath: string) => Promise<void>;
  renameFile: (id: string, name: string) => void;
  updateFileContent: (id: string, content: string) => void;
  updateImageDataUrl: (id: string, dataUrl: string) => void;
  setCursorPosition: (position: number) => void;
  setSelectionRange: (range: { start: number; end: number } | null) => void;
  requestJumpToPosition: (position: number) => void;
  clearJumpRequest: () => void;
  setThreadOpen: (open: boolean) => void;
  setPdfData: (data: Uint8Array | null, rootFileId?: string) => void;
  setCompileError: (error: string | null, rootFileId?: string) => void;
  setIsCompiling: (isCompiling: boolean) => void;
  setPendingRecompile: (pending: boolean) => void;
  setIsSaving: (isSaving: boolean) => void;
  insertAtCursor: (text: string) => void;
  replaceSelection: (start: number, end: number, text: string) => void;
  findAndReplace: (find: string, replace: string) => boolean;
  setInitialized: () => void;
  saveFile: (id: string) => Promise<void>;
  saveAllFiles: () => Promise<void>;
  saveCurrentFile: () => Promise<void>;
  createNewFile: (
    name: string,
    type: "tex" | "image",
    folder?: string,
  ) => Promise<void>;
  createFolder: (name: string, parentFolder?: string) => Promise<void>;
  importFiles: (
    sourcePaths: string[],
    targetFolder?: string,
  ) => Promise<string[]>;
  moveFile: (fileId: string, targetFolder: string | null) => Promise<void>;
  moveFolder: (
    folderPath: string,
    targetFolder: string | null,
  ) => Promise<void>;
  reloadFile: (relativePath: string) => Promise<void>;
  refreshFiles: () => Promise<void>;
  /** Load content for a file that was skipped during project open (large file). */
  loadFileContent: (id: string) => Promise<void>;

  get fileName(): string;
  get content(): string;
  setFileName: (name: string) => void;
  setContent: (content: string) => void;
}

function getActiveFile(state: { files: ProjectFile[]; activeFileId: string }) {
  return state.files.find((f) => f.id === state.activeFileId);
}

/**
 * Resolve the root .tex file for compilation.
 *
 * Priority order:
 * 1. `% !TEX root = <file>` magic comment in the first 20 lines of the active file
 * 2. The file itself, if it contains `\documentclass`
 * 3. `main.tex` or `document.tex` that contains `\documentclass`
 * 4. Any other .tex file in the project that contains `\documentclass`
 * 5. Fallback: the active file itself
 */
export function resolveTexRoot(fileId: string, files: ProjectFile[]): string {
  const file = files.find((f) => f.id === fileId);
  if (!file || file.type !== "tex" || !file.content) return fileId;

  // 1. Check for % !TEX root magic comment
  const lines = file.content.split("\n").slice(0, 20);
  for (const line of lines) {
    const match = line.match(/^%\s*!TEX\s+root\s*=\s*(.+)/i);
    if (match) {
      const rootPath = match[1].trim();
      const target =
        files.find((f) => f.relativePath === rootPath) ??
        files.find((f) => f.name === rootPath);
      if (target) return target.id;
    }
  }

  // 2. If the current file contains \documentclass, it is a root file
  if (/\\documentclass[\s{[]/.test(file.content)) {
    return fileId;
  }

  // 3. Look for main.tex or document.tex with \documentclass
  const wellKnown = files.find(
    (f) =>
      (f.name === "main.tex" || f.name === "document.tex") &&
      f.type === "tex" &&
      f.content &&
      /\\documentclass[\s{[]/.test(f.content),
  );
  if (wellKnown) return wellKnown.id;

  // 4. Any .tex file with \documentclass
  const anyRoot = files.find(
    (f) =>
      f.type === "tex" &&
      f.id !== fileId &&
      f.content &&
      /\\documentclass[\s{[]/.test(f.content),
  );
  if (anyRoot) return anyRoot.id;

  // 5. Fallback: the active file itself
  return fileId;
}

/** Re-key the external PDF bytes cache when a file is renamed/moved. */
function migratePdfBytesKey(oldKey: string, newKey: string) {
  if (!_pdfBytesCache.has(oldKey)) return;
  const bytes = _pdfBytesCache.get(oldKey)!;
  _pdfBytesCache.delete(oldKey);
  _pdfBytesCache.set(newKey, bytes);
  if (_currentPdfRootId === oldKey) _currentPdfRootId = newKey;
}

/** Re-key a Map entry when a file is renamed/moved. */
function migrateCacheKey<V>(
  map: Map<string, V>,
  oldKey: string,
  newKey: string,
): Map<string, V> {
  if (!map.has(oldKey)) return map;
  const copy = new Map(map);
  const val = copy.get(oldKey)!;
  copy.delete(oldKey);
  copy.set(newKey, val);
  return copy;
}

function normalizeProjectRoot(rootPath: string): string {
  return rootPath.replace(/[\\/]+$/, "");
}

function splitProjectRoot(rootPath: string): {
  parentPath: string;
  folderName: string;
  separator: string;
} {
  const normalized = normalizeProjectRoot(rootPath);
  const lastSep = Math.max(
    normalized.lastIndexOf("/"),
    normalized.lastIndexOf("\\"),
  );
  if (lastSep < 0) {
    throw new Error("Project path has no parent folder");
  }

  const separator = normalized[lastSep];
  return {
    parentPath: lastSep === 0 ? separator : normalized.slice(0, lastSep),
    folderName: normalized.slice(lastSep + 1),
    separator,
  };
}

function buildRenamedProjectRoot(rootPath: string, newName: string): string {
  const name = newName.trim();
  if (!name) throw new Error("Project name cannot be empty");
  if (name === "." || name === "..") {
    throw new Error("Project name cannot be . or ..");
  }
  if (/[\\/<>:"|?*]/.test(name) || /[\s.]$/.test(name)) {
    throw new Error("Project name contains characters Windows cannot use");
  }

  const { parentPath, folderName, separator } = splitProjectRoot(rootPath);
  if (name === folderName) return normalizeProjectRoot(rootPath);
  return `${parentPath}${parentPath.endsWith(separator) ? "" : separator}${name}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isWindowsFolderLockError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("os error 32") ||
    message.includes("being used by another process") ||
    message.includes("another program is using") ||
    message.includes("进程无法访问") ||
    message.includes("另一个程序正在使用")
  );
}

function formatProjectRenameError(error: unknown): string {
  if (isWindowsFolderLockError(error)) {
    return [
      "Project folder is still in use.",
      "Close any external PDF viewer, terminal, Python process, or file explorer preview using this project, then try again.",
    ].join(" ");
  }
  return error instanceof Error ? error.message : String(error);
}

async function renameProjectRootWithRetry(
  oldRoot: string,
  newRoot: string,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await renameFileOnDisk(oldRoot, newRoot);
      return;
    } catch (error) {
      const delay = PROJECT_RENAME_LOCK_RETRY_DELAYS_MS[attempt];
      if (!isWindowsFolderLockError(error) || delay == null) {
        throw new Error(formatProjectRenameError(error));
      }
      await sleep(delay);
    }
  }
}

async function waitForCompileToFinish(
  getState: () => DocumentState,
): Promise<void> {
  const started = Date.now();
  while (getState().isCompiling) {
    if (Date.now() - started > 10_000) {
      throw new Error(
        "Compilation is still running. Wait for it to finish before renaming the project.",
      );
    }
    await sleep(200);
  }
}

// Auto-save: debounced save 2 seconds after last content change
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
// Store reference set after creation to avoid TDZ issues
let storeRef: typeof useDocumentStore | null = null;

/** `file` once `written` is on disk; edits made while it was being written stay unsaved. */
function savedAs(file: ProjectFile, written: string): ProjectFile {
  return {
    ...file,
    diskContent: written,
    isDirty: file.content !== written,
  };
}

/**
 * In a shared project, saving waits until everyone has paused for a while:
 * every edit, here or from someone else, starts the wait again. All the
 * computers then save the same text, so a cloud folder (Seafile, Dropbox…)
 * holding the project doesn't see two versions at once.
 */
let autoSaveDelay = 2000;
export function setSharedSaving(shared: boolean) {
  autoSaveDelay = shared ? 10_000 : 2000;
}

function scheduleAutoSave() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    const store = storeRef;
    if (!store) return;
    const state = store.getState();
    const dirtyFiles = state.files.filter(
      (f) => f.isDirty && f.content != null,
    );
    if (dirtyFiles.length > 0) {
      await state.saveAllFiles();
    }
  }, autoSaveDelay);
}

type StoreSet = StoreApi<DocumentState>["setState"];

/**
 * Puts the open project somewhere else on disk — a rename or a move — and
 * opens it again there: everything is saved and settled first, then the paths
 * the app remembers are pointed at the new folder.
 */
/** Told when the open project's folder moves or is renamed. */
const relocationListeners = new Set<
  (oldRoot: string, newRoot: string) => void
>();
export function onProjectRelocated(
  listener: (oldRoot: string, newRoot: string) => void,
) {
  relocationListeners.add(listener);
  return () => relocationListeners.delete(listener);
}
export function projectRelocated(oldRoot: string, newRoot: string) {
  for (const listener of relocationListeners) listener(oldRoot, newRoot);
}

/** Told before the open project's folder moves, and waited for. */
const beforeRelocationListeners = new Set<(oldRoot: string) => Promise<void>>();
export function beforeProjectRelocates(
  listener: (oldRoot: string) => Promise<void>,
) {
  beforeRelocationListeners.add(listener);
  return () => beforeRelocationListeners.delete(listener);
}

async function relocateOpenProject(
  get: () => DocumentState,
  set: StoreSet,
  oldRoot: string,
  newRoot: string,
  moveFolder: (from: string, to: string) => Promise<void>,
) {
  const state = get();
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  await waitForCompileToFinish(get);

  const chatState = useClaudeChatStore.getState();
  const streamingTabs =
    "tabs" in chatState && Array.isArray(chatState.tabs)
      ? chatState.tabs.filter((tab) => tab.isStreaming)
      : [];
  if (streamingTabs.length > 0) {
    await Promise.all(
      streamingTabs.map((tab) =>
        invoke("cancel_claude_execution", { tabId: tab.id }).catch(() => {}),
      ),
    );
    await sleep(250);
  }

  await state.saveAllFiles();
  const dirtyFiles = get().files.filter((f) => f.isDirty && f.content != null);
  if (dirtyFiles.length > 0) {
    throw new Error("Save your changes first.");
  }

  clearPdfBytesCache();
  clearScrollPositionCache();
  clearZoomCache();
  clearEditorStateCache();
  useHistoryStore.getState().reset();
  set((s) => ({
    pdfRevision: s.pdfRevision + 1,
    compileError: null,
    compileErrorCache: new Map(),
    lastCompiledGenerations: new Map(),
  }));
  await clearDocCache();
  await sleep(150);

  // This computer's record of the shared project (what it has of the
  // shared copy, which files it has written) is kept by folder: it goes
  // with the folder. Without it, every file was compared afresh in the new
  // place, and any that differed became a conflict.
  for (const listener of beforeRelocationListeners) {
    await listener(oldRoot).catch(() => {});
  }
  const carried = await loadDoc(oldRoot).catch(() => null);
  // Its history too (kept with the app, by folder).
  const history = await invoke<string>("history_location", {
    projectRoot: oldRoot,
  }).catch(() => null);

  await moveFolder(oldRoot, newRoot);
  if (history) {
    await invoke("history_relocate", {
      from: history,
      projectRoot: newRoot,
    }).catch((err) =>
      log.warn("Couldn't carry the history to the new folder", {
        error: String(err),
      }),
    );
  }
  if (carried) {
    await saveDoc(newRoot, carried.seq, carried.local, carried.data).catch(
      (err) =>
        log.warn("Couldn't carry the sync record to the new folder", {
          error: String(err),
        }),
    );
  }
  try {
    await invoke("migrate_project_sessions", {
      oldProjectPath: oldRoot,
      newProjectPath: newRoot,
    });
  } catch (err) {
    log.warn("Failed to migrate project sessions after moving", {
      oldRoot,
      newRoot,
      error: String(err),
    });
  }
  const projectStore = useProjectStore.getState();
  projectStore.renameRecentProject(oldRoot, newRoot);
  projectStore.setLastProjectFolder(splitProjectRoot(newRoot).parentPath);

  await get().openProject(newRoot);
}

/** Images read into memory when a project opens, at most (bytes). */
const IMAGE_PRELOAD_BYTES = 16 * 1024 * 1024;

/** `fn` over `items`, at most `limit` at a time; results in their order. */
export async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

export const useDocumentStore = create<DocumentState>()((set, get) => ({
  projectRoot: null,
  files: [],
  folders: [],
  activeFileId: "",
  cursorPosition: 0,
  selectionRange: null,
  jumpToPosition: null,
  isThreadOpen: false,
  pdfRevision: 0,
  compileError: null,
  isCompiling: false,
  pendingRecompile: false,
  isSaving: false,
  initialized: false,
  contentGeneration: 0,
  compileErrorCache: new Map(),
  lastCompiledGenerations: new Map(),

  openProject: async (rootPath: string) => {
    // The iPad app doesn't write: a project opens on its list in the
    // Planner (a link, a shared project joined, a task's project…).
    if (IS_IPAD) {
      const { openInPlanner } = await import("@/stores/nav-store");
      openInPlanner(rootPath);
      return;
    }
    // Open in another window: that one comes forward, this one stays.
    if (hasOtherWindows() && (await openElsewhere(rootPath))) {
      toast("This project is open in another window.");
      return;
    }
    log.info(`Opening project: ${rootPath}`);
    await invoke("allow_project_directory", { rootPath });
    const { files: fsFiles, folders: fsFolders } =
      await scanProjectFolder(rootPath);
    // Read several at once (a project with hundreds of files opened slowly,
    // one read after another), in the folder's order.
    let imageBudget = IMAGE_PRELOAD_BYTES;
    const projectFiles: ProjectFile[] = await mapLimited(
      fsFiles,
      8,
      async (f) => {
        const pf: ProjectFile = {
          id: f.relativePath,
          name: f.relativePath.split(/[/\\]/).pop() || f.relativePath,
          relativePath: f.relativePath,
          absolutePath: f.absolutePath,
          type: f.type,
          isDirty: false,
          fileSize: f.fileSize,
        };

        // Load content for text-based files (skip large non-essential files)
        if (
          f.type === "tex" ||
          f.type === "bib" ||
          f.type === "style" ||
          f.type === "other"
        ) {
          const isLargeNonEssential =
            f.type === "other" && f.fileSize > LARGE_FILE_THRESHOLD;
          if (!isLargeNonEssential) {
            try {
              pf.content = await readTexFileContent(f.absolutePath);
              pf.diskContent = pf.content;
            } catch (err) {
              // Shown empty but never saved over (see `unreadable`).
              log.error(`Couldn't read ${f.relativePath}`, {
                error: String(err),
              });
              pf.content = "";
              pf.unreadable = true;
            }
          }
          // Large "other" files: content stays undefined, loaded on-demand via loadFileContent
        }

        // Images kept in memory, up to a total: past it (a project full of
        // figures) they're shown from disk, and read when cropped.
        if (f.type === "image") {
          if (f.fileSize <= LARGE_FILE_THRESHOLD && f.fileSize <= imageBudget) {
            imageBudget -= f.fileSize;
            try {
              pf.dataUrl = await readImageAsDataUrl(f.absolutePath);
            } catch {
              // Image loading failed, that's ok
            }
          }
        }

        // PDF files are loaded on-demand via readFile in InlinePdfContent

        return pf;
      },
    );

    // Find the main tex file
    const mainTex =
      projectFiles.find(
        (f) => f.name === "main.tex" || f.name === "document.tex",
      ) || projectFiles.find((f) => f.type === "tex");

    // The project open until now: its unsaved edits saved before it's left
    // (each to its own file, by its full path).
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    await get().saveAllFiles();
    clearPdfBytesCache();
    setProjectHere(rootPath);
    set({
      projectRoot: rootPath,
      files: projectFiles,
      folders: fsFolders,
      activeFileId: mainTex?.id || projectFiles[0]?.id || "",
      pdfRevision: 0,
      compileError: null,
      compileErrorCache: new Map(),
      lastCompiledGenerations: new Map(),
      initialized: true,
      cursorPosition: 0,
      selectionRange: null,
    });

    // Initialize history system early so snapshots work before the panel is opened
    const historyStore = useHistoryStore.getState();
    historyStore
      .init(rootPath)
      .then(() => historyStore.loadSnapshots(rootPath))
      .catch((err) => {
        log.error("Failed to initialize history", { error: String(err) });
      });
  },

  renameProject: async (newName: string) => {
    const state = get();
    if (!state.projectRoot) throw new Error("No project open");

    const oldRoot = state.projectRoot;
    const newRoot = buildRenamedProjectRoot(oldRoot, newName);
    if (newRoot === normalizeProjectRoot(oldRoot)) return;
    await relocateOpenProject(
      get,
      set,
      oldRoot,
      newRoot,
      renameProjectRootWithRetry,
    );
    projectRelocated(oldRoot, get().projectRoot ?? newRoot);
  },

  moveProject: async (destinationParent: string) => {
    const state = get();
    if (!state.projectRoot) throw new Error("No project open");

    const oldRoot = state.projectRoot;
    const { folderName, separator } = splitProjectRoot(oldRoot);
    const parent = normalizeProjectRoot(destinationParent);
    const newRoot = `${parent}${parent.endsWith(separator) ? "" : separator}${folderName}`;
    if (newRoot === normalizeProjectRoot(oldRoot)) return;
    await relocateOpenProject(get, set, oldRoot, newRoot, (from, to) =>
      invoke("move_project", { oldPath: from, newPath: to }),
    );
    projectRelocated(oldRoot, get().projectRoot ?? newRoot);
  },

  closeProject: () => {
    log.info("Closing project");
    setProjectHere(null);
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    // Unsaved edits go to disk (each to its own file's path) before the
    // project's files are let go of.
    for (const f of get().files) {
      if (f.isDirty && f.content != null && !f.unreadable) {
        void writeTexFileContent(f.absolutePath, f.content).catch((err) =>
          log.error(`Couldn't save ${f.relativePath} on closing`, {
            error: String(err),
          }),
        );
      }
    }
    void clearDocCache();
    clearScrollPositionCache();
    clearZoomCache();
    clearEditorStateCache();
    clearPdfBytesCache();
    set({
      projectRoot: null,
      files: [],
      folders: [],
      activeFileId: "",
      pdfRevision: 0,
      compileError: null,
      compileErrorCache: new Map(),
      lastCompiledGenerations: new Map(),
      initialized: false,
    });
    // Reset chat session so stale messages don't leak into the next project
    useClaudeChatStore.getState().newSession();
  },

  setActiveFile: (id) => {
    const state = get();
    const file = state.files.find((f) => f.id === id);
    if (!file || file.type !== "tex") {
      set({
        activeFileId: id,
        selectionRange: null,
      });
      return;
    }

    const rootId = resolveTexRoot(id, state.files);
    const newPdfRootId = _pdfBytesCache.has(rootId) ? rootId : null;
    const pdfRootChanged = newPdfRootId !== _currentPdfRootId;
    _currentPdfRootId = newPdfRootId;
    const cachedError = state.compileErrorCache.get(rootId) ?? null;
    set((s) => ({
      activeFileId: id,
      selectionRange: null,
      ...(pdfRootChanged ? { pdfRevision: s.pdfRevision + 1 } : {}),
      compileError: cachedError,
    }));
  },

  setSelectionRange: (range) => set({ selectionRange: range }),

  requestJumpToPosition: (position) => set({ jumpToPosition: position }),

  clearJumpRequest: () => set({ jumpToPosition: null }),

  addFile: (file) => {
    const id = file.relativePath;
    set((state) => ({
      files: [...state.files, { ...file, id, isDirty: false }],
      activeFileId: id,
    }));
    return id;
  },

  deleteFile: async (id) => {
    const state = get();
    if (state.files.length <= 1) return;
    const file = state.files.find((f) => f.id === id);
    if (file) {
      try {
        await deleteFileFromDisk(file.absolutePath);
      } catch (e) {
        log.error("Failed to delete file from disk", { error: String(e) });
      }
    }
    const newFiles = state.files.filter((f) => f.id !== id);
    const newActiveId =
      state.activeFileId === id ? newFiles[0].id : state.activeFileId;
    const compileErrorCache = new Map(state.compileErrorCache);
    const lastCompiledGenerations = new Map(state.lastCompiledGenerations);
    _pdfBytesCache.delete(id);
    compileErrorCache.delete(id);
    lastCompiledGenerations.delete(id);
    // If the deleted file was active, show the new active file's cached PDF
    const switchingActive = state.activeFileId === id;
    const newRootId = switchingActive
      ? resolveTexRoot(newActiveId, newFiles)
      : undefined;
    if (switchingActive && newRootId) {
      _currentPdfRootId = _pdfBytesCache.has(newRootId) ? newRootId : null;
    }
    set((s) => ({
      files: newFiles,
      activeFileId: newActiveId,
      compileErrorCache,
      lastCompiledGenerations,
      ...(switchingActive ? { pdfRevision: s.pdfRevision + 1 } : {}),
      ...(switchingActive && newRootId
        ? {
            compileError: compileErrorCache.get(newRootId) ?? null,
          }
        : {}),
    }));
  },

  deleteFolder: async (folderPath) => {
    const state = get();
    if (!state.projectRoot) return;
    const prefix = `${folderPath}/`;
    const filesToRemove = state.files.filter((f) =>
      f.relativePath.startsWith(prefix),
    );
    const remainingFiles = state.files.filter(
      (f) => !f.relativePath.startsWith(prefix),
    );
    // Must keep at least one file
    if (remainingFiles.length === 0) return;

    // Delete folder from disk (recursive)
    try {
      const absPath = await join(state.projectRoot, folderPath);
      await deleteFolderFromDisk(absPath);
    } catch (e) {
      log.error("Failed to delete folder from disk", { error: String(e) });
    }

    // Clean caches
    const compileErrorCache = new Map(state.compileErrorCache);
    const lastCompiledGenerations = new Map(state.lastCompiledGenerations);
    for (const f of filesToRemove) {
      _pdfBytesCache.delete(f.id);
      compileErrorCache.delete(f.id);
      lastCompiledGenerations.delete(f.id);
    }

    const removedIds = new Set(filesToRemove.map((f) => f.id));
    const newActiveId = removedIds.has(state.activeFileId)
      ? remainingFiles[0].id
      : state.activeFileId;
    const switchingActive = newActiveId !== state.activeFileId;
    const newRootId = switchingActive
      ? resolveTexRoot(newActiveId, remainingFiles)
      : undefined;
    if (switchingActive && newRootId) {
      _currentPdfRootId = _pdfBytesCache.has(newRootId) ? newRootId : null;
    }

    // Remove folder from folders list
    const newFolders = state.folders.filter(
      (f) => f !== folderPath && !f.startsWith(prefix),
    ); // include exact match since folders list contains folder paths directly

    set((s) => ({
      files: remainingFiles,
      folders: newFolders,
      activeFileId: newActiveId,
      compileErrorCache,
      lastCompiledGenerations,
      ...(switchingActive ? { pdfRevision: s.pdfRevision + 1 } : {}),
      ...(switchingActive && newRootId
        ? {
            compileError: compileErrorCache.get(newRootId) ?? null,
          }
        : {}),
    }));
  },

  renameFile: async (id, name) => {
    const state = get();
    const file = state.files.find((f) => f.id === id);
    if (!file || !state.projectRoot) return;

    const dir = file.relativePath.includes("/")
      ? file.relativePath.substring(0, file.relativePath.lastIndexOf("/"))
      : "";
    const newRelativePath = dir ? `${dir}/${name}` : name;

    const newAbsPath = await join(state.projectRoot, newRelativePath);
    try {
      await renameFileOnDisk(file.absolutePath, newAbsPath);
    } catch (e) {
      log.error("Failed to rename file on disk", { error: String(e) });
      return;
    }
    migratePdfBytesKey(id, newRelativePath);
    set((s) => {
      const compileErrorCache = migrateCacheKey(
        s.compileErrorCache,
        id,
        newRelativePath,
      );
      const lastCompiledGenerations = migrateCacheKey(
        s.lastCompiledGenerations,
        id,
        newRelativePath,
      );
      const isActive = s.activeFileId === id;
      return {
        files: s.files.map((f) =>
          f.id === id
            ? {
                ...f,
                name,
                relativePath: newRelativePath,
                absolutePath: newAbsPath,
                id: newRelativePath,
              }
            : f,
        ),
        activeFileId: isActive ? newRelativePath : s.activeFileId,
        compileErrorCache,
        lastCompiledGenerations,
      };
    });
  },

  updateFileContent: (id, content) => {
    set((state) => ({
      files: state.files.map((f) =>
        f.id === id ? { ...f, content, isDirty: true } : f,
      ),
      contentGeneration: state.contentGeneration + 1,
    }));
    scheduleAutoSave();
  },

  updateImageDataUrl: (id, dataUrl) => {
    set((state) => ({
      files: state.files.map((f) => (f.id === id ? { ...f, dataUrl } : f)),
    }));
  },

  setThreadOpen: (open) => set({ isThreadOpen: open }),

  setPdfData: (data, rootFileId?) => {
    if (data) {
      const key = rootFileId ?? "__default__";
      _pdfBytesCache.set(key, data);
      _currentPdfRootId = key;
    } else if (rootFileId) {
      _pdfBytesCache.delete(rootFileId);
      if (_currentPdfRootId === rootFileId) _currentPdfRootId = null;
    } else {
      _currentPdfRootId = null;
    }
    if (rootFileId) {
      if (data) {
        const s = get();
        const compileErrorCache = new Map(s.compileErrorCache);
        const lastCompiledGenerations = new Map(s.lastCompiledGenerations);
        compileErrorCache.delete(rootFileId);
        lastCompiledGenerations.set(rootFileId, s.contentGeneration);
        set((prev) => ({
          pdfRevision: prev.pdfRevision + 1,
          compileError: null,
          compileErrorCache,
          lastCompiledGenerations,
        }));
      } else {
        set((prev) => ({
          pdfRevision: prev.pdfRevision + 1,
          compileError: null,
        }));
      }
    } else {
      set((prev) => ({
        pdfRevision: prev.pdfRevision + 1,
        compileError: null,
      }));
    }
  },

  setCompileError: (error, rootFileId?) => {
    if (rootFileId) {
      const compileErrorCache = new Map(get().compileErrorCache);
      if (error) {
        compileErrorCache.set(rootFileId, error);
      } else {
        compileErrorCache.delete(rootFileId);
      }
      set({ compileError: error, compileErrorCache });
    } else {
      set({ compileError: error });
    }
  },

  setIsCompiling: (isCompiling) => set({ isCompiling }),
  setPendingRecompile: (pending) => set({ pendingRecompile: pending }),

  setIsSaving: (isSaving) => set({ isSaving }),

  setCursorPosition: (position) => set({ cursorPosition: position }),

  insertAtCursor: (text) => {
    const state = get();
    const activeFile = getActiveFile(state);
    if (!activeFile || activeFile.type === "image" || activeFile.type === "pdf")
      return;

    const content = activeFile.content ?? "";
    const { cursorPosition } = state;
    const newContent =
      content.slice(0, cursorPosition) + text + content.slice(cursorPosition);

    set({
      files: state.files.map((f) =>
        f.id === activeFile.id
          ? { ...f, content: newContent, isDirty: true }
          : f,
      ),
      cursorPosition: cursorPosition + text.length,
    });
  },

  replaceSelection: (start, end, text) => {
    const state = get();
    const activeFile = getActiveFile(state);
    if (!activeFile || activeFile.type === "image" || activeFile.type === "pdf")
      return;

    const content = activeFile.content ?? "";
    const newContent = content.slice(0, start) + text + content.slice(end);

    set({
      files: state.files.map((f) =>
        f.id === activeFile.id
          ? { ...f, content: newContent, isDirty: true }
          : f,
      ),
      cursorPosition: start + text.length,
    });
  },

  findAndReplace: (find, replace) => {
    const state = get();
    const activeFile = getActiveFile(state);
    if (!activeFile || activeFile.type === "image" || activeFile.type === "pdf")
      return false;

    const content = activeFile.content ?? "";
    if (!content.includes(find)) return false;

    const newContent = content.replace(find, replace);
    set({
      files: state.files.map((f) =>
        f.id === activeFile.id
          ? { ...f, content: newContent, isDirty: true }
          : f,
      ),
    });
    return true;
  },

  setInitialized: () => set({ initialized: true }),

  saveFile: async (id) => {
    const state = get();
    const file = state.files.find((f) => f.id === id);
    if (!file || !file.isDirty || file.content == null || file.unreadable)
      return;

    const written = file.content;
    await writeTexFileContent(file.absolutePath, written);
    // By its path: the project may have changed while it was written.
    set((s) => ({
      files: s.files.map((f) =>
        f.absolutePath === file.absolutePath ? savedAs(f, written) : f,
      ),
    }));
  },

  saveAllFiles: async () => {
    const state = get();
    const dirtyFiles = state.files.filter(
      (f) => f.isDirty && f.content != null && !f.unreadable,
    );
    const results = await Promise.allSettled(
      dirtyFiles.map((f) => writeTexFileContent(f.absolutePath, f.content!)),
    );
    // Only mark successfully saved files as clean
    // By path: the project may have changed while they were written.
    const saved = new Map<string, string>();
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        saved.set(dirtyFiles[i].absolutePath, dirtyFiles[i].content!);
      } else {
        log.error(`Couldn't save ${dirtyFiles[i].relativePath}`, {
          error: String(r.reason),
        });
      }
    });
    if (saved.size > 0) {
      set((s) => ({
        files: s.files.map((f) => {
          const written = saved.get(f.absolutePath);
          return written === undefined ? f : savedAs(f, written);
        }),
      }));
    }
  },

  saveCurrentFile: async () => {
    const state = get();
    await state.saveFile(state.activeFileId);
    // Manual save → immediate snapshot
    if (state.projectRoot) {
      try {
        await useHistoryStore
          .getState()
          .createSnapshot(state.projectRoot, "[manual] Save");
      } catch {
        // Snapshot failure should not break save
      }
    }
  },

  createNewFile: async (name, type, folder) => {
    const state = get();
    if (!state.projectRoot) return;

    const relativePath = folder ? `${folder}/${name}` : name;
    const isTexFile = name.endsWith(".tex") || name.endsWith(".ltx");
    const content = isTexFile
      ? `\\documentclass{article}\n\n\\begin{document}\n\n% Your content here\n\n\\end{document}\n`
      : "";

    const fullPath = await createFileOnDisk(
      state.projectRoot,
      relativePath,
      content,
    );

    set((s) => ({
      files: [
        ...s.files,
        {
          id: relativePath,
          name,
          relativePath,
          absolutePath: fullPath,
          type,
          content: type !== "image" ? content : undefined,
          diskContent: type !== "image" ? content : undefined,
          isDirty: false,
        },
      ],
      activeFileId: relativePath,
    }));
  },

  createFolder: async (name, parentFolder) => {
    const state = get();
    if (!state.projectRoot) return;

    const relativePath = parentFolder ? `${parentFolder}/${name}` : name;
    const absolutePath = await join(state.projectRoot, relativePath);
    await createDirectory(absolutePath);
    set((s) => ({
      folders: [...s.folders, relativePath],
    }));
  },

  importFiles: async (sourcePaths, targetFolder) => {
    const state = get();
    if (!state.projectRoot) return [];

    const importedPaths: string[] = [];
    for (const sourcePath of sourcePaths) {
      // Handle both Unix (/) and Windows (\) path separators
      const fileName = sourcePath.split(/[/\\]/).pop() || sourcePath;
      const targetName = targetFolder
        ? `${targetFolder}/${fileName}`
        : fileName;
      // copyFileToProject returns the actual (possibly deduplicated) relative path
      const actualName = await copyFileToProject(
        state.projectRoot,
        sourcePath,
        targetName,
      );
      importedPaths.push(actualName);
    }
    await state.refreshFiles();
    return importedPaths;
  },

  moveFile: async (fileId, targetFolder) => {
    const state = get();
    const file = state.files.find((f) => f.id === fileId);
    if (!file || !state.projectRoot) return;

    const desiredPath = targetFolder
      ? `${targetFolder}/${file.name}`
      : file.name;
    if (desiredPath === file.relativePath) return;

    // Auto-deduplicate if a file with the same name exists in the target
    const newRelativePath = await getUniqueTargetName(
      state.projectRoot,
      desiredPath,
    );
    const newAbsPath = await join(state.projectRoot, newRelativePath);
    await renameFileOnDisk(file.absolutePath, newAbsPath);

    const newName = newRelativePath.split(/[/\\]/).pop() || file.name;
    migratePdfBytesKey(fileId, newRelativePath);
    set((s) => {
      const compileErrorCache = migrateCacheKey(
        s.compileErrorCache,
        fileId,
        newRelativePath,
      );
      const lastCompiledGenerations = migrateCacheKey(
        s.lastCompiledGenerations,
        fileId,
        newRelativePath,
      );
      return {
        files: s.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                name: newName,
                relativePath: newRelativePath,
                absolutePath: newAbsPath,
                id: newRelativePath,
              }
            : f,
        ),
        activeFileId:
          s.activeFileId === fileId ? newRelativePath : s.activeFileId,
        compileErrorCache,
        lastCompiledGenerations,
      };
    });
  },

  moveFolder: async (folderPath, targetFolder) => {
    const state = get();
    if (!state.projectRoot) return;

    const folderName = folderPath.split(/[/\\]/).pop()!;
    const newFolderPath = targetFolder
      ? `${targetFolder}/${folderName}`
      : folderName;
    if (newFolderPath === folderPath) return;
    // Prevent moving a folder into itself
    if (newFolderPath.startsWith(`${folderPath}/`)) return;

    const oldAbsPath = await join(state.projectRoot, folderPath);
    const newAbsPath = await join(state.projectRoot, newFolderPath);
    await renameFileOnDisk(oldAbsPath, newAbsPath);

    // Reload project to pick up all new paths
    await state.openProject(state.projectRoot);
  },

  reloadFile: async (relativePath) => {
    const state = get();
    const file = state.files.find((f) => f.relativePath === relativePath);
    if (!file) return;

    if (file.type === "tex" || file.type === "bib") {
      const disk = await readTexFileContent(file.absolutePath);
      set((s) => ({
        files: s.files.map((f) =>
          f.id === file.id ? withDiskContent(f, disk) : f,
        ),
        contentGeneration: s.contentGeneration + 1,
      }));
    }
  },

  refreshFiles: async () => {
    const { projectRoot, files } = get();
    if (!projectRoot) return;

    const { files: fsFiles, folders: fsFolders } =
      await scanProjectFolder(projectRoot);
    const existingMap = new Map(files.map((f) => [f.relativePath, f]));
    const diskPaths = new Set(fsFiles.map((f) => f.relativePath));

    // What disk says about files already loaded. It's merged into them as
    // they are once it's all read, since edits can land in the meantime.
    const reread = new Map<string, { fileSize: number; disk?: string }>();
    const added = new Map<string, ProjectFile>();

    for (const fsFile of fsFiles) {
      const existing = existingMap.get(fsFile.relativePath);

      if (existing) {
        let disk: string | undefined;
        if (
          existing.type === "tex" ||
          existing.type === "bib" ||
          existing.type === "style" ||
          existing.type === "other"
        ) {
          const isLargeNonEssential =
            existing.type === "other" && fsFile.fileSize > LARGE_FILE_THRESHOLD;
          // Only reload if it was previously loaded (not a skipped large file)
          if (!isLargeNonEssential || existing.content !== undefined) {
            try {
              disk = await readTexFileContent(existing.absolutePath);
            } catch {
              /* keep previous content */
            }
          }
        }
        reread.set(fsFile.relativePath, { fileSize: fsFile.fileSize, disk });
      } else {
        // New file on disk
        const pf: ProjectFile = {
          id: fsFile.relativePath,
          name: fsFile.relativePath.split(/[/\\]/).pop() || fsFile.relativePath,
          relativePath: fsFile.relativePath,
          absolutePath: fsFile.absolutePath,
          type: fsFile.type,
          isDirty: false,
          fileSize: fsFile.fileSize,
        };
        const isLargeNonEssential =
          pf.type === "other" && fsFile.fileSize > LARGE_FILE_THRESHOLD;
        if (
          pf.type === "tex" ||
          pf.type === "bib" ||
          pf.type === "style" ||
          (pf.type === "other" && !isLargeNonEssential)
        ) {
          try {
            pf.content = await readTexFileContent(pf.absolutePath);
            pf.diskContent = pf.content;
          } catch {
            /* skip unreadable */
          }
        } else if (
          pf.type === "image" &&
          fsFile.fileSize <= LARGE_FILE_THRESHOLD
        ) {
          try {
            pf.dataUrl = await readImageAsDataUrl(pf.absolutePath);
          } catch {
            /* skip unreadable */
          }
        }
        // PDF files and large files are loaded on-demand
        added.set(pf.relativePath, pf);
      }
    }

    // Another project opened meanwhile: what was read is this one's, not its.
    if (get().projectRoot !== projectRoot) return;
    set((s) => {
      const current = new Map(s.files.map((f) => [f.relativePath, f]));
      const merged: ProjectFile[] = [];
      for (const fsFile of fsFiles) {
        const path = fsFile.relativePath;
        const now = current.get(path);
        const read = reread.get(path);
        if (now && read) {
          let file =
            now.fileSize === read.fileSize
              ? now
              : { ...now, fileSize: read.fileSize };
          if (read.disk !== undefined) file = withDiskContent(file, read.disk);
          merged.push(file);
        } else if (now) {
          merged.push(now);
        } else if (!read) {
          const pf = added.get(path);
          if (pf) merged.push(pf);
        }
      }
      // Keep dirty files that were deleted from disk (user hasn't saved yet)
      for (const f of s.files) {
        if (!diskPaths.has(f.relativePath) && f.isDirty) merged.push(f);
      }
      const activeId = merged.some((f) => f.id === s.activeFileId)
        ? s.activeFileId
        : (merged[0]?.id ?? "");
      return {
        files: merged,
        folders: fsFolders,
        activeFileId: activeId,
        contentGeneration: s.contentGeneration + 1,
      };
    });
  },

  loadFileContent: async (id) => {
    const state = get();
    const file = state.files.find((f) => f.id === id);
    if (!file || file.content !== undefined) return; // already loaded
    try {
      const content = await readTexFileContent(file.absolutePath);
      set((s) => ({
        files: s.files.map((f) =>
          f.id === id ? { ...f, content, diskContent: content } : f,
        ),
      }));
    } catch (err) {
      // Shown empty, but never saved: typing into it would otherwise write
      // over what's really in the file.
      log.error(`Couldn't read ${file.relativePath}`, { error: String(err) });
      toast.error(
        `Couldn't read ${file.name}. It won't be saved over; try reopening the project.`,
      );
      set((s) => ({
        files: s.files.map((f) =>
          f.id === id ? { ...f, content: "", unreadable: true } : f,
        ),
      }));
    }
  },

  get fileName() {
    const activeFile = getActiveFile(get());
    return activeFile?.name ?? "main.tex";
  },

  get content() {
    const activeFile = getActiveFile(get());
    return activeFile?.content ?? "";
  },

  setFileName: (name) => {
    const state = get();
    set({
      files: state.files.map((f) =>
        f.id === state.activeFileId ? { ...f, name } : f,
      ),
    });
  },

  setContent: (content) => {
    const state = get();
    set({
      files: state.files.map((f) =>
        f.id === state.activeFileId ? { ...f, content, isDirty: true } : f,
      ),
      contentGeneration: state.contentGeneration + 1,
    });
    scheduleAutoSave();
  },
}));

storeRef = useDocumentStore;
// Before the window closes or the app quits: unsaved edits to disk.
onFlush(() => useDocumentStore.getState().saveAllFiles());
