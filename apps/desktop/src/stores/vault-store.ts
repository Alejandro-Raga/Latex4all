import {
  isOwnFile,
  NOTE_TYPES_PATH,
  noteTypesFile,
  readNoteTypesFile,
} from "@/lib/vault/note-types-file";
import { IS_IPAD } from "@/lib/platform";
import {
  readVaultSettingsFile,
  VAULT_SETTINGS_PATH,
  type VaultSettings,
  vaultSettingsFile,
} from "@/lib/vault/vault-settings-file";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { keepPlace } from "@/lib/place-memory";
import {
  findObsidianVaults,
  LocalVaultSource,
  ServerVaultSource,
  type VaultSource,
} from "@/lib/vault/load";
import { parseNote } from "@/lib/vault/parse";
import { fillTemplate } from "@/lib/vault/template";
import {
  buildVaultIndex,
  type CustomNoteType,
  type KindOverrides,
  NOTE_KINDS,
  type NoteKind,
  type VaultIndex,
} from "@/lib/vault/vault-index";
import {
  webdavConnect,
  webdavDisconnect,
  webdavStatus,
  type WebdavStatus,
} from "@/lib/vault/webdav";

/** A read of the vault is under way (reloads don't overlap). */
let reading = false;

/**
 * Asks before throwing away unsaved edits to a vault note. True when there
 * are none, or the user agrees to lose them.
 */
export function confirmLeaveVaultEdit(): boolean {
  const { unsavedEdit } = useVaultStore.getState();
  if (!unsavedEdit) return true;
  if (!window.confirm(`Discard your unsaved changes to “${unsavedEdit}”?`)) {
    return false;
  }
  useVaultStore.setState({ unsavedEdit: null });
  return true;
}

/** Which vault hand-picked note kinds belong to. */
function vaultKey(state: { mode: string; vaultPath: string | null }) {
  return state.mode === "server" ? "server" : (state.vaultPath ?? "");
}

/** This vault's hand-picked note kinds. */
function chosenKinds(): KindOverrides {
  const state = useVaultStore.getState();
  return state.noteKinds[vaultKey(state)] ?? {};
}

/** This vault's own note types. */
function customTypes(): CustomNoteType[] {
  const state = useVaultStore.getState();
  return state.noteTypes[vaultKey(state)] ?? [];
}

/** Writes the vault's note types into its own file (see note-types-file.ts). */
async function saveNoteTypesFile() {
  const { source } = useVaultStore.getState();
  if (!source) return;
  const text = noteTypesFile(customTypes());
  try {
    const current = await source.readNote(NOTE_TYPES_PATH).catch(() => null);
    if (current?.text === text) return;
    if (current) await source.writeNote(NOTE_TYPES_PATH, text, current.version);
    else await source.createNote(NOTE_TYPES_PATH, text);
  } catch {
    // Kept on this computer; written the next time the types change.
  }
}

let typesTimer: ReturnType<typeof setTimeout> | null = null;
/** Changed here and not written yet: the file mustn't undo it meanwhile. */
let typesPending = false;
/** As you type a type's name, the file is written once you pause. */
function saveNoteTypesSoon() {
  typesPending = true;
  if (typesTimer) clearTimeout(typesTimer);
  typesTimer = setTimeout(() => {
    void saveNoteTypesFile().finally(() => {
      typesPending = false;
    });
  }, 1500);
}

/** This vault's settings as this computer has them. */
function vaultSettings(): VaultSettings {
  const state = useVaultStore.getState();
  return {
    paperTag: state.paperTag,
    papersFolder: state.papersFolder,
    ignoredTags: state.ignoredTags,
    kindFolders: state.kindFolders[vaultKey(state)] ?? {},
  };
}

/** Writes the vault's settings into its own file (see vault-settings-file.ts). */
async function saveVaultSettingsFile() {
  const { source } = useVaultStore.getState();
  if (!source) return;
  const text = vaultSettingsFile(vaultSettings());
  try {
    const current = await source
      .readNote(VAULT_SETTINGS_PATH)
      .catch(() => null);
    if (current?.text === text) return;
    if (current)
      await source.writeNote(VAULT_SETTINGS_PATH, text, current.version);
    else await source.createNote(VAULT_SETTINGS_PATH, text);
  } catch {
    // Kept on this computer; written the next time a setting changes.
  }
}

let settingsTimer: ReturnType<typeof setTimeout> | null = null;
/** Changed here and not written yet: the file mustn't undo it meanwhile. */
let settingsPending = false;
function saveVaultSettingsSoon() {
  settingsPending = true;
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    void saveVaultSettingsFile().finally(() => {
      settingsPending = false;
    });
  }, 1500);
}

/** The index again, with this vault's kinds and types as they are now. */
function rebuilt(index: VaultIndex | null): VaultIndex | null {
  return index
    ? buildVaultIndex(index.list, chosenKinds(), customTypes())
    : null;
}

/** The index with one note replaced (or added), without rereading the vault. */
function withNote(index: VaultIndex | null, path: string, text: string) {
  if (isOwnFile(path)) return index;
  const others = (index?.list ?? []).filter((n) => n.path !== path);
  return buildVaultIndex(
    [...others, parseNote(path, text)],
    chosenKinds(),
    customTypes(),
  );
}

interface VaultState {
  // Persisted
  /** Where the vault is read from. */
  mode: "local" | "server";
  /** Folder of the Obsidian vault on this computer, for local mode. */
  vaultPath: string | null;
  /** Projects that keep a note in the vault, by project folder. */
  linkedProjects: Record<string, true>;
  /** Vault folder for those notes. */
  projectsFolder: string;
  /** Zotero tag that brings a paper into the vault (whatever syncs it watches for). */
  paperTag: string;
  /** Where Latex4All puts paper notes; "" finds where the vault keeps them. */
  papersFolder: string;
  /** Zotero tags the Zotero sync leaves alone (kept in the vault's settings). */
  ignoredTags: string[];
  /** Stops (or, with false, resumes) syncing a Zotero tag. */
  ignoreTag: (tag: string, ignore: boolean) => void;
  /** Note kinds picked by hand, per vault, by lower-cased note name. */
  noteKinds: Record<string, KindOverrides>;
  /** The user's own note types, per vault. */
  noteTypes: Record<string, CustomNoteType[]>;
  /** Colors picked for groups (a type's or a folder's), per vault, by group name. */
  groupColors: Record<string, Record<string, string>>;
  /** Folders picked for the built-in topic and idea kinds, per vault. */
  kindFolders: Record<string, Record<string, string>>;
  /** Folder and template last used for a new note ("" / null: none). */
  lastNoteFolder: string | null;
  lastTemplate: string | null;

  // Transient
  source: VaultSource | null;
  /** The connected server, if any (its password stays on the Rust side). */
  server: WebdavStatus | null;
  index: VaultIndex | null;
  /** Attachment paths inside the vault by lower-cased file name. */
  attachments: Map<string, string>;
  /** Server version of each note as last read, for safe saving. */
  versions: Map<string, string | null>;
  /** Template notes in the vault's templates folder. */
  templates: string[];
  /** Obsidian's folder for new notes, when it has one set. */
  newNoteFolder: string | null;
  loading: boolean;
  /** A reload was asked for by hand and is running. */
  syncing: boolean;
  error: string | null;
  /** Name of the note being read, or null for the list. */
  current: string | null;
  /** Where you were before `current`, for Back; "" is the list of notes. */
  history: string[];
  /** Where Back came from, for Forward. */
  forward: string[];
  /** The note being edited, while it has changes that aren't saved. */
  unsavedEdit: string | null;

  /** Picks the source to read from; uses Obsidian's last vault when none is set. */
  ensureVault: () => Promise<void>;
  useLocalFolder: (path: string) => void;
  /** A note was deleted: out of the index, and out of view if it was open. */
  noteDeleted: (path: string) => void;
  addNoteType: (label: string, color: string) => string;
  updateNoteType: (
    id: string,
    change: Partial<Omit<CustomNoteType, "id">>,
  ) => void;
  removeNoteType: (id: string) => void;
  /** Where notes of a built-in kind go ("" finds it from the vault). */
  setKindFolder: (kind: string, folder: string) => void;
  /** Colors a group (null: back to its own color). */
  setGroupColor: (group: string, color: string | null) => void;
  /** Sets what a note is (null: back to what it's found to be). */
  setNoteKind: (name: string, kind: NoteKind | null) => void;
  linkProject: (root: string, linked: boolean) => void;
  setProjectsFolder: (folder: string) => void;
  setPaperTag: (tag: string) => void;
  setPapersFolder: (folder: string) => void;
  /** Switches back to the connected server. */
  useServer: () => void;
  connectServer: (
    url: string,
    username: string,
    password: string,
  ) => Promise<void>;
  disconnectServer: () => Promise<void>;
  reload: (byHand?: boolean) => Promise<void>;
  /**
   * Saves a note and refreshes the vault. Unless `force`d, fails with
   * WebdavConflictError if it changed on the server since it was read.
   */
  saveNote: (path: string, text: string, force?: boolean) => Promise<void>;
  /** Shows a note written elsewhere (e.g. a project note) without a reread. */
  noteWritten: (path: string, text: string) => void;
  /** Creates a note in `folder`, from `template` if given, and returns its name. */
  createNote: (
    folder: string,
    title: string,
    template: string | null,
    /** Written when there's no template: a topic's or idea's sections. */
    blank?: (name: string) => string,
  ) => Promise<string>;
  open: (name: string) => void;
  back: () => void;
  goForward: () => void;
  showList: () => void;
}

export const useVaultStore = create<VaultState>()(
  persist(
    (set, get) => ({
      mode: "local",
      vaultPath: null,
      lastNoteFolder: null,
      lastTemplate: null,
      linkedProjects: {},
      projectsFolder: "My work",
      paperTag: "obsidian",
      papersFolder: "",
      ignoredTags: [],
      noteKinds: {},
      noteTypes: {},
      groupColors: {},
      kindFolders: {},
      source: null,
      server: null,
      index: null,
      attachments: new Map(),
      versions: new Map(),
      templates: [],
      newNoteFolder: null,
      loading: false,
      syncing: false,
      error: null,
      current: null,
      history: [],
      forward: [],
      unsavedEdit: null,

      ensureVault: async () => {
        if (get().source) {
          if (!get().index) await get().reload();
          return;
        }
        const server = await webdavStatus().catch(() => null);
        set({ server });
        if (IS_IPAD) {
          // The iPad reads the vault from a server only: the computers'
          // folder isn't there.
          if (server) {
            set({ mode: "server", source: new ServerVaultSource(server) });
            await get().reload();
          }
          return;
        }
        if (get().mode === "server") {
          if (server) {
            set({ source: new ServerVaultSource(server) });
            await get().reload();
            return;
          }
          set({ mode: "local" });
        }
        let path = get().vaultPath;
        if (!path) {
          const [first] = await findObsidianVaults();
          if (!first) return;
          path = first.path;
        }
        set({ vaultPath: path, source: new LocalVaultSource(path) });
        await get().reload();
      },

      useLocalFolder: (path) => {
        set({
          mode: "local",
          vaultPath: path,
          source: new LocalVaultSource(path),
          index: null,
          current: null,
          history: [],
          forward: [],
        });
        get().reload();
      },

      linkProject: (root, linked) =>
        set((s) => {
          const next = { ...s.linkedProjects };
          if (linked) next[root] = true;
          else delete next[root];
          return { linkedProjects: next };
        }),

      setPaperTag: (tag) => {
        set({ paperTag: tag.trim() });
        saveVaultSettingsSoon();
      },
      setPapersFolder: (folder) => {
        set({ papersFolder: folder.trim().replace(/^\/+|\/+$/g, "") });
        saveVaultSettingsSoon();
      },
      ignoreTag: (tag, ignore) => {
        const rest = get().ignoredTags.filter((t) => t !== tag);
        set({ ignoredTags: ignore ? [...rest, tag].sort() : rest });
        saveVaultSettingsSoon();
      },

      setProjectsFolder: (folder) =>
        set({ projectsFolder: folder.replace(/^\/+|\/+$/g, "") }),

      useServer: () => {
        const { server, source } = get();
        if (!server || source?.kind === "server") return;
        set({
          mode: "server",
          source: new ServerVaultSource(server),
          index: null,
          current: null,
          history: [],
          forward: [],
        });
        get().reload();
      },

      connectServer: async (url, username, password) => {
        const server = await webdavConnect(url, username, password);
        set({
          mode: "server",
          server,
          source: new ServerVaultSource(server),
          index: null,
          current: null,
          history: [],
          forward: [],
        });
        await get().reload();
      },

      disconnectServer: async () => {
        await webdavDisconnect();
        set({ server: null, source: null, mode: "local", index: null });
        await get().ensureVault();
      },

      reload: async (byHand = false) => {
        const { source } = get();
        if (!source || reading) return;
        reading = true;
        set({ loading: !get().index, syncing: byHand, error: null });
        try {
          const loaded = await source.load();
          if (get().source === source) {
            // The vault's note types, from its own file: the same on every
            // computer. A vault without one gets this computer's.
            const file = loaded.notes.find((n) => n.path === NOTE_TYPES_PATH);
            const fromFile = file ? readNoteTypesFile(file.body) : null;
            const key = vaultKey(get());
            if (fromFile && !typesPending) {
              if (JSON.stringify(fromFile) !== JSON.stringify(customTypes())) {
                set({ noteTypes: { ...get().noteTypes, [key]: fromFile } });
              }
            } else if (!fromFile && customTypes().length > 0) {
              void saveNoteTypesFile();
            }
            // Its settings likewise (vault-settings-file.ts).
            const settingsNote = loaded.notes.find(
              (n) => n.path === VAULT_SETTINGS_PATH,
            );
            const settings = settingsNote
              ? readVaultSettingsFile(settingsNote.body)
              : null;
            if (settings && !settingsPending) {
              const mine = vaultSettings();
              if (JSON.stringify(settings) !== JSON.stringify(mine)) {
                set({
                  paperTag: settings.paperTag || mine.paperTag,
                  papersFolder: settings.papersFolder,
                  ignoredTags: settings.ignoredTags,
                  kindFolders: {
                    ...get().kindFolders,
                    [key]: settings.kindFolders,
                  },
                });
              }
            } else if (!settings) {
              void saveVaultSettingsFile();
            }
            set({
              index: buildVaultIndex(
                loaded.notes.filter((n) => !isOwnFile(n.path)),
                chosenKinds(),
                customTypes(),
              ),
              attachments: loaded.attachments,
              versions: loaded.versions,
              templates: loaded.templates,
              newNoteFolder: loaded.newNoteFolder,
            });
          }
        } catch (err) {
          set({
            error: `Couldn't read the vault: ${err instanceof Error ? err.message : String(err)}`,
          });
        } finally {
          reading = false;
          set({ loading: false, syncing: false });
        }
        // Another vault was chosen while this one was being read.
        if (get().source !== source) get().reload();
      },

      saveNote: async (path, text, force = false) => {
        const { source, versions } = get();
        if (!source) throw new Error("No vault is open.");
        const version = force ? undefined : versions.get(path);
        const etag = await source.writeNote(path, text, version);
        set({
          versions: new Map(versions).set(path, etag),
          index: withNote(get().index, path, text),
        });
        get().reload();
      },

      noteDeleted: (path) => {
        const index = get().index;
        const gone = index?.list.find((n) => n.path === path);
        const versions = new Map(get().versions);
        versions.delete(path);
        set({
          versions,
          index: index
            ? buildVaultIndex(
                index.list.filter((n) => n.path !== path),
                chosenKinds(),
                customTypes(),
              )
            : null,
        });
        if (gone && get().current === gone.name) {
          set({ current: null, forward: [] });
        }
      },

      setNoteKind: (name, kind) => {
        const key = vaultKey(get());
        const mine = { ...(get().noteKinds[key] ?? {}) };
        if (kind) mine[name.toLowerCase()] = kind;
        else delete mine[name.toLowerCase()];
        set({ noteKinds: { ...get().noteKinds, [key]: mine } });
        set({ index: rebuilt(get().index) });
      },

      addNoteType: (label, color) => {
        const key = vaultKey(get());
        const id = `type-${Date.now().toString(36)}`;
        const types = [...(get().noteTypes[key] ?? []), { id, label, color }];
        set({ noteTypes: { ...get().noteTypes, [key]: types } });
        set({ index: rebuilt(get().index) });
        saveNoteTypesSoon();
        return id;
      },

      updateNoteType: (id, change) => {
        const key = vaultKey(get());
        const types = (get().noteTypes[key] ?? []).map((t) =>
          t.id === id ? { ...t, ...change } : t,
        );
        set({ noteTypes: { ...get().noteTypes, [key]: types } });
        set({ index: rebuilt(get().index) });
        saveNoteTypesSoon();
      },

      removeNoteType: (id) => {
        const key = vaultKey(get());
        const types = (get().noteTypes[key] ?? []).filter((t) => t.id !== id);
        // Notes picked by hand for it go back to what they're found to be.
        const kinds = Object.fromEntries(
          Object.entries(get().noteKinds[key] ?? {}).filter(
            ([, k]) => k !== id,
          ),
        );
        set({
          noteTypes: { ...get().noteTypes, [key]: types },
          noteKinds: { ...get().noteKinds, [key]: kinds },
        });
        set({ index: rebuilt(get().index) });
        saveNoteTypesSoon();
      },

      setKindFolder: (kind, folder) => {
        const key = vaultKey(get());
        const mine = { ...(get().kindFolders[key] ?? {}) };
        const clean = folder.trim().replace(/^\/+|\/+$/g, "");
        if (clean) mine[kind] = clean;
        else delete mine[kind];
        set({ kindFolders: { ...get().kindFolders, [key]: mine } });
        saveVaultSettingsSoon();
      },

      setGroupColor: (group, color) => {
        const key = vaultKey(get());
        const mine = { ...(get().groupColors[key] ?? {}) };
        if (color) mine[group] = color;
        else delete mine[group];
        set({ groupColors: { ...get().groupColors, [key]: mine } });
        // Everything colored from the index draws again.
        set({ index: rebuilt(get().index) });
      },

      noteWritten: (path, text) => {
        set({ index: withNote(get().index, path, text) });
        get().reload();
      },

      createNote: async (folder, title, template, blank) => {
        const { source } = get();
        if (!source) throw new Error("No vault is open.");
        const name = title.replace(/[\\/:*?"<>|#^[\]]/g, "").trim();
        if (!name) throw new Error("Give the note a title.");
        const text = template
          ? fillTemplate((await source.readNote(template)).text, name)
          : (blank?.(name) ?? "");
        set({ lastNoteFolder: folder, lastTemplate: template ?? "" });
        const path = folder ? `${folder}/${name}.md` : `${name}.md`;
        await source.createNote(path, text);
        set({ index: withNote(get().index, path, text) });
        get().reload();
        return name;
      },

      open: (name) => {
        const { current, history } = get();
        if (name === current || !confirmLeaveVaultEdit()) return;
        keepPlace("note", name);
        set({
          current: name,
          history: [...history, current ?? ""].slice(-50),
          forward: [],
        });
      },

      back: () => {
        const { current, history, forward } = get();
        if (!history.length || !confirmLeaveVaultEdit()) return;
        set({
          current: history[history.length - 1] || null,
          history: history.slice(0, -1),
          forward: [current ?? "", ...forward],
        });
      },

      goForward: () => {
        const { current, history, forward } = get();
        if (!forward.length || !confirmLeaveVaultEdit()) return;
        set({
          current: forward[0] || null,
          history: [...history, current ?? ""].slice(-50),
          forward: forward.slice(1),
        });
      },

      showList: () => {
        const { current, history } = get();
        if (current === null || !confirmLeaveVaultEdit()) return;
        set({
          current: null,
          history: [...history, current].slice(-50),
          forward: [],
        });
      },
    }),
    {
      name: "latex4all-vault",
      partialize: (state) => ({
        mode: state.mode,
        vaultPath: state.vaultPath,
        lastNoteFolder: state.lastNoteFolder,
        lastTemplate: state.lastTemplate,
        linkedProjects: state.linkedProjects,
        projectsFolder: state.projectsFolder,
        paperTag: state.paperTag,
        papersFolder: state.papersFolder,
        ignoredTags: state.ignoredTags,
        noteKinds: state.noteKinds,
        noteTypes: state.noteTypes,
        groupColors: state.groupColors,
        kindFolders: state.kindFolders,
      }),
    },
  ),
);

/** This vault's own note types (for menus and settings). */
export function useNoteTypes(): CustomNoteType[] {
  return useVaultStore((s) => s.noteTypes[vaultKey(s)] ?? EMPTY_TYPES);
}
const EMPTY_TYPES: CustomNoteType[] = [];

/** Colors picked for this vault's groups. */
export function useGroupColors(): Record<string, string> {
  return useVaultStore((s) => s.groupColors[vaultKey(s)] ?? EMPTY_COLORS);
}
const EMPTY_COLORS: Record<string, string> = {};

/** This vault's picked colors and own types, as they are now. */
export function vaultStyle() {
  const state = useVaultStore.getState();
  const key = vaultKey(state);
  return {
    colors: state.groupColors[key] ?? EMPTY_COLORS,
    types: state.noteTypes[key] ?? EMPTY_TYPES,
  };
}

/** Every kind a note can be given: the built-in ones, then this vault's own. */
export function useKindChoices(): { kind: NoteKind; label: string }[] {
  const types = useNoteTypes();
  return [
    ...NOTE_KINDS,
    ...types.map((t) => ({ kind: t.id as NoteKind, label: t.label })),
  ];
}

/** Folders picked for this vault's built-in kinds. */
export function chosenKindFolders(): Record<string, string> {
  const state = useVaultStore.getState();
  return state.kindFolders[vaultKey(state)] ?? EMPTY_COLORS;
}

// Which note opens where (and after a restart): see lib/vault/vault-memory.
