import type { AppIconColor } from "@/lib/app-icon";
import { create } from "zustand";
import type { PdfComfort } from "@/lib/pdf-themes";
import { persist } from "zustand/middleware";
import { isPdfTheme, type PdfTheme } from "@/lib/pdf-themes";
import { DEFAULT_CUSTOM_COLORS, type ThemeColors } from "@/lib/app-themes";

type CompilerBackend = "tectonic" | "texlive";

/** Which release feed the updater follows.
 *  - "release": tagged, non-prerelease builds only (GitHub's `releases/latest`)
 *  - "test":    every build published from the `testing` branch
 *  `null` means the user has not been asked yet — the first-run picker keys
 *  off this, so it must stay distinct from a real choice. */
export type UpdateChannel = "release" | "test";

/** Menus and popovers: mostly clear, blurred, or plain. */
export type GlassLevel = "clear" | "frosted" | "solid";
/** The window's backgrounds: one color each, or a soft wash of the theme's. */
export type BackgroundStyle = "flat" | "gradient";
/** A Gradient background of one's own: three colors across the window. */
export interface GradientWash {
  colors: [string, string, string];
  /** Degrees, as CSS's linear-gradient takes them. */
  angle: number;
  /** How strong the colors are: 1 is the theme's own wash. */
  strength: number;
}

/** The wash as CSS (lighter on light themes, as the theme's own is). */
export function washCss(w: GradientWash, dark: boolean): string {
  const base = dark ? [26, 18, 26] : [20, 14, 22];
  const stops = [0, 50, 100];
  return `linear-gradient(${Math.round(w.angle)}deg, ${w.colors
    .map(
      (c, i) =>
        `color-mix(in oklab, ${c} ${Math.min(100, Math.round(base[i] * w.strength))}%, transparent) ${stops[i]}%`,
    )
    .join(", ")})`;
}

export const BACKGROUND_STYLES: { id: BackgroundStyle; label: string }[] = [
  { id: "flat", label: "Flat" },
  { id: "gradient", label: "Gradient" },
];

export const GLASS_LEVELS: { id: GlassLevel; label: string }[] = [
  { id: "clear", label: "Clear" },
  { id: "frosted", label: "Frosted" },
  { id: "solid", label: "Solid" },
];

/** Codes match LanguageTool's format; converted to NSSpellChecker's
 * underscored form on the Rust side.
 *
 * English and Spanish only, deliberately. Offering a language means the
 * spelling, grammar and lookup paths all have to hold up in it, and French,
 * German and Portuguese were listed without that being true — the popover had
 * no definitions for them and, until language packs, Windows silently checked
 * no spelling either. They come back when they can be supported properly.
 * Keep in step with `catalogue()` in src-tauri/src/language_packs.rs. */
export const CHECK_LANGUAGES = [
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "en-CA", label: "English (Canada)" },
  { code: "en-AU", label: "English (Australia)" },
  { code: "es", label: "Spanish" },
] as const;

/** The theme in use as next-themes saved it ("theme"), "system" resolved. */
function savedTheme(): string {
  const t =
    typeof localStorage !== "undefined" && localStorage.getItem("theme");
  if (t && t !== "system") return t;
  const dark =
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-color-scheme: dark)").matches;
  return dark ? "dark" : "light";
}

const DEFAULT_CHECK_LANGUAGE = "en-US";

/** A language that has since been withdrawn would otherwise stay selected,
 * leaving the picker blank and the checkers pointed at something the app no
 * longer supports. */
function supportedCheckLanguage(code: unknown): string {
  return CHECK_LANGUAGES.some((language) => language.code === code)
    ? (code as string)
    : DEFAULT_CHECK_LANGUAGE;
}

/** Where things open (Settings → General). */
export interface MemorySettings {
  /** On launch: the part of the app (or project) you were in, or Home. */
  start: "last" | "home";
  /** The Library after a restart: the paper and project you had open, or
   * its start. */
  library: "last" | "home";
  /** The Library's vault after a restart: the note you were reading, or the
   * vault's main page. Within a session it's always where you left it. */
  vaultLibrary: "last" | "home";
  /** The vault beside a project, on opening the project: its note (or the
   * vault's main page if it has none), the last note read, or the main page. */
  vaultProject: "project" | "last" | "home";
}

export const DEFAULT_MEMORY: MemorySettings = {
  start: "last",
  library: "last",
  vaultLibrary: "home",
  vaultProject: "project",
};

interface SettingsState {
  compilerBackend: CompilerBackend;
  setCompilerBackend: (backend: CompilerBackend) => void;
  vimMode: boolean;
  /** Vim keys switched on in Settings since they left the ribbon, where
   *  they were easy to turn on by accident. */
  vimChosen?: boolean;
  setVimMode: (enabled: boolean) => void;
  grammarCheckEnabled: boolean;
  setGrammarCheckEnabled: (enabled: boolean) => void;
  grammarCheckServerUrl: string;
  setGrammarCheckServerUrl: (url: string) => void;
  /** Shared by the spellchecker and the grammar checker so a word that's
   * correct in one dialect isn't flagged just because the other engine
   * defaulted to a different one. */
  checkLanguage: string;
  setCheckLanguage: (language: string) => void;
  /** Words the user has explicitly marked "not a typo" (proper nouns,
   * technical terms, ...) — lowercased, deduped, shared by both checkers. */
  ignoredWords: string[];
  addIgnoredWord: (word: string) => void;
  removeIgnoredWord: (word: string) => void;
  /** Kept independent per viewer — changing the look of one shouldn't affect the others. */
  /** Colors of the custom app theme. */
  customTheme: ThemeColors;
  setCustomTheme: (colors: ThemeColors) => void;
  /** How menus, popovers and notifications show what's behind them. */
  glass: GlassLevel;
  setGlass: (level: GlassLevel) => void;
  background: BackgroundStyle;
  setBackground: (style: BackgroundStyle) => void;
  /** The theme's pattern on the rail and sidebars (lib/theme-textures). */
  texture: boolean;
  setTexture: (on: boolean) => void;
  /** The app icon's color (lib/app-icon). */
  appIcon: AppIconColor;
  setAppIcon: (color: AppIconColor) => void;
  /** Gentler PDF pages: warmth, brightness, contrast (lib/pdf-themes). */
  /** Each page color's own (keyed by PdfTheme); plain where unset. */
  pdfComfortByTheme: Record<string, PdfComfort>;
  setPdfComfort: (theme: string, comfort: PdfComfort) => void;
  /** The Gradient background's own colors, angle and strength, for each
   *  theme (keyed by theme id); the theme's own where unset. */
  gradientWashByTheme: Record<string, GradientWash>;
  /** null goes back to the theme's own. */
  setGradientWash: (theme: string, wash: GradientWash | null) => void;
  /** What the app opens on: where you left off, or a fresh start. */
  memory: MemorySettings;
  setMemory: (change: Partial<MemorySettings>) => void;
  /** The Planner's summary of the day, on first opening the app each day. */
  dailySummary: boolean;
  setDailySummary: (on: boolean) => void;
  /** Papers to read a week, tracked in Reading; 0 is off (the default). */
  readingGoal: number;
  setReadingGoal: (papers: number) => void;
  /** The Eisenhower matrix: urgent when due within this many days. */
  matrixUrgentDays: number;
  setMatrixUrgentDays: (days: number) => void;
  /** Important from this priority up (2 medium, 3 high, 4 highest). */
  matrixImportantFrom: 2 | 3 | 4;
  setMatrixImportantFrom: (priority: 2 | 3 | 4) => void;
  pdfThemeMain: PdfTheme;
  setPdfThemeMain: (theme: PdfTheme) => void;
  pdfThemeReference: PdfTheme;
  setPdfThemeReference: (theme: PdfTheme) => void;
  pdfThemeInline: PdfTheme;
  setPdfThemeInline: (theme: PdfTheme) => void;
  /** The iPad reader: pages scrolled down, or turned like a book's. */
  readerLayout: "scroll" | "pages";
  setReaderLayout: (layout: "scroll" | "pages") => void;
  /** null until the first-run picker has been answered. */
  updateChannel: UpdateChannel | null;
  setUpdateChannel: (channel: UpdateChannel) => void;
  /** Whether to check on launch at all. Both channels still prompt before
   *  downloading — this only governs the automatic check. */
  autoCheckForUpdates: boolean;
  setAutoCheckForUpdates: (enabled: boolean) => void;
  /** Highlights and notes in the editor; hiding them keeps them, just out of sight. */
  showAnnotations: boolean;
  setShowAnnotations: (show: boolean) => void;
  /** Keep Zotero PDFs once opened, to reopen instantly and offline. */
  keepZoteroPdfs: boolean;
  setKeepZoteroPdfs: (keep: boolean) => void;
  /** When to read and write Zotero through the Zotero app (zotero-source.ts). */
  zoteroAppMode: "off" | "fallback" | "always";
  setZoteroAppMode: (mode: "off" | "fallback" | "always") => void;
  /** Read Zotero's database when neither the app nor zotero.org answers. */
  zoteroDatabaseFallback: boolean;
  setZoteroDatabaseFallback: (use: boolean) => void;
  /** Keep every vault idea and topic as a tag in Zotero (zotero-tag-registry.ts). */
  zoteroTagRegistry: boolean;
  setZoteroTagRegistry: (on: boolean) => void;
  /**
   * The Zotero → vault sync (lib/vault/zotero-sync): papers with the vault
   * tag, and "type: name" tags, get their notes, kept up to date. Vault only.
   */
  zoteroAutoVault: boolean;
  setZoteroAutoVault: (on: boolean) => void;
  /**
   * The university library's proxy, put before a paper's address to open it
   * with the library's access ("https://proxy.uni.edu/login?url=").
   */
  libraryProxy: string;
  setLibraryProxy: (prefix: string) => void;
  /**
   * Per shared project (by its folder on this computer): the files and
   * folders left out of the sync here, kept in step some other way
   * (lib/collab/sync-choices.ts).
   */
  notSynced: Record<string, string[]>;
  setNotSynced: (projectRoot: string, paths: string[]) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      compilerBackend: "tectonic",
      setCompilerBackend: (backend) => set({ compilerBackend: backend }),
      vimMode: false,
      setVimMode: (enabled) => set({ vimMode: enabled, vimChosen: enabled }),
      // Off by default — only ever talks to a server the user runs
      // themselves (e.g. `brew install languagetool`), never a cloud
      // service, but shouldn't make even a localhost call without opt-in.
      grammarCheckEnabled: false,
      setGrammarCheckEnabled: (enabled) =>
        set({ grammarCheckEnabled: enabled }),
      grammarCheckServerUrl: "http://localhost:8081",
      setGrammarCheckServerUrl: (url) => set({ grammarCheckServerUrl: url }),
      checkLanguage: DEFAULT_CHECK_LANGUAGE,
      setCheckLanguage: (language) =>
        set({ checkLanguage: supportedCheckLanguage(language) }),
      ignoredWords: [],
      addIgnoredWord: (word) =>
        set((state) => {
          const key = word.toLowerCase();
          if (state.ignoredWords.includes(key)) return state;
          return { ignoredWords: [...state.ignoredWords, key] };
        }),
      removeIgnoredWord: (word) =>
        set((state) => ({
          ignoredWords: state.ignoredWords.filter(
            (w) => w !== word.toLowerCase(),
          ),
        })),
      keepZoteroPdfs: false,
      setKeepZoteroPdfs: (keep) => set({ keepZoteroPdfs: keep }),
      zoteroAppMode: "fallback",
      setZoteroAppMode: (mode) => set({ zoteroAppMode: mode }),
      zoteroDatabaseFallback: false,
      setZoteroDatabaseFallback: (use) => set({ zoteroDatabaseFallback: use }),
      zoteroTagRegistry: false,
      setZoteroTagRegistry: (on) => set({ zoteroTagRegistry: on }),
      zoteroAutoVault: false,
      setZoteroAutoVault: (on) => set({ zoteroAutoVault: on }),
      libraryProxy: "",
      setLibraryProxy: (prefix) => set({ libraryProxy: prefix }),
      notSynced: {},
      setNotSynced: (projectRoot, paths) =>
        set((state) => {
          const next = { ...state.notSynced };
          if (paths.length) next[projectRoot] = paths;
          else delete next[projectRoot];
          return { notSynced: next };
        }),
      customTheme: DEFAULT_CUSTOM_COLORS,
      setCustomTheme: (colors) => set({ customTheme: colors }),
      glass: "clear",
      setGlass: (level) => set({ glass: level }),
      background: "flat",
      setBackground: (style) => set({ background: style }),
      texture: true,
      setTexture: (on) => set({ texture: on }),
      appIcon: "burgundy",
      setAppIcon: (color) => set({ appIcon: color }),
      pdfComfortByTheme: {},
      setPdfComfort: (theme, comfort) =>
        set((s) => ({
          pdfComfortByTheme: { ...s.pdfComfortByTheme, [theme]: comfort },
        })),
      gradientWashByTheme: {},
      setGradientWash: (theme, wash) =>
        set((s) => {
          const { [theme]: _, ...rest } = s.gradientWashByTheme;
          return {
            gradientWashByTheme: wash ? { ...rest, [theme]: wash } : rest,
          };
        }),
      memory: DEFAULT_MEMORY,
      setMemory: (change) =>
        set((s) => ({ memory: { ...DEFAULT_MEMORY, ...s.memory, ...change } })),
      dailySummary: true,
      setDailySummary: (on) => set({ dailySummary: on }),
      readingGoal: 0,
      setReadingGoal: (papers) =>
        set({ readingGoal: Math.max(0, Math.min(50, Math.round(papers))) }),
      matrixUrgentDays: 4,
      setMatrixUrgentDays: (days) =>
        set({ matrixUrgentDays: Math.max(0, Math.min(30, Math.round(days))) }),
      matrixImportantFrom: 3,
      setMatrixImportantFrom: (priority) =>
        set({ matrixImportantFrom: priority }),
      pdfThemeMain: "light",
      setPdfThemeMain: (theme) => set({ pdfThemeMain: theme }),
      pdfThemeReference: "light",
      setPdfThemeReference: (theme) => set({ pdfThemeReference: theme }),
      pdfThemeInline: "light",
      setPdfThemeInline: (theme) => set({ pdfThemeInline: theme }),
      readerLayout: "scroll",
      setReaderLayout: (layout) => set({ readerLayout: layout }),
      updateChannel: null,
      setUpdateChannel: (channel) => set({ updateChannel: channel }),
      autoCheckForUpdates: true,
      setAutoCheckForUpdates: (enabled) =>
        set({ autoCheckForUpdates: enabled }),
      showAnnotations: true,
      setShowAnnotations: (show) => set({ showAnnotations: show }),
    }),
    {
      name: "latex4all-settings",
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Record<string, unknown>;
        const merged = { ...current, ...saved };
        // Before themes there was only a dark-mode switch per viewer.
        const theme = (key: string, legacy: string): PdfTheme =>
          isPdfTheme(saved[key])
            ? saved[key]
            : saved[legacy]
              ? "dark"
              : "light";
        // One Gradient for every theme, before each theme had its own: it
        // stays with the theme in use.
        const byTheme =
          (saved.gradientWashByTheme as Record<string, GradientWash>) ??
          (saved.gradientWash
            ? { [savedTheme()]: saved.gradientWash as GradientWash }
            : {});
        return {
          ...merged,
          gradientWashByTheme: byTheme,
          // On from before, maybe by accident (a click and a letter is
          // selected, typing doesn't write): off until turned on again.
          vimMode: merged.vimMode && saved.vimChosen === true,
          checkLanguage: supportedCheckLanguage(merged.checkLanguage),
          pdfThemeMain: theme("pdfThemeMain", "pdfDarkModeMain"),
          pdfThemeReference: theme("pdfThemeReference", "pdfDarkModeReference"),
          pdfThemeInline: theme("pdfThemeInline", "pdfDarkModeInline"),
        };
      },
    },
  ),
);
