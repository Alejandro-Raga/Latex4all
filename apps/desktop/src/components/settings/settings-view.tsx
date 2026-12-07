import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { IS_IPAD } from "@/lib/platform";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getVersion } from "@tauri-apps/api/app";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  ListTodoIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileTextIcon,
  FolderOpenIcon,
  GaugeIcon,
  SparklesIcon,
  KeyRoundIcon,
  LanguagesIcon,
  NotebookTextIcon,
  PaletteIcon,
  PenLineIcon,
  RefreshCwIcon,
  ServerIcon,
  UnplugIcon,
  SlidersHorizontalIcon,
  LaptopIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
// The AI accounts' setup: loaded when Settings → Accounts is shown.
const ClaudeSetup = lazy(() =>
  import("@/components/claude-setup").then((m) => ({ default: m.ClaudeSetup })),
);
import { ThemeGrid } from "@/components/theme-picker";
import { APP_THEMES } from "@/lib/app-themes";
import { LanguagePacksSettings } from "@/components/settings/language-packs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { UpdateSettings } from "@/components/updater/update-settings";
import { ServerDialog } from "@/components/workspace/vault-panel";
import { ZoteroApiKeyDialog } from "@/components/workspace/zotero-api-key-dialog";
import { PDF_THEMES, type PdfTheme } from "@/lib/pdf-themes";
import { findObsidianVaults, type KnownVault } from "@/lib/vault/load";
import { useClaudeSetupStore } from "@/stores/claude-setup-store";
import { useLanguagePacksStore } from "@/stores/language-packs-store";
import { useDocumentStore } from "@/stores/document-store";
import { useSettingsStore } from "@/stores/settings-store";
import {
  type SettingsSection,
  useSettingsWindow,
} from "@/stores/settings-window-store";
import { useVaultStore } from "@/stores/vault-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { useZoteroLibrary } from "@/lib/zotero-library";
import { clearPdfCache, pdfCacheSize } from "@/lib/zotero-pdf-cache";
import { ZoteroSourceControls } from "@/components/zotero-source-controls";
import { NoteTypesSettings } from "./note-types-settings";
import { ZoteroSyncSettings } from "./zotero-sync-settings";
import { LinkedDevices, SyncSettingsSection } from "./sync-settings";
import { MemorySettings } from "./memory-settings";
import { useLibraryStore } from "@/stores/library-store";
import { AiUsageSettings } from "./ai-usage-settings";
import { AgentAccounts } from "./agent-accounts";
import { SkillsSettings } from "./skills-settings";
import { startOfToday, summarize, useAiUsage } from "@/lib/ai-usage";
import { unlinkProject } from "@/lib/vault/note-changes";
import {
  EnvironmentStatus,
  SettingRow,
  SettingsDetailButton,
  SettingsPanel,
  Toggle,
} from "./settings-parts";
import { PanelBoundary } from "@/components/panel-boundary";

export type { SettingsSection };

/** A labelled setting: name and one line of context on the left, control on the right. */
const Heading = ({ children }: { children: ReactNode }) => (
  <div className="px-5 pt-5 pb-1 font-medium text-muted-foreground text-xs uppercase tracking-wide">
    {children}
  </div>
);

const IMPORTANT_FROM: { value: 2 | 3 | 4; label: string }[] = [
  { value: 2, label: "Medium" },
  { value: 3, label: "High" },
  { value: 4, label: "Highest" },
];

function PlannerSettings() {
  const dailySummary = useSettingsStore((s) => s.dailySummary);
  const setDailySummary = useSettingsStore((s) => s.setDailySummary);
  const goal = useSettingsStore((s) => s.readingGoal);
  const setGoal = useSettingsStore((s) => s.setReadingGoal);
  const urgentDays = useSettingsStore((s) => s.matrixUrgentDays);
  const setUrgentDays = useSettingsStore((s) => s.setMatrixUrgentDays);
  const importantFrom = useSettingsStore((s) => s.matrixImportantFrom);
  const setImportantFrom = useSettingsStore((s) => s.setMatrixImportantFrom);
  return (
    <div>
      <Heading>Every day</Heading>
      <SettingRow
        label="Daily summary"
        detail="Show what's due the first time you open the app each day."
      >
        <Toggle
          checked={dailySummary}
          onChange={setDailySummary}
          label="Daily summary"
        />
      </SettingRow>
      <Heading>Reading</Heading>
      <div className="divide-y divide-border/60">
        <SettingRow
          label="Weekly reading goal"
          detail="Papers to finish each week."
        >
          <Toggle
            checked={goal > 0}
            onChange={(on) => setGoal(on ? 3 : 0)}
            label="Weekly reading goal"
          />
        </SettingRow>
        {goal > 0 && (
          <SettingRow label="Papers a week">
            <Input
              type="number"
              min={1}
              max={50}
              value={goal}
              onChange={(e) => setGoal(Number(e.target.value) || 1)}
              className="h-7 w-20 text-xs"
              aria-label="Papers a week"
            />
          </SettingRow>
        )}
      </div>
      <Heading>Eisenhower matrix</Heading>
      <div className="divide-y divide-border/60">
        <SettingRow
          label="Urgent"
          detail="Tasks due within this many days, or overdue."
        >
          <Input
            type="number"
            min={0}
            max={30}
            value={urgentDays}
            onChange={(e) => setUrgentDays(Number(e.target.value) || 0)}
            className="h-7 w-16 text-xs"
            aria-label="Urgent within days"
          />
          <span className="text-muted-foreground text-xs">days</span>
        </SettingRow>
        <SettingRow
          label="Important"
          detail="Tasks at this priority or higher."
        >
          <Segmented
            label="Important from"
            value={importantFrom}
            options={IMPORTANT_FROM}
            onChange={setImportantFrom}
          />
        </SettingRow>
      </div>
    </div>
  );
}

function EditorSettings() {
  const vimMode = useSettingsStore((s) => s.vimMode);
  const setVimMode = useSettingsStore((s) => s.setVimMode);
  const grammar = useSettingsStore((s) => s.grammarCheckEnabled);
  const setGrammar = useSettingsStore((s) => s.setGrammarCheckEnabled);
  const serverUrl = useSettingsStore((s) => s.grammarCheckServerUrl);
  const setServerUrl = useSettingsStore((s) => s.setGrammarCheckServerUrl);
  const showAnnotations = useSettingsStore((s) => s.showAnnotations);
  const setShowAnnotations = useSettingsStore((s) => s.setShowAnnotations);
  return (
    <div className="divide-y divide-border/60">
      <SettingRow label="Vim keys">
        <Toggle checked={vimMode} onChange={setVimMode} label="Vim keys" />
      </SettingRow>
      <SettingRow label="Show highlights and notes">
        <Toggle
          checked={showAnnotations}
          onChange={setShowAnnotations}
          label="Show highlights and notes"
        />
      </SettingRow>
      <SettingRow
        label="Grammar checking"
        detail="Uses LanguageTool on this computer."
      >
        <Toggle
          checked={grammar}
          onChange={setGrammar}
          label="Grammar checking"
        />
      </SettingRow>
      {grammar && (
        <SettingRow label="LanguageTool address">
          <Input
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            className="h-7 w-56 text-xs"
            aria-label="LanguageTool address"
          />
        </SettingRow>
      )}
    </div>
  );
}

function ThemeSelect({
  value,
  onChange,
  label,
}: {
  value: PdfTheme;
  onChange: (theme: PdfTheme) => void;
  label: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PdfTheme)}>
      <SelectTrigger size="sm" className="h-7! w-32 text-xs" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PDF_THEMES.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            {t.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PdfSettings() {
  const s = useSettingsStore();
  return (
    <div className="divide-y divide-border/60">
      <SettingRow label="Compiled document">
        <ThemeSelect
          value={s.pdfThemeMain}
          onChange={s.setPdfThemeMain}
          label="Page colors of the compiled document"
        />
      </SettingRow>
      <SettingRow label="PDFs opened in the editor">
        <ThemeSelect
          value={s.pdfThemeInline}
          onChange={s.setPdfThemeInline}
          label="Page colors of PDFs in the editor"
        />
      </SettingRow>
      <SettingRow label="Reference panel">
        <ThemeSelect
          value={s.pdfThemeReference}
          onChange={s.setPdfThemeReference}
          label="Page colors in the Reference panel"
        />
      </SettingRow>
    </div>
  );
}

function ZoteroSettings() {
  const authenticated = useZoteroStore((s) => s.isAuthenticated);
  const username = useZoteroStore((s) => s.username);
  const userID = useZoteroStore((s) => s.userID);
  const connectWithOAuth = useZoteroStore((s) => s.connectWithOAuth);
  const disconnect = useZoteroStore((s) => s.disconnect);
  const validating = useZoteroStore((s) => s.isValidating);
  const [keyDialog, setKeyDialog] = useState(false);

  return (
    <div className="divide-y divide-border/60">
      {authenticated ? (
        <SettingRow
          label={username ? `Connected as ${username}` : "Connected"}
          detail={userID ? `User ID ${userID}` : undefined}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => setKeyDialog(true)}
          >
            <KeyRoundIcon className="size-3.5" />
            Change key
          </Button>
          <Button variant="ghost" size="sm" onClick={disconnect}>
            <UnplugIcon className="size-3.5" />
            Disconnect
          </Button>
        </SettingRow>
      ) : (
        <SettingRow label="Not connected">
          <Button size="sm" onClick={connectWithOAuth} disabled={validating}>
            Connect Zotero
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setKeyDialog(true)}
          >
            <KeyRoundIcon className="size-3.5" />
            Use an API key
          </Button>
        </SettingRow>
      )}
      {authenticated && <ZoteroAppSettings />}
      {authenticated && <ZoteroTagsSettings />}
      {authenticated && <ZoteroOfflineSettings />}
      <LibraryProxySetting />
      <ZoteroApiKeyDialog open={keyDialog} onOpenChange={setKeyDialog} />
    </div>
  );
}

/** Your library's proxy, to open papers with no free copy through it. */
function LibraryProxySetting() {
  const proxy = useSettingsStore((s) => s.libraryProxy);
  const setProxy = useSettingsStore((s) => s.setLibraryProxy);
  return (
    <SettingRow
      label="Library proxy"
      detail="Papers with no free copy open through it, with your university's access."
    >
      <Input
        value={proxy}
        onChange={(e) => setProxy(e.target.value)}
        placeholder="https://proxy.uni.edu/login?url="
        className="h-7 w-64 text-xs"
        aria-label="Library proxy"
      />
    </SettingRow>
  );
}

const megabytes = (bytes: number) =>
  bytes < 1e6
    ? `${Math.max(1, Math.round(bytes / 1e3))} KB`
    : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

/** Where Zotero data comes from (the same controls as the toolbar's Zotero button). */
function ZoteroAppSettings() {
  return (
    <div className="px-5 py-3">
      <ZoteroSourceControls />
    </div>
  );
}

/**
 * Ideas and topics as Zotero tags (off unless chosen): it adds one note to
 * the Zotero library and tags on it, so it's the user's call.
 */
function ZoteroTagsSettings() {
  const on = useSettingsStore((s) => s.zoteroTagRegistry);
  const setOn = useSettingsStore((s) => s.setZoteroTagRegistry);
  return (
    <>
      <SettingRow
        label="Ideas and topics as Zotero tags"
        detail="Zotero suggests them when you tag papers."
      >
        <Toggle
          checked={on}
          onChange={setOn}
          label="Ideas and topics as Zotero tags"
        />
      </SettingRow>
      <p className="mx-5 mb-3 text-muted-foreground text-xs">
        Adds one note to your Zotero library, tagged with every idea and topic
        in your vault.
      </p>
    </>
  );
}

/** The saved library, and the PDFs kept for offline reading. */
function ZoteroOfflineSettings() {
  const apiKey = useZoteroStore((s) => s.apiKey);
  const userID = useZoteroStore((s) => s.userID);
  const mirror = useZoteroLibrary((s) => s.mirror);
  const syncing = useZoteroLibrary((s) => s.syncing);
  const keep = useSettingsStore((s) => s.keepZoteroPdfs);
  const setKeep = useSettingsStore((s) => s.setKeepZoteroPdfs);
  const [kept, setKept] = useState<{ files: number; bytes: number } | null>(
    null,
  );

  useEffect(() => {
    if (apiKey && userID) useZoteroLibrary.getState().ensure(apiKey, userID);
  }, [apiKey, userID]);
  useEffect(() => {
    pdfCacheSize().then(setKept);
  }, [keep]);

  const items = mirror ? Object.keys(mirror.items).length : 0;
  return (
    <>
      <SettingRow
        label="Library on this computer"
        detail={
          syncing && !items
            ? "Saving…"
            : `${items} item${items === 1 ? "" : "s"}, for instant search`
        }
      >
        <Button
          variant="outline"
          size="sm"
          disabled={syncing || !apiKey || !userID}
          onClick={() =>
            apiKey &&
            userID &&
            useZoteroLibrary.getState().sync(apiKey, userID, true)
          }
        >
          <RefreshCwIcon
            className={cn("size-3.5", syncing && "animate-spin")}
          />
          Update
        </Button>
      </SettingRow>
      <SettingRow
        label="Keep PDFs for offline reading"
        detail={
          kept?.files
            ? `${kept.files} PDF${kept.files === 1 ? "" : "s"}, ${megabytes(kept.bytes)}`
            : undefined
        }
      >
        {kept && kept.files > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              clearPdfCache().then(() => pdfCacheSize().then(setKept))
            }
          >
            Clear
          </Button>
        )}
        <Toggle
          checked={keep}
          onChange={setKeep}
          label="Keep PDFs for offline reading"
        />
      </SettingRow>
    </>
  );
}

function VaultSettings() {
  const source = useVaultStore((s) => s.source);
  const server = useVaultStore((s) => s.server);
  const vaultPath = useVaultStore((s) => s.vaultPath);
  const ensureVault = useVaultStore((s) => s.ensureVault);
  const useLocalFolder = useVaultStore((s) => s.useLocalFolder);
  const useServer = useVaultStore((s) => s.useServer);
  const disconnectServer = useVaultStore((s) => s.disconnectServer);
  const linkProject = useVaultStore((s) => s.linkProject);
  const projectRoot = useDocumentStore((s) => s.projectRoot);
  const projectLinked = useVaultStore((s) =>
    projectRoot ? Boolean(s.linkedProjects[projectRoot]) : false,
  );
  const [vaults, setVaults] = useState<KnownVault[]>([]);
  const [serverDialog, setServerDialog] = useState(false);

  useEffect(() => {
    ensureVault();
    if (!IS_IPAD) findObsidianVaults().then(setVaults);
  }, [ensureVault]);

  const chooseFolder = async () => {
    const selected = await openDialog({ directory: true, multiple: false });
    if (typeof selected === "string") useLocalFolder(selected);
  };

  return (
    <div className="divide-y divide-border/60">
      <SettingRow
        label="Reading from"
        detail={
          source?.kind === "server" && server
            ? `${server.url} · ${server.username}`
            : IS_IPAD
              ? "Not connected yet"
              : (vaultPath ?? "No vault chosen yet")
        }
      >
        {(source || !IS_IPAD) && (
          <span className="rounded bg-muted px-2 py-0.5 text-xs">
            {source?.kind === "server" ? "Server" : "This computer"}
          </span>
        )}
      </SettingRow>

      {/* The iPad reads it from a server only. */}
      {!IS_IPAD && (
        <SettingRow
          label="A folder on this computer"
          detail="Obsidian Sync, iCloud, Dropbox, Syncthing, Git…"
        >
          {vaults.length > 0 && (
            <Select
              value={source?.kind === "local" ? (vaultPath ?? "") : ""}
              onValueChange={(v) => v && useLocalFolder(v)}
            >
              <SelectTrigger
                size="sm"
                className="h-7! max-w-44 text-xs"
                aria-label="Obsidian vaults on this computer"
              >
                <SelectValue placeholder="Obsidian's vaults…" />
              </SelectTrigger>
              <SelectContent>
                {vaults.map((v) => (
                  <SelectItem key={v.path} value={v.path}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" size="sm" onClick={chooseFolder}>
            <FolderOpenIcon className="size-3.5" />
            Choose…
          </Button>
        </SettingRow>
      )}

      <SettingRow
        label="A WebDAV server"
        detail="Remotely Save, Nextcloud, Seafile, a NAS…"
      >
        {server ? (
          <>
            {source?.kind !== "server" && (
              <Button variant="outline" size="sm" onClick={useServer}>
                Use it
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={disconnectServer}>
              <UnplugIcon className="size-3.5" />
              Disconnect
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setServerDialog(true)}
          >
            <ServerIcon className="size-3.5" />
            Connect…
          </Button>
        )}
      </SettingRow>
      <NoteTypesSettings />
      {projectRoot && (
        <SettingRow
          label="Keep this project's note in the vault"
          detail="Citations, outline, highlights and notes."
        >
          <Toggle
            checked={projectLinked}
            onChange={(on) =>
              on
                ? linkProject(projectRoot, true)
                : void unlinkProject(projectRoot)
            }
            label="Keep this project's note in the vault"
          />
        </SettingRow>
      )}
      <ServerDialog open={serverDialog} onOpenChange={setServerDialog} />
    </div>
  );
}

/** The sections, grouped, in order. */
const SETTINGS_GROUPS: { title: string; ids: SettingsSection[] }[] = IS_IPAD
  ? // The iPad app: no writing tools, assistants or updates (AltStore
    // brings those); it reads, plans and takes notes.
    [
      { title: "General", ids: ["memory", "appearance"] },
      { title: "Reading", ids: ["pdf", "editor"] },
      { title: "Research", ids: ["planner", "vault", "zotero"] },
      { title: "Sync", ids: ["devices", "sync"] },
    ]
  : [
      { title: "General", ids: ["memory", "appearance", "updates"] },
      { title: "Writing", ids: ["editor", "pdf", "languages", "environment"] },
      { title: "Research", ids: ["planner", "vault", "zotero", "zotero-sync"] },
      { title: "AI", ids: ["provider", "ai-usage", "skills"] },
      { title: "Sync", ids: ["sync", "devices"] },
    ];

/** Settings: the sections down the side, the chosen one beside them. */
export function SettingsView({
  section,
  onSectionChange,
  compact = false,
}: {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  /** Tighter spacing, for the window over a project. */
  compact?: boolean;
}) {
  const [appVersion, setAppVersion] = useState("");
  const isClaudeReady = useClaudeSetupStore((s) => s.status === "ready");
  const updateChannel = useSettingsStore((s) => s.updateChannel);
  const readingGoal = useSettingsStore((s) => s.readingGoal);
  const vim = useSettingsStore((s) => s.vimMode);
  const { theme = "system" } = useTheme();
  const pdfTheme = useSettingsStore((s) => s.pdfThemeMain);
  // Connected without a name (a key alone) still reads "Connected".
  const zoteroUser = useZoteroStore((s) =>
    s.isAuthenticated ? s.username || "Connected" : null,
  );
  const vaultKind = useVaultStore((s) => s.source?.kind ?? null);
  const zoteroSync = useSettingsStore((s) => s.zoteroAutoVault);
  const languagePacks = useLanguagePacksStore((s) => s.packs);
  const refreshLanguagePacks = useLanguagePacksStore((s) => s.refresh);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
    refreshLanguagePacks();
  }, [refreshLanguagePacks]);

  const linkedCount = useLibraryStore((s) => s.devices.length);
  const memory = useSettingsStore((s) => s.memory);
  const memoryFresh =
    memory?.start === "home" &&
    memory.library === "home" &&
    memory.vaultLibrary === "home" &&
    memory.vaultProject !== "last";
  const aiEntries = useAiUsage((s) => s.entries);
  const aiPrices = useAiUsage((s) => s.prices);
  const aiToday = `$${summarize(aiEntries, startOfToday(), aiPrices).costUsd.toFixed(2)} billed today`;
  const sections: {
    id: SettingsSection;
    label: string;
    meta: string;
    icon: typeof KeyRoundIcon;
    body: ReactNode;
    flush?: boolean;
  }[] = [
    {
      id: "provider",
      label: "Accounts",
      meta: isClaudeReady ? "Ready" : "Setup",
      icon: KeyRoundIcon,
      body: (
        <>
          <Suspense fallback={null}>
            <ClaudeSetup variant="embedded" />
          </Suspense>
          <AgentAccounts />
        </>
      ),
      flush: true,
    },
    {
      id: "ai-usage",
      label: "Usage",
      meta: aiToday,
      icon: GaugeIcon,
      body: <AiUsageSettings />,
      flush: true,
    },
    {
      id: "skills",
      label: "Skills",
      meta: "Per assistant",
      icon: SparklesIcon,
      body: <SkillsSettings />,
      flush: true,
    },
    {
      id: "appearance",
      label: "Appearance",
      meta:
        APP_THEMES.find((t) => t.id === theme)?.label ??
        (theme === "custom" ? "Custom" : "System"),
      icon: PaletteIcon,
      body: <ThemeGrid />,
      flush: true,
    },
    {
      id: "editor",
      label: "Editor",
      meta: vim ? "Vim keys" : "Standard keys",
      icon: PenLineIcon,
      body: <EditorSettings />,
      flush: true,
    },
    {
      id: "pdf",
      label: "PDF viewer",
      meta: PDF_THEMES.find((t) => t.id === pdfTheme)?.label ?? "Light",
      icon: FileTextIcon,
      body: <PdfSettings />,
      flush: true,
    },
    {
      id: "zotero",
      label: "Zotero",
      meta: zoteroUser ?? "Not connected",
      icon: BookOpenIcon,
      body: <ZoteroSettings />,
      flush: true,
    },
    {
      id: "vault",
      label: "Vault",
      meta:
        vaultKind === "server"
          ? "Server"
          : vaultKind
            ? "This computer"
            : "Not set",
      icon: NotebookTextIcon,
      body: <VaultSettings />,
      flush: true,
    },
    {
      id: "zotero-sync",
      label: "Zotero notes",
      meta: zoteroSync ? "On" : "Off",
      icon: RefreshCwIcon,
      body: <ZoteroSyncSettings />,
      flush: true,
    },
    {
      id: "sync",
      label: "Sharing",
      meta: "Shared projects",
      icon: RefreshCwIcon,
      body: <SyncSettingsSection />,
      flush: true,
    },
    {
      id: "environment",
      label: "Tools",
      meta: "Python, grammar",
      icon: CheckCircle2Icon,
      body: <EnvironmentStatus appVersion={appVersion} />,
      flush: true,
    },
    {
      id: "languages",
      label: "Spelling",
      meta: languagePacks.length
        ? `${languagePacks.filter((p) => p.installed || p.systemSupported).length} of ${languagePacks.length}`
        : "Dictionaries",
      icon: LanguagesIcon,
      body: <LanguagePacksSettings />,
      flush: true,
    },
    {
      id: "planner",
      label: "Planner",
      meta: readingGoal ? `${readingGoal} papers a week` : "Summary, matrix",
      icon: ListTodoIcon,
      body: <PlannerSettings />,
      flush: true,
    },
    {
      id: "devices",
      label: "Devices",
      meta: linkedCount ? `${linkedCount} linked` : "Not linked",
      icon: LaptopIcon,
      body: <LinkedDevices />,
      flush: true,
    },
    {
      id: "memory",
      label: "General",
      meta: memoryFresh ? "Start fresh" : "Where you left off",
      icon: SlidersHorizontalIcon,
      body: <MemorySettings />,
      flush: true,
    },
    {
      id: "updates",
      label: "Updates",
      meta: updateChannel === "test" ? "Test" : "Release",
      icon: DownloadIcon,
      body: <UpdateSettings appVersion={appVersion} />,
      flush: true,
    },
  ];
  // In groups, so related settings sit together.
  const ordered = SETTINGS_GROUPS.flatMap(({ title, ids }) =>
    ids.flatMap((id, i) => {
      const s = sections.find((x) => x.id === id);
      return s ? [{ ...s, heading: i === 0 ? title : undefined }] : [];
    }),
  );
  // Only a listed section (the iPad app lists fewer).
  const current = ordered.find((s) => s.id === section) ?? ordered[0];

  return (
    <div
      className={
        compact
          ? "grid h-full min-h-0 grid-cols-[12rem_minmax(0,1fr)] gap-5"
          : "mx-auto grid w-full max-w-6xl grid-cols-1 gap-6 px-8 py-7 lg:grid-cols-[13rem_minmax(0,1fr)]"
      }
    >
      <aside className="space-y-1 overflow-y-auto border-border/60 border-r pr-4">
        {ordered.map((s) => (
          <div key={s.id}>
            {s.heading && (
              <p className="px-2 pt-3 pb-1 font-medium text-[11px] text-muted-foreground uppercase tracking-wide first:pt-0">
                {s.heading}
              </p>
            )}
            <SettingsDetailButton
              active={s.id === current.id}
              icon={s.icon}
              label={s.label}
              meta={s.meta}
              onClick={() => onSectionChange(s.id)}
            />
          </div>
        ))}
      </aside>
      <div className="min-h-0 min-w-0 overflow-y-auto">
        <SettingsPanel
          title={current.label}
          icon={current.icon}
          contentClassName={current.flush ? "p-0" : undefined}
        >
          <PanelBoundary name={current.label} resetKeys={[current.id]}>
            {current.body}
          </PanelBoundary>
        </SettingsPanel>
      </div>
    </div>
  );
}

/** Settings over an open project: ⌘, or the gear in the sidebar. */
export function SettingsWindow() {
  const open = useSettingsWindow((s) => s.open);
  const section = useSettingsWindow((s) => s.section);
  const show = useSettingsWindow((s) => s.show);
  const close = useSettingsWindow((s) => s.close);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? show() : close())}>
      <DialogContent
        className="flex h-[min(80vh,720px)] w-[min(92vw,960px)] max-w-none flex-col gap-3 sm:max-w-none"
        // Focusing the first section would ring it while another is shown.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogTitle>Settings</DialogTitle>
        <div className="min-h-0 flex-1">
          <SettingsView
            section={section}
            onSectionChange={(s) => show(s)}
            compact
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
