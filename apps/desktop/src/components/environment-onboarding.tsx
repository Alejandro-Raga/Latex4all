import {
  type ComponentType,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import {
  AlertCircleIcon,
  BookMarkedIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  CircleIcon,
  DownloadIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  KeyRoundIcon,
  LinkIcon,
  Loader2Icon,
  PlayIcon,
  RefreshCwIcon,
  SpellCheckIcon,
  TerminalIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ClaudeSetup } from "@/components/claude-setup";
import { ZoteroApiKeyDialog } from "@/components/workspace/zotero-api-key-dialog";
import { useClaudeSetupStore } from "@/stores/claude-setup-store";
import { useDictionaryStore } from "@/stores/dictionary-store";
import { useLanguageToolStore } from "@/stores/language-tool-store";
import { appIconSrc } from "@/lib/app-icon";
import { useSettingsStore } from "@/stores/settings-store";
import { useUvSetupStore } from "@/stores/uv-setup-store";
import { useZoteroStore } from "@/stores/zotero-store";
import { cn } from "@/lib/utils";

type SetupItemState = "ready" | "loading" | "blocked" | "error";

interface SkillsStatus {
  installed: boolean;
  skill_count: number;
  location: string;
}

export function EnvironmentOnboarding() {
  const [initialCheckComplete, setInitialCheckComplete] = useState(false);
  const keepOpenDuringCheckRef = useRef(false);
  const [hasOpenedForSetup, setHasOpenedForSetup] = useState(false);
  const [completedDismissed, setCompletedDismissed] = useState(false);
  // Closed with the X before setup was finished. Unlike `completedDismissed`
  // this isn't reset when something needs attention again, so a re-check
  // can't pop the dialog back up; it returns on the next launch.
  const [closedByUser, setClosedByUser] = useState(false);
  const [providerDialogOpen, setProviderDialogOpen] = useState(false);
  const [skillsStatus, setSkillsStatus] = useState<SkillsStatus | null>(null);
  const [skillsChecking, setSkillsChecking] = useState(true);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [skillsDialogOpen, setSkillsDialogOpen] = useState(false);
  const [zoteroApiKeyDialogOpen, setZoteroApiKeyDialogOpen] = useState(false);
  const [SkillsOnboardingComponent, setSkillsOnboardingComponent] =
    useState<ComponentType<{ onClose: () => void }> | null>(null);

  const claudeStatus = useClaudeSetupStore((s) => s.status);
  const claudeVersion = useClaudeSetupStore((s) => s.version);
  const claudeError = useClaudeSetupStore((s) => s.error);
  const isClaudeInstalling = useClaudeSetupStore((s) => s.isInstalling);
  const providerKind = useClaudeSetupStore((s) => s.providerKind);
  const claudeProviderConfigured = useClaudeSetupStore(
    (s) => s.claudeProviderConfigured,
  );
  const openAiCredentials = useClaudeSetupStore((s) => s.openAiCredentials);
  const checkClaudeStatus = useClaudeSetupStore((s) => s.checkStatus);
  const installClaude = useClaudeSetupStore((s) => s.install);

  const uvStatus = useUvSetupStore((s) => s.status);
  const uvVersion = useUvSetupStore((s) => s.version);
  const uvError = useUvSetupStore((s) => s.error);
  const isUvInstalling = useUvSetupStore((s) => s.isInstalling);
  const checkUvStatus = useUvSetupStore((s) => s.checkStatus);
  const installUv = useUvSetupStore((s) => s.install);
  const finishUvInstall = useUvSetupStore((s) => s._finishInstall);

  // Grammar checking and Zotero are optional conveniences: they are offered
  // here but deliberately excluded from `needsAttention`, so neither a 300 MB
  // download nor a Zotero account is ever required to reach the workspace.
  const grammarStatus = useLanguageToolStore((s) => s.status);
  const grammarError = useLanguageToolStore((s) => s.error);
  const grammarProgress = useLanguageToolStore((s) => s.progress);
  const isGrammarInstalling = useLanguageToolStore((s) => s.isInstalling);
  const isGrammarStarting = useLanguageToolStore((s) => s.isStarting);
  const grammarExternallyManaged = useLanguageToolStore(
    (s) => s.externallyManaged,
  );
  const checkGrammarStatus = useLanguageToolStore((s) => s.checkStatus);
  const dictionaryStatus = useDictionaryStore((s) => s.status);
  const dictionarySource = useDictionaryStore((s) => s.source);
  const dictionaryVersion = useDictionaryStore((s) => s.version);
  const dictionaryError = useDictionaryStore((s) => s.error);
  const dictionaryProgress = useDictionaryStore((s) => s.progress);
  const isDictionaryInstalling = useDictionaryStore((s) => s.isInstalling);
  const hasSystemDictionary = useDictionaryStore((s) => s.hasSystemDictionary);
  const checkDictionaryStatus = useDictionaryStore((s) => s.checkStatus);
  const installDictionary = useDictionaryStore((s) => s.install);
  const installGrammar = useLanguageToolStore((s) => s.install);
  const startGrammar = useLanguageToolStore((s) => s.start);
  const grammarCheckEnabled = useSettingsStore((s) => s.grammarCheckEnabled);
  const appIcon = useSettingsStore((s) => s.appIcon);

  const zoteroConnected = useZoteroStore((s) => s.isAuthenticated);
  const zoteroUsername = useZoteroStore((s) => s.username);
  const zoteroValidating = useZoteroStore((s) => s.isValidating);
  const zoteroError = useZoteroStore((s) => s.error);
  const connectZotero = useZoteroStore((s) => s.connectWithOAuth);

  /**
   * OAuth needs consumer credentials baked in at build time, which a build made
   * without ZOTERO_CONSUMER_KEY/SECRET simply doesn't have. Rather than leaving
   * the user at a dead end, fall back to a personal API key — which needs no
   * registered application — whenever the handshake doesn't complete.
   */
  const handleConnectZotero = useCallback(async () => {
    const connected = await connectZotero();
    if (!connected) {
      setZoteroApiKeyDialogOpen(true);
    }
  }, [connectZotero]);

  const checkSkillsStatus = useCallback(async () => {
    setSkillsChecking(true);
    setSkillsError(null);
    try {
      const status = await invoke<SkillsStatus>("check_skills_installed", {
        projectPath: null,
      });
      setSkillsStatus(status);
    } catch (err) {
      setSkillsStatus(null);
      setSkillsError(String(err));
    } finally {
      setSkillsChecking(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    Promise.allSettled([
      checkClaudeStatus(),
      checkUvStatus(),
      checkSkillsStatus(),
      checkGrammarStatus(),
      checkDictionaryStatus(),
    ]).finally(() => {
      if (!cancelled) {
        setInitialCheckComplete(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    checkClaudeStatus,
    checkDictionaryStatus,
    checkGrammarStatus,
    checkSkillsStatus,
    checkUvStatus,
  ]);

  // Grammar checking is a persisted preference, but the server behind it dies
  // with the app. Without this the setting would silently stop working after a
  // restart, since Setup only reappears when something *required* is missing.
  const grammarAutoStartRef = useRef(false);
  useEffect(() => {
    if (grammarAutoStartRef.current) return;
    if (!grammarCheckEnabled || grammarStatus !== "stopped") return;
    grammarAutoStartRef.current = true;
    startGrammar();
  }, [grammarCheckEnabled, grammarStatus, startGrammar]);

  useEffect(() => {
    const unlisten = listen<boolean>("uv-install-complete", (event) => {
      finishUvInstall(event.payload);
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [finishUvInstall]);

  const isClaudeInstalled =
    claudeStatus === "ready" || claudeStatus === "not-authenticated";
  const isClaudeReady = claudeStatus === "ready";
  const isUvReady = uvStatus === "ready";
  const isSkillsReady = !!skillsStatus?.installed;
  const claudeNeedsAttention =
    isClaudeInstalling || (claudeStatus !== "checking" && !isClaudeReady);
  const uvNeedsAttention =
    isUvInstalling || (uvStatus !== "checking" && !isUvReady);
  const skillsNeedsAttention =
    !skillsChecking && (!isSkillsReady || !!skillsError);
  const needsAttention =
    claudeNeedsAttention || uvNeedsAttention || skillsNeedsAttention;
  const isCheckingSetup =
    claudeStatus === "checking" || uvStatus === "checking" || skillsChecking;
  const setupComplete =
    initialCheckComplete && !needsAttention && !isCheckingSetup;
  const shouldShow =
    initialCheckComplete &&
    !completedDismissed &&
    !closedByUser &&
    (needsAttention ||
      (isCheckingSetup && keepOpenDuringCheckRef.current) ||
      hasOpenedForSetup);

  useEffect(() => {
    if (needsAttention) {
      keepOpenDuringCheckRef.current = true;
      setHasOpenedForSetup(true);
      setCompletedDismissed(false);
      return;
    }

    if (!isCheckingSetup) {
      keepOpenDuringCheckRef.current = false;
    }
  }, [isCheckingSetup, needsAttention]);

  const handleDone = () => {
    if (!setupComplete) return;
    keepOpenDuringCheckRef.current = false;
    setHasOpenedForSetup(false);
    setCompletedDismissed(true);
  };

  const openSkillsDialog = () => {
    setSkillsDialogOpen(true);
    if (!SkillsOnboardingComponent) {
      import(
        "@/components/scientific-skills/scientific-skills-onboarding"
      ).then((mod) =>
        setSkillsOnboardingComponent(() => mod.ScientificSkillsOnboarding),
      );
    }
  };

  const providerDetail = useMemo(() => {
    if (!isClaudeInstalled) {
      return "Install Claude Code before adding a provider";
    }
    if (!isClaudeReady) {
      return "Add an API key or sign in";
    }
    const openAiProviderCount = Math.max(
      openAiCredentials.length,
      providerKind === "openai-compatible" ? 1 : 0,
    );
    const includesClaudeProvider =
      claudeProviderConfigured || providerKind === "claude-code";
    const count = openAiProviderCount + (includesClaudeProvider ? 1 : 0);
    return `${count} provider${count === 1 ? "" : "s"} configured`;
  }, [
    claudeProviderConfigured,
    isClaudeInstalled,
    isClaudeReady,
    openAiCredentials.length,
    providerKind,
  ]);

  return (
    <>
      <Dialog
        open={shouldShow}
        onOpenChange={(open) => {
          if (!open) setClosedByUser(true);
        }}
      >
        <DialogContent
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="flex max-h-[calc(100dvh-2rem)] w-[min(29rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-2xl border-border/70 p-0 shadow-xl sm:max-w-none"
        >
          {/* Scrolls on short windows so Done never ends up off-screen —
              there is no other way out of this dialog. */}
          <div className="flex shrink-0 flex-col items-center px-6 pt-6 pb-4 text-center">
            <img
              src={appIconSrc(appIcon)}
              alt="Latex4All"
              className="size-14 object-contain"
            />
            <DialogHeader className="mt-3 items-center gap-1.5 text-center">
              <DialogTitle className="font-semibold text-xl">
                Latex4All
              </DialogTitle>
              <DialogDescription className="max-w-sm text-sm leading-relaxed">
                Set up the tools and AI provider the workspace needs.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="min-h-0 overflow-y-auto px-4.5 pb-3">
            <div className="space-y-1.5">
              <SetupItem
                state={
                  isClaudeInstalling || claudeStatus === "checking"
                    ? "loading"
                    : claudeStatus === "error"
                      ? "error"
                      : isClaudeInstalled
                        ? "ready"
                        : "blocked"
                }
                icon={TerminalIcon}
                title="Claude Code"
                detail={
                  isClaudeInstalling
                    ? "Installing…"
                    : claudeStatus === "checking"
                      ? "Checking…"
                      : claudeStatus === "missing-git"
                        ? "Git for Windows is required first"
                        : claudeStatus === "not-installed"
                          ? "Required for AI writing"
                          : claudeStatus === "error"
                            ? claudeError || "Installation needs attention"
                            : claudeVersion
                              ? `Installed ${claudeVersion}`
                              : "Installed"
                }
                action={
                  claudeStatus === "missing-git"
                    ? {
                        label: "Git",
                        icon: GitBranchIcon,
                        onClick: () => {
                          shellOpen("https://git-scm.com/downloads/win");
                        },
                      }
                    : claudeStatus === "not-installed" ||
                        claudeStatus === "error"
                      ? {
                          label: isClaudeInstalling ? "Installing" : "Install",
                          icon: isClaudeInstalling ? Loader2Icon : DownloadIcon,
                          loading: isClaudeInstalling,
                          onClick: installClaude,
                        }
                      : {
                          label: "Check",
                          icon: RefreshCwIcon,
                          onClick: checkClaudeStatus,
                        }
                }
              />

              <SetupItem
                state={
                  isUvInstalling || uvStatus === "checking"
                    ? "loading"
                    : uvStatus === "error"
                      ? "error"
                      : isUvReady
                        ? "ready"
                        : "blocked"
                }
                icon={TerminalIcon}
                title="Python (uv)"
                detail={
                  isUvInstalling
                    ? "Installing…"
                    : uvStatus === "checking"
                      ? "Checking…"
                      : uvStatus === "not-installed"
                        ? "Required for Python workflows"
                        : uvStatus === "error"
                          ? uvError || "Installation needs attention"
                          : uvVersion || "Installed"
                }
                action={
                  uvStatus === "not-installed" || uvStatus === "error"
                    ? {
                        label: isUvInstalling ? "Installing" : "Install",
                        icon: isUvInstalling ? Loader2Icon : DownloadIcon,
                        loading: isUvInstalling,
                        onClick: installUv,
                      }
                    : {
                        label: "Check",
                        icon: RefreshCwIcon,
                        onClick: checkUvStatus,
                      }
                }
              />

              <SetupItem
                state={
                  claudeStatus === "checking"
                    ? "loading"
                    : claudeStatus === "error"
                      ? "error"
                      : isClaudeReady
                        ? "ready"
                        : "blocked"
                }
                icon={KeyRoundIcon}
                title="AI Provider"
                detail={providerDetail}
                action={
                  isClaudeInstalled
                    ? {
                        label: isClaudeReady ? "Manage" : "Configure",
                        icon: KeyRoundIcon,
                        onClick: () => setProviderDialogOpen(true),
                      }
                    : {
                        label: "Locked",
                        icon: KeyRoundIcon,
                        disabled: true,
                      }
                }
              />

              <SetupItem
                state={
                  skillsChecking
                    ? "loading"
                    : skillsError
                      ? "error"
                      : isSkillsReady
                        ? "ready"
                        : "blocked"
                }
                icon={FlaskConicalIcon}
                title="Scientific skills"
                detail={
                  skillsChecking
                    ? "Checking…"
                    : skillsError
                      ? skillsError
                      : isSkillsReady
                        ? `${skillsStatus?.skill_count ?? 0} skills installed`
                        : "Required for scientific writing"
                }
                action={
                  skillsError
                    ? {
                        label: "Check",
                        icon: RefreshCwIcon,
                        onClick: checkSkillsStatus,
                      }
                    : {
                        label: isSkillsReady ? "Manage" : "Install",
                        icon: isSkillsReady ? FlaskConicalIcon : DownloadIcon,
                        onClick: openSkillsDialog,
                        disabled: skillsChecking,
                      }
                }
              />

              <SetupItem
                optional
                state={
                  isGrammarInstalling ||
                  isGrammarStarting ||
                  grammarStatus === "checking"
                    ? "loading"
                    : grammarStatus === "error"
                      ? "error"
                      : grammarStatus === "ready"
                        ? "ready"
                        : "blocked"
                }
                icon={SpellCheckIcon}
                title="Grammar checker"
                detail={
                  isGrammarInstalling
                    ? (grammarProgress?.message ?? "Downloading…")
                    : isGrammarStarting
                      ? "Starting server…"
                      : grammarStatus === "checking"
                        ? "Checking…"
                        : grammarStatus === "error"
                          ? (grammarError ?? "Setup needs attention")
                          : grammarStatus === "ready"
                            ? grammarExternallyManaged
                              ? "Running (started outside Latex4All)"
                              : "Running"
                            : grammarStatus === "stopped"
                              ? "Installed - server not running"
                              : "Adds grammar and style checks (~300 MB)"
                }
                action={
                  grammarStatus === "ready"
                    ? {
                        label: "Check",
                        icon: RefreshCwIcon,
                        onClick: checkGrammarStatus,
                      }
                    : grammarStatus === "stopped"
                      ? {
                          label: isGrammarStarting ? "Starting" : "Start",
                          icon: isGrammarStarting ? Loader2Icon : PlayIcon,
                          loading: isGrammarStarting,
                          onClick: startGrammar,
                        }
                      : {
                          label: isGrammarInstalling ? "Installing" : "Install",
                          icon: isGrammarInstalling
                            ? Loader2Icon
                            : DownloadIcon,
                          loading: isGrammarInstalling,
                          onClick: installGrammar,
                        }
                }
              />

              <SetupItem
                optional
                state={
                  isDictionaryInstalling || dictionaryStatus === "checking"
                    ? "loading"
                    : dictionaryStatus === "error"
                      ? "error"
                      : dictionaryStatus === "ready"
                        ? "ready"
                        : "blocked"
                }
                icon={BookOpenIcon}
                title="Dictionary"
                detail={
                  isDictionaryInstalling
                    ? (dictionaryProgress?.message ?? "Downloading…")
                    : dictionaryStatus === "checking"
                      ? "Checking…"
                      : dictionaryStatus === "error"
                        ? (dictionaryError ?? "Setup needs attention")
                        : dictionaryStatus === "ready"
                          ? dictionarySource === "user"
                            ? `WordNet ${dictionaryVersion ?? ""} (downloaded)`.trim()
                            : hasSystemDictionary
                              ? "System dictionary, plus bundled thesaurus"
                              : "Bundled with the app"
                          : "Right-click definitions and synonyms (~16 MB)"
                }
                action={
                  dictionaryStatus === "ready"
                    ? {
                        label: "Check",
                        icon: RefreshCwIcon,
                        onClick: checkDictionaryStatus,
                      }
                    : {
                        label: isDictionaryInstalling
                          ? "Installing"
                          : "Install",
                        icon: isDictionaryInstalling
                          ? Loader2Icon
                          : DownloadIcon,
                        loading: isDictionaryInstalling,
                        onClick: () => {
                          installDictionary().catch(() => {
                            // Surfaced in `detail` via the store's error state.
                          });
                        },
                      }
                }
              />

              <SetupItem
                optional
                state={
                  zoteroValidating
                    ? "loading"
                    : zoteroError
                      ? "error"
                      : zoteroConnected
                        ? "ready"
                        : "blocked"
                }
                icon={BookMarkedIcon}
                title="Zotero"
                detail={
                  zoteroValidating
                    ? "Waiting for authorization in your browser…"
                    : zoteroError
                      ? zoteroError
                      : zoteroConnected
                        ? `Connected as ${zoteroUsername || "your account"}`
                        : "Sync citations from your reference library"
                }
                action={
                  zoteroConnected
                    ? {
                        label: "Connected",
                        icon: CheckCircle2Icon,
                        disabled: true,
                      }
                    : {
                        label: zoteroValidating ? "Waiting" : "Connect",
                        icon: zoteroValidating ? Loader2Icon : LinkIcon,
                        loading: zoteroValidating,
                        onClick: () => {
                          handleConnectZotero();
                        },
                      }
                }
              />
            </div>
          </div>

          <div className="flex shrink-0 justify-center px-6 pt-1 pb-4">
            <Button
              disabled={!setupComplete}
              className="h-10 min-w-28 justify-center rounded-full px-7"
              onClick={handleDone}
            >
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={providerDialogOpen} onOpenChange={setProviderDialogOpen}>
        <DialogContent className="max-h-[85vh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto overflow-x-hidden sm:max-w-none">
          <DialogHeader>
            <DialogTitle>Add AI Provider</DialogTitle>
            <DialogDescription>
              Set up Claude or another AI provider.
            </DialogDescription>
          </DialogHeader>
          <ClaudeSetup
            variant="provider-dialog"
            onCancel={() => setProviderDialogOpen(false)}
            onSaved={() => {
              setProviderDialogOpen(false);
              checkClaudeStatus();
            }}
          />
        </DialogContent>
      </Dialog>

      <ZoteroApiKeyDialog
        open={zoteroApiKeyDialogOpen}
        onOpenChange={setZoteroApiKeyDialogOpen}
      />

      {skillsDialogOpen && SkillsOnboardingComponent && (
        <SkillsOnboardingComponent
          onClose={() => {
            setSkillsDialogOpen(false);
            checkSkillsStatus();
          }}
        />
      )}
    </>
  );
}

function SetupItem({
  state,
  icon: Icon,
  title,
  detail,
  action,
  optional = false,
}: {
  state: SetupItemState;
  icon: typeof TerminalIcon;
  title: string;
  detail: string;
  /** Nice to have rather than required — never blocks finishing setup. */
  optional?: boolean;
  action?: {
    label: string;
    icon: typeof TerminalIcon;
    onClick?: () => void;
    loading?: boolean;
    disabled?: boolean;
  };
}) {
  const ActionIcon = action?.icon;

  return (
    <div className="grid min-h-[3.75rem] w-full max-w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-2.5 overflow-hidden rounded-xl bg-muted/35 px-3 py-2.5 transition-colors hover:bg-muted/50">
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center",
          state === "ready" && "text-green-600 dark:text-green-400",
          state === "loading" && "text-muted-foreground",
          state === "blocked" && "text-muted-foreground/75",
          state === "error" && "text-destructive",
        )}
      >
        {state === "ready" ? (
          <CheckCircle2Icon className="size-6" />
        ) : state === "loading" ? (
          <Loader2Icon className="size-5 animate-spin" />
        ) : state === "error" ? (
          <AlertCircleIcon className="size-5" />
        ) : (
          <Icon className="size-5" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold text-sm">{title}</span>
          {state === "blocked" &&
            (optional ? (
              <span className="shrink-0 text-muted-foreground/70 text-xs">
                Optional
              </span>
            ) : (
              <CircleIcon className="size-2.5 shrink-0 text-muted-foreground/50" />
            ))}
        </div>
        <p
          className={cn(
            "mt-0.5 truncate text-sm",
            state === "error" ? "text-destructive" : "text-muted-foreground",
          )}
          title={detail}
        >
          {detail}
        </p>
      </div>

      {action && (
        <Button
          type="button"
          variant={state === "ready" ? "outline" : "default"}
          size="sm"
          className="h-8 max-w-24 shrink-0 gap-1.5 rounded-lg px-2.5 text-sm"
          onClick={action.onClick}
          disabled={action.disabled || action.loading}
        >
          {ActionIcon && (
            <ActionIcon
              className={cn("size-3.5", action.loading && "animate-spin")}
            />
          )}
          {action.label}
        </Button>
      )}
    </div>
  );
}
