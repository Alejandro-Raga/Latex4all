import { RefObject, useCallback, useEffect, useMemo, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import {
  AlertTriangleIcon,
  Loader2Icon,
  CropIcon,
  FileTextIcon,
  ImageIcon,
  MinusIcon,
  PlusIcon,
  ExternalLinkIcon,
  XIcon,
  HighlighterIcon,
  SpellCheckIcon,
  EyeOffIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { CollabButton } from "@/components/collab/collab-button";
import { useAnnotationsStore } from "@/stores/annotations-store";
import { useChatStore } from "@/stores/chat-store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import vscodeIcon from "@/assets/vscode.svg";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { LatexRibbon } from "./latex-ribbon";
import { refreshSpellingDecorations } from "./spellcheck-extension";
import { forceGrammarRecheck } from "./grammar-check-extension";
import { useDocumentStore } from "@/stores/document-store";
import { useLanguageToolStore } from "@/stores/language-tool-store";
import { useLanguagePacksStore } from "@/stores/language-packs-store";
import { CHECK_LANGUAGES, useSettingsStore } from "@/stores/settings-store";
import { ZoteroButton } from "@/components/zotero-source-controls";

interface EditorInfo {
  id: string;
  name: string;
}

const ZOOM_OPTIONS = [
  { value: "0.5", label: "50%" },
  { value: "0.75", label: "75%" },
  { value: "1", label: "100%" },
  { value: "1.25", label: "125%" },
  { value: "1.5", label: "150%" },
  { value: "2", label: "200%" },
  { value: "3", label: "300%" },
  { value: "4", label: "400%" },
];

function OpenEditorIcon({ editor }: { editor: EditorInfo }) {
  if (editor.id === "vscode") {
    return (
      <img
        src={vscodeIcon}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="size-5"
      />
    );
  }

  return <ExternalLinkIcon className="size-4" />;
}

function getOpenEditorButtonClassName(editor: EditorInfo) {
  return editor.id === "vscode"
    ? "h-7 w-7 border border-border/70 bg-muted/30 p-1 hover:bg-muted/50"
    : undefined;
}

interface EditorToolbarProps {
  editorView: RefObject<EditorView | null>;
  fileType?: "tex" | "image";
  imageScale?: number;
  onImageScaleChange?: (scale: number) => void;
  cropMode?: boolean;
  onCropToggle?: () => void;
}

export function EditorToolbar({
  editorView,
  fileType = "tex",
  imageScale = 1,
  onImageScaleChange,
  cropMode,
  onCropToggle,
}: EditorToolbarProps) {
  const vimMode = useSettingsStore((s) => s.vimMode);
  const showAnnotations = useSettingsStore((s) => s.showAnnotations);
  const notesOpen = useAnnotationsStore((s) => s.panelOpen);
  const panelTab = useAnnotationsStore((s) => s.panelTab);
  const togglePanel = useAnnotationsStore((s) => s.togglePanel);
  const chatDays = useChatStore((s) => s.days);
  const unreadChat = useChatStore((s) => s.unread);
  const showingChat = notesOpen && panelTab === "chat" && chatDays > 0;
  const annotationSource = useAnnotationsStore((s) => s.source);
  const annotationsVersion = useAnnotationsStore((s) => s.version);
  const openNotes = useMemo(
    () =>
      annotationSource
        ?.listAll()
        .filter(
          ({ annotation }) =>
            !annotation.resolved &&
            (annotation.suggestion || annotation.comments.length > 0),
        ).length ?? 0,
    [annotationSource, annotationsVersion],
  );
  const setShowAnnotations = useSettingsStore((s) => s.setShowAnnotations);
  const setVimMode = useSettingsStore((s) => s.setVimMode);
  const grammarCheckEnabled = useSettingsStore((s) => s.grammarCheckEnabled);
  const setGrammarCheckEnabled = useSettingsStore(
    (s) => s.setGrammarCheckEnabled,
  );
  const checkLanguage = useSettingsStore((s) => s.checkLanguage);
  const setCheckLanguage = useSettingsStore((s) => s.setCheckLanguage);
  const languagePacks = useLanguagePacksStore((s) => s.packs);
  const refreshLanguagePacks = useLanguagePacksStore((s) => s.refresh);
  const installLanguagePack = useLanguagePacksStore((s) => s.install);
  const languagePackInstalling = useLanguagePacksStore((s) => s.installing);
  const grammarStatus = useLanguageToolStore((s) => s.status);
  const checkGrammarStatus = useLanguageToolStore((s) => s.checkStatus);
  const startGrammarServer = useLanguageToolStore((s) => s.start);
  const installGrammarServer = useLanguageToolStore((s) => s.install);

  /**
   * Turning grammar checking on is useless without a server behind it, and the
   * editor would otherwise just fail silently on every keystroke. So when the
   * user enables it, make sure something is actually listening: start a server
   * we already have, or offer the download if we don't. The download is ~250 MB,
   * so it stays behind an explicit confirmation.
   */
  const toggleGrammarCheck = useCallback(async () => {
    if (grammarCheckEnabled) {
      setGrammarCheckEnabled(false);
      return;
    }

    setGrammarCheckEnabled(true);
    await checkGrammarStatus();
    const status = useLanguageToolStore.getState().status;

    if (status === "ready") return;

    if (status === "stopped") {
      toast.promise(startGrammarServer(), {
        loading: "Starting the grammar server…",
        success: "Grammar checking is ready.",
        error: (err) => `Could not start the grammar server: ${err}`,
      });
      return;
    }

    toast("Grammar checking needs a one-time download", {
      description:
        "LanguageTool runs locally on your machine (about 250 MB, plus Java if you don't have it).",
      duration: 15000,
      action: {
        label: "Download",
        onClick: () => {
          toast.promise(installGrammarServer(), {
            loading: "Downloading LanguageTool…",
            success: "Grammar checking is ready.",
            error: (err) => `Setup failed: ${err}`,
          });
        },
      },
    });
  }, [
    checkGrammarStatus,
    grammarCheckEnabled,
    installGrammarServer,
    setGrammarCheckEnabled,
    startGrammarServer,
  ]);
  useEffect(() => {
    refreshLanguagePacks();
  }, [refreshLanguagePacks]);

  // Nothing can check this language: the OS has no dictionary for it and none
  // has been downloaded. Left unsaid, the document just looks free of typos.
  const activePack = languagePacks.find((pack) => pack.code === checkLanguage);
  const languageUnchecked =
    activePack !== undefined &&
    !activePack.systemSupported &&
    !activePack.installed;

  const downloadActiveLanguage = useCallback(() => {
    if (!activePack) return;
    toast.promise(installLanguagePack(activePack.code), {
      loading: `Downloading ${activePack.label}…`,
      success: `${activePack.label} is ready.`,
      error: (err) => `Could not install ${activePack.label}: ${err}`,
    });
  }, [activePack, installLanguagePack]);

  const ignoredWords = useSettingsStore((s) => s.ignoredWords);
  const removeIgnoredWord = useSettingsStore((s) => s.removeIgnoredWord);
  const handleRemoveIgnoredWord = useCallback(
    (word: string) => {
      removeIgnoredWord(word);
      const view = editorView.current;
      if (view) {
        refreshSpellingDecorations(view);
        forceGrammarRecheck(view);
      }
    },
    [removeIgnoredWord, editorView],
  );

  const fileName = useDocumentStore((s) => {
    const activeFile = s.files.find((f) => f.id === s.activeFileId);
    return activeFile?.name ?? "main.tex";
  });
  const activeFilePath = useDocumentStore((s) => {
    const activeFile = s.files.find((f) => f.id === s.activeFileId);
    return activeFile?.relativePath;
  });
  const projectRoot = useDocumentStore((s) => s.projectRoot);

  const [editors, setEditors] = useState<EditorInfo[]>([]);

  useEffect(() => {
    invoke<EditorInfo[]>("detect_editors")
      .then(setEditors)
      .catch(() => {});
  }, []);

  const openInEditor = useCallback(
    (editorId: string) => {
      if (!projectRoot) return;
      const view = editorView.current;
      const line = view
        ? view.state.doc.lineAt(view.state.selection.main.head).number
        : undefined;
      invoke("open_in_editor", {
        editorId,
        projectPath: projectRoot,
        filePath: activeFilePath,
        line,
      }).catch((err) => console.error("open_in_editor failed:", err));
    },
    [projectRoot, activeFilePath, editorView],
  );

  const zoomIn = () => onImageScaleChange?.(Math.min(4, imageScale + 0.25));
  const zoomOut = () => onImageScaleChange?.(Math.max(0.25, imageScale - 0.25));

  if (fileType === "image") {
    return (
      <div className="pane-header flex h-[calc(var(--workspace-topbar-height)+var(--titlebar-height))] min-w-0 items-center justify-between border-b px-2 pt-[var(--titlebar-height)]">
        <div className="flex min-w-0 max-w-[min(18rem,35vw)] items-center gap-1.5">
          <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
          <span
            className="min-w-0 truncate font-medium text-muted-foreground text-sm"
            title={activeFilePath ?? fileName}
          >
            {fileName}
          </span>
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={zoomOut}
            disabled={imageScale <= 0.25}
          >
            <MinusIcon className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={zoomIn}
            disabled={imageScale >= 4}
          >
            <PlusIcon className="size-3.5" />
          </Button>
          <Select
            value={imageScale.toString()}
            onValueChange={(v) => onImageScaleChange?.(Number(v))}
          >
            <SelectTrigger size="sm" className="h-6! w-auto text-xs">
              <SelectValue>{Math.round(imageScale * 100)}%</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {ZOOM_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {onCropToggle && !fileName.toLowerCase().endsWith(".svg") && (
            <>
              <div className="mx-1 h-4 w-px bg-rule" />
              <Button
                variant={cropMode ? "default" : "ghost"}
                size="sm"
                className="h-6 gap-1 px-2 text-xs"
                onClick={onCropToggle}
              >
                <CropIcon className="size-3.5" />
                Crop
              </Button>
            </>
          )}
          {editors.length === 1 && (
            <TooltipIconButton
              tooltip={`Open in ${editors[0].name}`}
              onClick={() => openInEditor(editors[0].id)}
              className={getOpenEditorButtonClassName(editors[0])}
            >
              <OpenEditorIcon editor={editors[0]} />
            </TooltipIconButton>
          )}
          {editors.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 p-1"
                  title="Open in editor"
                >
                  <ExternalLinkIcon className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {editors.map((editor) => (
                  <DropdownMenuItem
                    key={editor.id}
                    onClick={() => openInEditor(editor.id)}
                  >
                    {editor.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0">
      <div className="pane-header flex h-[calc(var(--workspace-topbar-height)+var(--titlebar-height))] min-w-0 items-center gap-1 border-b px-2 pt-[var(--titlebar-height)]">
        <div className="flex min-w-0 max-w-[min(18rem,35vw)] shrink items-center gap-1.5">
          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          <span
            className="min-w-0 truncate font-medium text-muted-foreground text-sm"
            title={activeFilePath ?? fileName}
          >
            {fileName}
          </span>
        </div>
        <div data-tauri-drag-region className="flex-1 self-stretch" />
        {/* Vim keys change what a click and typing do, so they're switched
          on in Settings; when on, this says so, and turns them off. */}
        {vimMode && (
          <Button
            variant="default"
            size="sm"
            className="h-6 gap-1 px-2 font-mono text-xs"
            onClick={() => setVimMode(false)}
            title="Vim keys are on. Click to turn them off."
          >
            Vim on ×
          </Button>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant={grammarCheckEnabled ? "secondary" : "ghost"}
              size="sm"
              className="relative h-6 shrink-0 gap-1 px-1.5 text-xs"
              title="Spelling and grammar"
              aria-label="Spelling and grammar"
            >
              <SpellCheckIcon className="size-3.5" />
              {languageUnchecked && (
                <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-500" />
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-0">
            <div className="space-y-2 border-border border-b px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm">Grammar</span>
                <Button
                  variant={grammarCheckEnabled ? "default" : "outline"}
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={toggleGrammarCheck}
                  aria-pressed={grammarCheckEnabled}
                  title={
                    grammarStatus === "ready"
                      ? "LanguageTool runs on this computer"
                      : "Runs LanguageTool on this computer; downloaded the first time"
                  }
                >
                  {grammarCheckEnabled ? "On" : "Off"}
                </Button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm">Language</span>
                <Select value={checkLanguage} onValueChange={setCheckLanguage}>
                  <SelectTrigger
                    size="sm"
                    className="h-7! w-auto text-xs"
                    aria-label="Spelling and grammar language"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHECK_LANGUAGES.map((lang) => (
                      <SelectItem key={lang.code} value={lang.code}>
                        {lang.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {languageUnchecked && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 w-full gap-1.5 text-amber-600 text-xs hover:text-amber-600 dark:text-amber-500"
                  onClick={downloadActiveLanguage}
                  disabled={languagePackInstalling !== null}
                >
                  {languagePackInstalling === activePack?.code ? (
                    <Loader2Icon className="size-3 animate-spin" />
                  ) : (
                    <AlertTriangleIcon className="size-3" />
                  )}
                  No dictionary for {activePack?.label ?? checkLanguage}:
                  download one
                </Button>
              )}
            </div>
            <div className="border-border border-b px-3 py-2">
              <p className="font-medium text-sm">
                Ignored words
                {ignoredWords.length > 0 ? ` (${ignoredWords.length})` : ""}
              </p>
              <p className="text-muted-foreground text-xs">
                Not marked as spelling mistakes.
              </p>
            </div>
            <div className="max-h-64 overflow-y-auto p-1.5">
              {ignoredWords.length === 0 ? (
                <p className="px-1.5 py-2 text-muted-foreground text-xs">
                  None yet. Right-click a misspelled word and choose Ignore.
                </p>
              ) : (
                ignoredWords.map((word) => (
                  <div
                    key={word}
                    className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted"
                  >
                    <span className="truncate">{word}</span>
                    <button
                      type="button"
                      aria-label={`Stop ignoring "${word}"`}
                      onClick={() => handleRemoveIgnoredWord(word)}
                      className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </PopoverContent>
        </Popover>
        <div className="mx-1 h-4 w-px shrink-0 bg-rule" />
        <TooltipIconButton
          tooltip={
            showAnnotations
              ? "Hide highlights and notes"
              : "Show highlights and notes"
          }
          onClick={() => setShowAnnotations(!showAnnotations)}
          className={cn(
            "shrink-0",
            !showAnnotations && "text-muted-foreground/60",
          )}
        >
          {showAnnotations ? (
            <HighlighterIcon className="size-4" />
          ) : (
            <EyeOffIcon className="size-4" />
          )}
        </TooltipIconButton>
        <Button
          variant={notesOpen && !showingChat ? "secondary" : "ghost"}
          size="sm"
          className="h-6 shrink-0 gap-1 px-1.5 text-xs"
          onClick={() => togglePanel("notes")}
          title="Notes"
          aria-label="Notes"
        >
          <MessageSquareIcon className="size-3.5" />
          {openNotes > 0 && <span>{openNotes}</span>}
        </Button>
        {chatDays > 0 && (
          <Button
            variant={showingChat ? "secondary" : "ghost"}
            size="sm"
            className="relative h-6 shrink-0 gap-1 px-1.5 text-xs"
            onClick={() => togglePanel("chat")}
            title="Chat"
            aria-label="Chat"
          >
            <MessagesSquareIcon className="size-3.5" />
            {unreadChat > 0 && !showingChat && (
              <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">
                {unreadChat}
              </span>
            )}
          </Button>
        )}
        <div className="mx-1 h-4 w-px shrink-0 bg-rule" />
        <ZoteroButton />
        <CollabButton />
        {editors.length > 0 && (
          <div className="mx-1 h-4 w-px shrink-0 bg-rule" />
        )}
        {editors.length === 1 && (
          <TooltipIconButton
            tooltip={`Open in ${editors[0].name}`}
            onClick={() => openInEditor(editors[0].id)}
            className={getOpenEditorButtonClassName(editors[0])}
          >
            <OpenEditorIcon editor={editors[0]} />
          </TooltipIconButton>
        )}
        {editors.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 p-1"
                title="Open in editor"
              >
                <ExternalLinkIcon className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {editors.map((editor) => (
                <DropdownMenuItem
                  key={editor.id}
                  onClick={() => openInEditor(editor.id)}
                >
                  {editor.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {/* The ribbon: a row of its own, all the pane's width. Scrolls sideways
        when narrow, fading out where it's cut off. */}
      <div className="tool-row h-9 border-b">
        <div
          data-scroll-sideways
          role="toolbar"
          aria-label="Formatting"
          className="scrollbar-none flex h-full min-w-0 items-center gap-1 overflow-x-auto px-2 pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)] [&>*]:shrink-0 [&_button]:h-7 [&_button]:min-w-7"
        >
          <LatexRibbon editorView={editorView} />
        </div>
      </div>
    </div>
  );
}
