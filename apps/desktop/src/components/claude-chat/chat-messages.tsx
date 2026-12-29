import {
  type FC,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  contextTokens,
  isBilled,
  type ResultUsage,
  usageEntry,
} from "@/lib/ai-usage";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  CornerDownRightIcon,
  LoaderIcon,
} from "lucide-react";
import {
  useClaudeChatStore,
  type ClaudeStreamMessage,
  type ContentBlock,
  type QueuedGuidance,
} from "@/stores/claude-chat-store";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { cn } from "@/lib/utils";
import { MarkdownRenderer } from "./markdown-renderer";
import { ThinkingWidget, ToolWidget } from "./tool-widgets";

// ─── Streaming Indicator (isolated to prevent re-render storms) ───

/** Past this with no answer, Stop is pointed out (a stuck request). */
const SLOW_SECONDS = 90;
/** A command running this long gets a word that it is working, not stuck. */
const LONG_COMMAND_SECONDS = 30;

/** A tool Claude has started and that hasn't answered yet. */
export interface RunningTool {
  id: string;
  name: string;
  input: Record<string, unknown> | undefined;
}

const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

/** What the running tool is doing, in a few words. */
export function describeTool(tool: RunningTool): string {
  const input = tool.input ?? {};
  const str = (k: string) =>
    typeof input[k] === "string" ? (input[k] as string) : "";
  const file = (str("file_path") || str("path")).split("/").pop() ?? "";
  if (SHELL_TOOLS.has(tool.name)) {
    const what = str("description") || str("command").split("\n")[0];
    return what ? `Running: ${what}` : "Running a command";
  }
  switch (tool.name) {
    case "Read":
      return file ? `Reading ${file}` : "Reading a file";
    case "Edit":
    case "MultiEdit":
    case "Write":
      return file ? `Editing ${file}` : "Editing a file";
    case "Grep":
    case "Glob":
      return "Searching the project";
    case "WebSearch":
      return "Searching the web";
    case "WebFetch":
      return "Reading a web page";
    case "Task":
    case "Agent":
      return "A helper is working";
    default:
      return `Using ${tool.name}`;
  }
}

/** Its output only comes at the end (piped to tail, or into a file). */
export function outputAtEnd(command: string): boolean {
  return /\|\s*tail\b|[^0-9&>]>\s*[^&\s]|\s>>/.test(command);
}

export function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ${seconds % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** The tool Claude is waiting on right now, if any: the last one it asked
 * for that has no answer yet (null while it thinks or writes). */
export function useRunningTool(): RunningTool | null {
  const messages = useClaudeChatStore((s) => s.messages);
  const isStreaming = useClaudeChatStore((s) => s.isStreaming);
  return useMemo(() => {
    if (!isStreaming || !messages) return null;
    const answered = new Set<string>();
    for (const msg of messages) {
      if (msg.type === "user" && Array.isArray(msg.message?.content)) {
        for (const b of msg.message.content) {
          if (b.type === "tool_result" && b.tool_use_id)
            answered.add(b.tool_use_id);
        }
      }
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.type !== "assistant" || !Array.isArray(msg.message?.content))
        continue;
      const blocks = msg.message.content;
      for (let j = blocks.length - 1; j >= 0; j--) {
        const b = blocks[j] as ContentBlock & {
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        };
        if (b.type !== "tool_use" || !b.id) continue;
        if (answered.has(b.id)) return null;
        return { id: b.id, name: b.name ?? "tool", input: b.input };
      }
      return null;
    }
    return null;
  }, [messages, isStreaming]);
}

/** One line for the folded chat: what Claude is doing, and for how long. */
export const FoldedActivity: FC<{ onShow: () => void }> = ({ onShow }) => {
  const isStreaming = useClaudeChatStore((s) => s.isStreaming);
  const startedAt = useClaudeChatStore((s) => s.streamingStartedAt);
  const running = useRunningTool();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!isStreaming) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [isStreaming]);
  if (!isStreaming) return null;
  const secs = startedAt
    ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
    : 0;
  return (
    <button
      type="button"
      onClick={onShow}
      title="Show chat"
      className="mx-auto flex w-full max-w-[44rem] items-center gap-1.5 px-6 pt-1.5 text-left text-muted-foreground text-xs hover:text-foreground"
    >
      <LoaderIcon className="size-3 shrink-0 animate-spin" />
      <span className="min-w-0 truncate">
        {running ? describeTool(running) : "Thinking…"}
      </span>
      <span className="shrink-0 tabular-nums opacity-60">
        {formatElapsed(secs)}
      </span>
    </button>
  );
};

const StreamingIndicator: FC<{
  startedAt: number | null;
  running: RunningTool | null;
  onStop: () => void;
}> = memo(({ startedAt, running, onStop }) => {
  // When the running tool started: first seen here (the stream has no times).
  const toolStartRef = useRef<{ id: string; at: number } | null>(null);
  if (running && toolStartRef.current?.id !== running.id) {
    toolStartRef.current = { id: running.id, at: Date.now() };
  }
  const since = running ? toolStartRef.current!.at : startedAt;
  const calculateElapsed = () =>
    since ? Math.max(0, Math.floor((Date.now() - since) / 1000)) : 0;

  const [elapsed, setElapsed] = useState(calculateElapsed);

  useEffect(() => {
    setElapsed(calculateElapsed());
    const timer = setInterval(() => {
      setElapsed(calculateElapsed());
    }, 1000);
    return () => clearInterval(timer);
  }, [since]);

  const shell = running && SHELL_TOOLS.has(running.name);
  const command =
    shell && typeof running.input?.command === "string"
      ? running.input.command
      : "";
  const long = shell && elapsed >= LONG_COMMAND_SECONDS;
  // A long command is waiting on its work; Stop is offered, not urged.
  const urgeStop = !running && elapsed >= SLOW_SECONDS;

  return (
    <div className="px-1 py-1.5 text-muted-foreground" aria-live="polite">
      <div className="flex min-w-0 items-center gap-1.5">
        {running ? (
          <LoaderIcon className="size-3.5 shrink-0 animate-spin" />
        ) : (
          <div className="flex shrink-0 gap-0.5">
            <span
              className="size-1.5 animate-bounce rounded-full bg-muted-foreground/50"
              style={{ animationDelay: "0ms" }}
            />
            <span
              className="size-1.5 animate-bounce rounded-full bg-muted-foreground/50"
              style={{ animationDelay: "150ms" }}
            />
            <span
              className="size-1.5 animate-bounce rounded-full bg-muted-foreground/50"
              style={{ animationDelay: "300ms" }}
            />
          </div>
        )}
        <span className="min-w-0 truncate text-sm" title={command || undefined}>
          {running ? describeTool(running) : "Thinking…"}
        </span>
        {(running || elapsed >= 3) && (
          <span className="shrink-0 text-muted-foreground/60 text-xs tabular-nums">
            {formatElapsed(elapsed)}
          </span>
        )}
        <button
          type="button"
          onClick={onStop}
          className={cn(
            "ml-1 shrink-0 rounded px-1.5 py-0.5 text-xs hover:bg-muted",
            urgeStop
              ? "font-medium text-foreground"
              : "text-muted-foreground/60",
          )}
        >
          Stop
        </button>
      </div>
      {long && (
        <p className="mt-0.5 pl-5 text-muted-foreground/70 text-xs">
          Still running. Long jobs, like database queries, can take minutes.
          {outputAtEnd(command) && " Its output shows when it ends."}
        </p>
      )}
    </div>
  );
});

const EMPTY_PENDING_GUIDANCE: QueuedGuidance[] = [];
const THREAD_MAX_WIDTH = "max-w-[44rem]";

const MessageActions: FC<{
  text: string;
  align?: "left" | "right";
}> = ({ text, align = "left" }) => {
  const [copied, setCopied] = useState(false);
  const canCopy = text.trim().length > 0;

  const handleCopy = async () => {
    if (!canCopy) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  if (!canCopy) return null;

  return (
    <div
      className={cn(
        "flex gap-1 text-muted-foreground",
        align === "right" ? "justify-end" : "justify-start",
      )}
    >
      <TooltipIconButton
        tooltip={copied ? "Copied" : "Copy"}
        side="top"
        variant="ghost"
        size="icon"
        className="size-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={handleCopy}
      >
        {copied ? (
          <CheckIcon className="fade-in zoom-in-50 size-4 animate-in duration-200" />
        ) : (
          <CopyIcon className="fade-in zoom-in-75 size-4 animate-in duration-150" />
        )}
      </TooltipIconButton>
    </div>
  );
};

// ─── Chat Messages (main component) ───

export const ChatMessages: FC = () => {
  const messages = useClaudeChatStore((s) => s.messages) ?? [];
  const isStreaming = useClaudeChatStore((s) => s.isStreaming);
  const streamingStartedAt = useClaudeChatStore((s) => s.streamingStartedAt);
  const stopThis = useCallback(() => {
    const chat = useClaudeChatStore.getState();
    void chat.cancelExecution(chat.activeTabId);
  }, []);
  const queuedGuidance =
    useClaudeChatStore(
      (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.queuedGuidance,
    ) ?? EMPTY_PENDING_GUIDANCE;
  const pendingGuidance = useMemo(
    () => queuedGuidance.filter((guidance) => guidance.displayedInChat),
    [queuedGuidance],
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const userHasScrolledRef = useRef(false);

  // Build a map of tool_use_id → tool_result for inline display
  const toolResultMap = useMemo(() => {
    const map = new Map<string, ContentBlock>();
    for (const msg of messages) {
      if (msg.type === "user" && Array.isArray(msg.message?.content)) {
        for (const block of msg.message.content) {
          if (block.type === "tool_result" && block.tool_use_id) {
            map.set(block.tool_use_id, block);
          }
        }
      }
    }
    return map;
  }, [messages]);

  const runningTool = useRunningTool();

  // Filter displayable messages
  const displayMessages = useMemo(() => {
    // Collect all assistant text for dedup against result
    const assistantTexts = new Set<string>();
    for (const msg of messages) {
      if (msg.type === "assistant" && Array.isArray(msg.message?.content)) {
        for (const block of msg.message.content) {
          if (block.type === "text" && block.text) {
            assistantTexts.add(block.text.trim());
          }
        }
      }
    }

    return messages.flatMap((msg) => {
      const keep = (m: ClaudeStreamMessage) => [m];
      if (msg.type === "system" && msg.subtype === "init") return [];
      if (
        msg.type !== "user" &&
        msg.type !== "assistant" &&
        msg.type !== "result"
      )
        return [];
      if (msg.type === "user" && msg.message?.content) {
        if (Array.isArray(msg.message.content)) {
          const hasOnlyToolResults = msg.message.content.every(
            (b: any) => b.type === "tool_result",
          );
          if (hasOnlyToolResults) return [];
        }
      }
      if (msg.type === "result" && msg.result) {
        // Its text repeats the reply: only what it took (the usage line).
        if (assistantTexts.has(msg.result.trim())) {
          return keep({ ...msg, result: "" });
        }
      }
      return keep(msg);
    });
  }, [messages]);

  // Your last message, pinned at the top once it scrolls out of sight.
  const lastUser = useMemo(() => {
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const text = userMessageText(displayMessages[i]);
      if (text) return { index: i, text };
    }
    return null;
  }, [displayMessages]);
  const lastUserRef = useRef<HTMLDivElement>(null);
  const [lastUserAbove, setLastUserAbove] = useState(false);
  // Shown only on the way back up: reading down, the reply has the room.
  const [scrollingUp, setScrollingUp] = useState(false);
  const lastScrollTopRef = useRef(0);
  useEffect(() => {
    const el = lastUserRef.current;
    const root = viewportRef.current;
    if (!el || !root) {
      setLastUserAbove(false);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        const top = entry.rootBounds?.top ?? 0;
        setLastUserAbove(
          !entry.isIntersecting && entry.boundingClientRect.top < top,
        );
      },
      { root },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [lastUser?.index]);

  // Auto-scroll to bottom (only if user hasn't scrolled up)
  useEffect(() => {
    if (shouldAutoScrollRef.current && viewportRef.current) {
      viewportRef.current.scrollTo({
        top: viewportRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, [displayMessages, pendingGuidance]);

  // Reset auto-scroll when streaming stops
  useEffect(() => {
    if (!isStreaming) {
      shouldAutoScrollRef.current = true;
      userHasScrolledRef.current = false;
    }
  }, [isStreaming]);

  const handleScroll = () => {
    if (!viewportRef.current) return;
    const el = viewportRef.current;
    const delta = el.scrollTop - lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    if (delta < -4) setScrollingUp(true);
    else if (delta > 4) setScrollingUp(false);
    const isAtBottom =
      Math.abs(el.scrollHeight - el.scrollTop - el.clientHeight) < 50;
    if (!isAtBottom) {
      userHasScrolledRef.current = true;
      shouldAutoScrollRef.current = false;
    } else if (userHasScrolledRef.current) {
      shouldAutoScrollRef.current = true;
      userHasScrolledRef.current = false;
    }
  };

  return (
    <>
      {/* A solid strip across the top, outside the scroll, so the reply
        never shows through around it. */}
      {lastUser &&
        lastUserAbove &&
        scrollingUp &&
        (viewportRef.current?.clientHeight ?? 0) >= PINNED_MIN_VIEW && (
          <button
            type="button"
            onClick={() =>
              lastUserRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            }
            title="Go to your message"
            className="absolute inset-x-0 top-0 z-10 block border-border border-b bg-background px-4 py-1.5 text-left text-muted-foreground text-xs shadow-[0_6px_8px_-6px_rgba(0,0,0,0.25)] hover:text-foreground"
          >
            <span
              className={cn(
                "mx-auto block w-full truncate px-2",
                THREAD_MAX_WIDTH,
              )}
            >
              {pinnedPreview(lastUser.text)}
            </span>
          </button>
        )}
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        className="absolute inset-0 overflow-y-auto scroll-smooth px-4 pt-2"
      >
        {displayMessages.length === 0 &&
          pendingGuidance.length === 0 &&
          !isStreaming && (
            <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
              Ask Claude about your document.
            </div>
          )}

        {displayMessages.map((msg, idx) => (
          <div
            key={idx}
            ref={idx === lastUser?.index ? lastUserRef : undefined}
            className={cn("mx-auto w-full", THREAD_MAX_WIDTH)}
          >
            <MessageBubble message={msg} toolResultMap={toolResultMap} />
          </div>
        ))}

        {isStreaming && (
          <div className={cn("mx-auto w-full px-2", THREAD_MAX_WIDTH)}>
            <StreamingIndicator
              startedAt={streamingStartedAt}
              running={runningTool}
              onStop={stopThis}
            />
          </div>
        )}

        {pendingGuidance.map((guidance) => (
          <div
            key={guidance.id}
            className={cn("mx-auto w-full", THREAD_MAX_WIDTH)}
          >
            <PendingGuidanceMessage guidance={guidance} />
          </div>
        ))}
      </div>
    </>
  );
};

// ─── Message Bubble ───

const MessageBubble: FC<{
  message: ClaudeStreamMessage;
  toolResultMap: Map<string, ContentBlock>;
}> = memo(({ message, toolResultMap }) => {
  if (message.type === "user") {
    return <UserMessage message={message} />;
  }
  if (message.type === "assistant") {
    return <AssistantMessage message={message} toolResultMap={toolResultMap} />;
  }
  if (message.type === "result") {
    return <ResultMessage message={message} />;
  }
  return null;
});

// ─── User Message ───

/** What you wrote in a message, without the context line above it. */
/** Below this the chat is too short to spare a line for the pinned message. */
const PINNED_MIN_VIEW = 200;

/**
 * Your message cut to one line for the pinned strip: the words you typed,
 * leaving out attached context ([Lint error…], quotes, code blocks).
 */
export function pinnedPreview(text: string, max = 140): string {
  const own = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return t && !/^\[.*\]$/.test(t) && !t.startsWith(">");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const line = own || text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function userMessageText(message: ClaudeStreamMessage): string {
  if (message.type !== "user") return "";
  const raw = message.message?.content;
  const text = Array.isArray(raw)
    ? raw
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
    : typeof raw === "string"
      ? raw
      : "";
  const m = text.match(/^([^\n]+)\n([\s\S]*)$/);
  const first = m?.[1]?.trim() ?? "";
  const labelled =
    first.startsWith("@") ||
    first.startsWith("~@") ||
    /^Pasted image(?: \d+)?(?:, Pasted image(?: \d+)?)*$/.test(first);
  return (labelled && m ? m[2] : text).trim();
}

const UserMessage: FC<{ message: ClaudeStreamMessage }> = ({ message }) => {
  const rawContent = message.message?.content;
  const textContent = Array.isArray(rawContent)
    ? rawContent
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
    : typeof rawContent === "string"
      ? rawContent
      : "";

  if (!textContent) return null;

  const firstLineMatch = textContent.match(/^([^\n]+)\n([\s\S]*)$/);
  const firstLine = firstLineMatch?.[1]?.trim() ?? "";
  const hasContextLabel =
    firstLine.startsWith("@") ||
    firstLine.startsWith("~@") ||
    /^Pasted image(?: \d+)?(?:, Pasted image(?: \d+)?)*$/.test(firstLine);
  const contextLabel = hasContextLabel ? firstLine : null;
  const bodyText =
    hasContextLabel && firstLineMatch ? firstLineMatch[2] : textContent;

  // Parse error block patterns for styled rendering:
  // Lint single: "[Lint error in FILE:LINE]\n[Error: MSG]\n\nPrompt"
  // Lint multi:  "[Lint errors in FILE]\n- FILE:LINE — MSG\n...\n\nPrompt"
  // Compile:     "[Compilation errors]\n- error1\n- error2\n...\n\nPrompt"
  const lintSingleMatch = bodyText.match(
    /^\[Lint error in ([^\]]+)\]\n\[Error: ([^\]]+)\]\n\n([\s\S]*)$/,
  );
  const lintMultiMatch = bodyText.match(
    /^\[Lint errors in ([^\]]+)\]\n((?:- .+\n?)+)\n([\s\S]*)$/,
  );
  const compileErrorMatch = bodyText.match(
    /^\[Compilation errors\]\n((?:- .+\n?)+)\n([\s\S]*)$/,
  );

  // Shared error block renderer
  const renderErrorBlock = (
    title: string,
    errors: { message: string; location?: string }[],
    prompt: string,
  ) => (
    <div className="fade-in slide-in-from-bottom-1 grid w-full animate-in auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 py-3 duration-150 [&:where(>*)]:col-start-2">
      <div className="relative col-start-2 min-w-0">
        <div className="wrap-break-word rounded-xl bg-muted px-4 py-2 text-foreground text-sm empty:hidden">
          <div className="mb-2 rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-2">
            <div className="mb-1.5 font-medium text-red-400 text-xs">
              {title}
            </div>
            <div className="space-y-1">
              {errors.map((e, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertCircleIcon className="mt-0.5 size-3 shrink-0 text-red-400/70" />
                  <span className="flex-1 text-foreground/80 text-xs">
                    {e.message}
                  </span>
                  {e.location && (
                    <span className="shrink-0 font-mono text-muted-foreground text-xs">
                      {e.location}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
          <span className="text-muted-foreground">{prompt}</span>
        </div>
      </div>
      <div className="col-span-full col-start-1 row-start-2 -mr-1 flex justify-end">
        <MessageActions text={bodyText} align="right" />
      </div>
    </div>
  );

  if (lintSingleMatch) {
    const [, location, errorMsg, prompt] = lintSingleMatch;
    return renderErrorBlock(
      `Lint Error`,
      [{ message: errorMsg, location }],
      prompt,
    );
  }

  if (lintMultiMatch) {
    const [, fileName, errorLines, prompt] = lintMultiMatch;
    const errors = errorLines
      .trim()
      .split("\n")
      .map((line) => {
        const m = line.match(/^- (.+?):(\d+) — (.+)$/);
        return m
          ? { message: m[3], location: `${m[1]}:${m[2]}` }
          : { message: line.replace(/^- /, "") };
      });
    return renderErrorBlock(`Lint errors in ${fileName}`, errors, prompt);
  }

  if (compileErrorMatch) {
    const [, errorLines, prompt] = compileErrorMatch;
    const errors = errorLines
      .trim()
      .split("\n")
      .map((line) => ({
        message: line.replace(/^- /, ""),
      }));
    return renderErrorBlock(
      `Compilation ${errors.length === 1 ? "Error" : "Errors"}`,
      errors,
      prompt,
    );
  }

  return (
    <div className="fade-in slide-in-from-bottom-1 grid w-full animate-in auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 py-3 duration-150 [&:where(>*)]:col-start-2">
      <div className="relative col-start-2 min-w-0">
        <div className="wrap-break-word rounded-xl bg-muted px-4 py-2 text-foreground text-sm empty:hidden">
          {contextLabel && (
            <span className="mb-1 inline-flex items-center rounded-md bg-background/60 px-1.5 py-0.5 font-mono text-muted-foreground text-xs">
              {contextLabel}
            </span>
          )}
          {contextLabel && bodyText && <br />}
          <MarkdownRenderer
            content={bodyText}
            className="prose prose-sm dark:prose-invert max-w-none [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
          />
        </div>
      </div>
      <div className="col-span-full col-start-1 row-start-2 -mr-1 flex justify-end">
        <MessageActions text={textContent} align="right" />
      </div>
    </div>
  );
};

// ─── Assistant Message ───

const PendingGuidanceMessage: FC<{ guidance: QueuedGuidance }> = ({
  guidance,
}) => {
  const contextLabel = guidance.contextOverride?.label ?? null;
  const copyText = contextLabel
    ? `${contextLabel}\n${guidance.prompt}`
    : guidance.prompt;

  return (
    <div className="fade-in slide-in-from-bottom-1 grid w-full animate-in auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 py-3 duration-150 [&:where(>*)]:col-start-2">
      <div className="relative col-start-2 min-w-0">
        <div className="wrap-break-word rounded-xl bg-muted px-4 py-2 text-foreground text-sm empty:hidden">
          {contextLabel && (
            <span className="mb-1 inline-flex items-center rounded-md bg-background/60 px-1.5 py-0.5 font-mono text-muted-foreground text-xs">
              {contextLabel}
            </span>
          )}
          {contextLabel && guidance.prompt && <br />}
          <div className="flex min-w-0 items-start gap-2">
            <CornerDownRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/70" />
            <MarkdownRenderer
              content={guidance.prompt}
              className="prose prose-sm dark:prose-invert min-w-0 max-w-none flex-1 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
            />
          </div>
        </div>
      </div>
      <div className="col-span-full col-start-1 row-start-2 -mr-1 flex justify-end">
        <MessageActions text={copyText} align="right" />
      </div>
    </div>
  );
};

const AssistantMessage: FC<{
  message: ClaudeStreamMessage;
  toolResultMap: Map<string, ContentBlock>;
}> = ({ message, toolResultMap }) => {
  const content = message.message?.content;
  if (!Array.isArray(content) || content.length === 0) return null;

  const hasRenderableContent = content.some(
    (block) =>
      (block.type === "text" && block.text) ||
      (block.type === "thinking" && block.thinking) ||
      (block.type === "tool_use" && block.id),
  );

  if (!hasRenderableContent) return null;

  const copyText = content
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n\n");

  return (
    <div className="fade-in slide-in-from-bottom-1 relative mx-auto w-full animate-in py-3 duration-150">
      <div className="wrap-break-word px-2 text-foreground text-sm leading-relaxed">
        {content.map((block, idx) => {
          if (block.type === "text" && block.text) {
            return (
              <MarkdownRenderer
                key={idx}
                content={block.text}
                className="prose prose-sm dark:prose-invert max-w-none"
              />
            );
          }
          if (block.type === "tool_use" && block.id) {
            const result = toolResultMap.get(block.id);
            return <ToolWidget key={idx} toolUse={block} toolResult={result} />;
          }
          if (block.type === "thinking" && block.thinking) {
            return (
              <ThinkingWidget
                key={idx}
                thinking={block.thinking}
                signature={block.signature}
              />
            );
          }
          return null;
        })}
      </div>
      <div className="-mb-7.5 ml-2 flex min-h-7.5 items-center pt-1.5">
        <MessageActions text={copyText} />
      </div>
    </div>
  );
};

// ─── Result Message ───

/** "claude-sonnet-5-20260101" → "sonnet-5"; others as they are. */
const shortModel = (model: string) =>
  model
    .replace(/^models\//, "")
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "");

/** A measured share: Claude only reports whole-percent moves, so 0 is
 *  "under 1%"; ChatGPT's come with decimals. */
const windowShare = (delta: number) =>
  delta === 0 ? "<1" : delta < 1 ? delta.toFixed(1) : String(Math.round(delta));

/** What a reply took, small and to the right: so heavy ones stand out. */
const ReplyUsage: FC<{ message: ClaudeStreamMessage }> = ({ message }) => {
  const r = message as ResultUsage;
  if (!r.usage) return null;
  const model = Object.keys(r.modelUsage ?? {})[0] ?? r.model ?? "";
  const e = usageEntry(
    r,
    null,
    model,
    0,
    /^claude/i.test(model) ? "Claude" : "Other",
    message.billing,
  );
  const read = contextTokens(e);
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  return (
    <div
      className="mt-1 px-1 text-right text-[11px] text-muted-foreground/70 tabular-nums"
      title="Each step is a read, an edit or an answer. Every step re-reads the whole chat, so steps account for most of a reply's usage."
    >
      {model && `${shortModel(model)} · `}
      {typeof r.num_turns === "number" &&
        r.num_turns > 0 &&
        `${r.num_turns} ${r.num_turns === 1 ? "step" : "steps"} · `}
      {k(read)} read · {k(e.output)} written
      {typeof message.windowDelta === "number" &&
        ` · ${windowShare(message.windowDelta)}% of ${message.window ?? "5h"}`}
      {e.costUsd !== null &&
        isBilled(e) &&
        ` · $${e.costUsd.toFixed(e.costUsd < 0.1 ? 3 : 2)}`}
    </div>
  );
};

const ResultMessage: FC<{ message: ClaudeStreamMessage }> = ({ message }) => {
  const isError = message.is_error || message.subtype === "error";
  const resultText = message.result;

  if (!resultText) return <ReplyUsage message={message} />;

  return (
    <div className="fade-in slide-in-from-bottom-1 relative mx-auto w-full animate-in py-3 duration-150">
      <div className="wrap-break-word px-2 text-foreground text-sm leading-relaxed">
        {isError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive text-sm">
            {resultText}
          </div>
        ) : (
          <MarkdownRenderer
            content={resultText}
            className="prose prose-sm dark:prose-invert max-w-none"
          />
        )}
      </div>
      <div className="-mb-7.5 ml-2 flex min-h-7.5 items-center pt-1.5">
        <MessageActions text={resultText} />
      </div>
      <ReplyUsage message={message} />
    </div>
  );
};
