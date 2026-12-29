import { useRef, useState, useCallback, useEffect } from "react";
import { engineOfProvider } from "@/lib/agent-events";
import { readyEngines, useAgentAccounts } from "@/lib/agent-accounts";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Maximize2Icon,
  Minimize2Icon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import {
  projectAiDefaults,
  useClaudeChatStore,
} from "@/stores/claude-chat-store";
import { useDocumentStore } from "@/stores/document-store";
import { useClaudeEvents } from "@/hooks/use-claude-events";
import { ChatMessages, FoldedActivity } from "./chat-messages";
import { ChatComposer } from "./chat-composer";
import { ChatSessionsPanel } from "./chat-sessions-panel";
import { CompareDialog, CompareView } from "./compare-view";
import {
  CitationNotice,
  ClaudeLimitNotice,
  HandoffNotice,
  LongChatNotice,
  TurnNotice,
  WaitingNotice,
} from "./long-chat-notice";
import { ChatTabBar } from "./chat-tab-bar";

const MIN_HEIGHT = 180;
const DEFAULT_HEIGHT = 340;
/** The chat never takes more than this share of the editor pane. */
const MAX_SHARE = 0.75;
const HEIGHT_KEY = "latex4all-chat-height";
const OPEN_KEY = "latex4all-chat-open";
const IS_MAC = navigator.platform.startsWith("Mac");
const TOGGLE_KEY = IS_MAC ? "⌘J" : "Ctrl+J";

function savedHeight(): number {
  const n = Number(localStorage.getItem(HEIGHT_KEY));
  return Number.isFinite(n) && n >= MIN_HEIGHT ? n : DEFAULT_HEIGHT;
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}

/**
 * The AI chat, split under the editor: the code shrinks above it rather than
 * being covered. Folded, it is just the message box.
 */
export function ClaudeChatDrawer() {
  // Initialize event listeners for Claude streaming
  useClaudeEvents();

  const anyStreaming = useClaudeChatStore((s) =>
    s.tabs.some((t) => t.isStreaming),
  );
  const error = useClaudeChatStore((s) => s.error);
  // Each project picks up the assistant it used last.
  const projectRoot = useDocumentStore((s) => s.projectRoot);
  useEffect(() => {
    if (!projectRoot) return;
    const saved = projectAiDefaults(projectRoot);
    if (!saved) return;
    const chat = useClaudeChatStore.getState();
    if (saved.model) chat.setSelectedModel(saved.model as never);
    if (saved.effort) chat.setEffortLevel(saved.effort as never);
    if (saved.provider === undefined) return;
    // ChatGPT or Gemini only once signed in; else the choice stays as is.
    const engine = engineOfProvider(saved.provider);
    if (!engine) {
      chat.setSelectedProviderCredentialId(saved.provider);
      return;
    }
    void useAgentAccounts
      .getState()
      .refresh(engine)
      .then(() => {
        if (readyEngines(useAgentAccounts.getState().status).includes(engine)) {
          useClaudeChatStore
            .getState()
            .setSelectedProviderCredentialId(saved.provider ?? null);
        }
      });
  }, [projectRoot]);

  const [isOpen, setIsOpenState] = useState(
    () => localStorage.getItem(OPEN_KEY) === "1",
  );
  const setIsOpen = useCallback((open: boolean) => {
    setIsOpenState(open);
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  }, []);
  const [isExpanded, setIsExpanded] = useState(false);
  const [height, setHeight] = useState(savedHeight);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const heightRef = useRef(height);
  heightRef.current = height;

  const pendingAttachments = useClaudeChatStore((s) => s.pendingAttachments);

  // Opens when an answer starts or a file is attached (not again while it
  // runs, so it can be folded meanwhile).
  const wasStreamingRef = useRef(anyStreaming);
  const attachedRef = useRef(pendingAttachments.length);
  useEffect(() => {
    const started = anyStreaming && !wasStreamingRef.current;
    const attached = pendingAttachments.length > attachedRef.current;
    wasStreamingRef.current = anyStreaming;
    attachedRef.current = pendingAttachments.length;
    if (started || attached) setIsOpen(true);
  }, [anyStreaming, pendingAttachments, setIsOpen]);

  const maxHeight = () => {
    const parent = containerRef.current?.parentElement;
    return parent
      ? Math.max(MIN_HEIGHT, parent.clientHeight * MAX_SHARE)
      : DEFAULT_HEIGHT;
  };

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    const startY = e.clientY;
    const startHeight = Math.min(heightRef.current, maxHeight());

    const handleMouseMove = (e: MouseEvent) => {
      const next = Math.min(
        Math.max(startHeight + (startY - e.clientY), MIN_HEIGHT),
        maxHeight(),
      );
      heightRef.current = next;
      if (containerRef.current) {
        containerRef.current.style.height = `${next}px`;
      }
    };
    const handleMouseUp = () => {
      setIsDragging(false);
      setHeight(heightRef.current);
      localStorage.setItem(HEIGHT_KEY, String(Math.round(heightRef.current)));
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  }, []);

  const showThread = isOpen || isExpanded;
  const fold = useCallback(() => {
    setIsExpanded(false);
    setIsOpen(false);
  }, [setIsOpen]);

  // ⌘J / Ctrl+J shows or hides the chat, from anywhere.
  const showThreadRef = useRef(showThread);
  showThreadRef.current = showThread;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = IS_MAC ? e.metaKey : e.ctrlKey;
      if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j") return;
      e.preventDefault();
      if (showThreadRef.current) fold();
      else setIsOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fold, setIsOpen]);

  return (
    <div
      ref={containerRef}
      data-testid="ai-chat"
      className={cn(
        "flex shrink-0 flex-col bg-background",
        isExpanded
          ? "absolute inset-0 z-30"
          : "relative border-border border-t",
      )}
      style={
        isOpen && !isExpanded
          ? { height, minHeight: MIN_HEIGHT, maxHeight: `${MAX_SHARE * 100}%` }
          : undefined
      }
    >
      {isOpen && !isExpanded && (
        // The top edge drags to resize, like the other pane dividers.
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize chat"
          onMouseDown={handleMouseDown}
          onDoubleClick={() => {
            setHeight(DEFAULT_HEIGHT);
            localStorage.setItem(HEIGHT_KEY, String(DEFAULT_HEIGHT));
          }}
          className={cn(
            "absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize transition-colors hover:bg-primary/25",
            isDragging && "bg-primary/25",
          )}
        />
      )}

      {showThread && (
        <ChatTabBar
          actions={
            <>
              <HeaderButton
                label={isExpanded ? "Exit full size" : "Full size"}
                onClick={() => setIsExpanded(!isExpanded)}
              >
                {isExpanded ? (
                  <Minimize2Icon className="size-3.5" />
                ) : (
                  <Maximize2Icon className="size-3.5" />
                )}
              </HeaderButton>
              <HeaderButton label={`Hide chat (${TOGGLE_KEY})`} onClick={fold}>
                <ChevronDownIcon className="size-4" />
              </HeaderButton>
            </>
          }
        />
      )}

      {showThread && error && (
        <div className="mx-3 mt-2 mb-1 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-1.5 text-destructive text-xs">
          {error}
        </div>
      )}

      {/* Kept while folded, so it keeps its place in a long chat. */}
      <div
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden",
          !showThread && "hidden",
        )}
      >
        <ChatMessages />
        <ChatSessionsPanel />
        <CompareView />
      </div>

      <CompareDialog />
      {showThread && (
        <>
          <TurnNotice />
          <CitationNotice />
          <WaitingNotice />
          <HandoffNotice />
          <ClaudeLimitNotice />
          <LongChatNotice />
        </>
      )}
      {!showThread && <FoldedActivity onShow={() => setIsOpen(true)} />}
      <ChatComposer
        isOpen={isOpen}
        compact={!showThread}
        onEscape={showThread ? fold : undefined}
        trailing={
          <HeaderButton
            label={`Show chat (${TOGGLE_KEY})`}
            onClick={() => setIsOpen(true)}
          >
            <ChevronUpIcon className="size-4" />
          </HeaderButton>
        }
      />
    </div>
  );
}
