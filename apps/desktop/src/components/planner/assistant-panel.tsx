/**
 * "Plan with AI": the Planner's assistant beside the lists. You ask; it
 * answers and may propose changes, shown as a list to tick; only Apply
 * changes the planner, and Undo takes it back.
 */
import { useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  Loader2Icon,
  RotateCcwIcon,
  SparklesIcon,
  SquareIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/claude-chat/markdown-renderer";
import {
  describe as describeChange,
  withoutProposal,
} from "@/lib/plan/assistant";
import { INBOX, type PlanList } from "@/lib/plan/plan-store";
import { cn } from "@/lib/utils";
import { type AssistantMessage, useAssistant } from "./assistant-store";

const SUGGESTIONS = [
  "Plan my week around what's due",
  "What's overdue? Reschedule it realistically",
  "Split a big task into steps with dates",
  "Add a conference from its website: ",
];

export function AssistantPanel({
  lists,
  onClose,
}: {
  lists: PlanList[];
  onClose: () => void;
}) {
  const messages = useAssistant((s) => s.messages);
  const streaming = useAssistant((s) => s.streaming);
  const activity = useAssistant((s) => s.activity);
  const partial = useAssistant((s) => s.partial);
  const error = useAssistant((s) => s.error);
  const { send, stop, clear } = useAssistant.getState();
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, partial, activity]);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const submit = () => {
    if (!text.trim() || streaming) return;
    void send(text, lists);
    setText("");
  };
  const listName = (key: string) => {
    const want = key.toLowerCase();
    const l = lists.find((x) => x.key === key || x.name.toLowerCase() === want);
    return l
      ? l.key === INBOX
        ? "Inbox"
        : l.name
      : key === "inbox"
        ? "Inbox"
        : key;
  };

  return (
    <section
      aria-label="Plan with AI"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <header className="flex items-center gap-2 border-border border-b px-3 py-2">
        <SparklesIcon className="size-4 text-primary" aria-hidden />
        <h2 className="flex-1 font-medium text-sm">Plan with AI</h2>
        <button
          type="button"
          onClick={clear}
          disabled={!messages.length && !streaming}
          title="New chat"
          aria-label="New chat"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          <SquarePenIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close Plan with AI"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-4" />
        </button>
      </header>

      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        aria-live="polite"
      >
        {messages.length === 0 && !streaming && (
          <div className="space-y-3 pt-2 text-muted-foreground text-sm">
            <p>
              Ask for help planning. It sees your lists and open tasks, and
              suggests changes. Nothing changes until you click{" "}
              <span className="font-medium text-foreground">Apply</span>.
            </p>
            <div className="flex flex-col items-start gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setText(s);
                    input.current?.focus();
                  }}
                  className="rounded-md border border-border px-2.5 py-1 text-left text-foreground text-xs hover:bg-muted"
                >
                  {s.trim()}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} message={m} lists={lists} listName={listName} />
        ))}
        {streaming && (
          <div className="space-y-1">
            {partial && (
              <MarkdownRenderer
                content={withoutProposal(partial)}
                className="prose prose-sm dark:prose-invert max-w-none [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
              />
            )}
            <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              {activity ?? "Writing…"}
            </p>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-destructive text-xs"
          >
            {error}
          </p>
        )}
        <div ref={end} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="border-border border-t p-2"
      >
        <div className="flex items-end gap-1.5 rounded-lg border border-input bg-background px-2 py-1.5 focus-within:border-ring">
          <textarea
            ref={input}
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask to plan, reschedule, split a task…"
            aria-label="Message"
            className="max-h-40 min-h-6 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {streaming ? (
            <button
              type="button"
              onClick={stop}
              title="Stop"
              aria-label="Stop"
              className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-foreground hover:bg-muted/70"
            >
              <SquareIcon className="size-3" fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!text.trim()}
              className="h-7 shrink-0 rounded-md bg-primary px-2.5 font-medium text-primary-foreground text-xs disabled:opacity-40"
            >
              Send
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

function Message({
  message,
  lists,
  listName,
}: {
  message: AssistantMessage;
  lists: PlanList[];
  listName: (key: string) => string;
}) {
  if (message.role === "user")
    return (
      <div className="ml-6 whitespace-pre-wrap rounded-lg bg-muted px-2.5 py-1.5 text-sm">
        {message.text}
      </div>
    );
  return (
    <div className="space-y-2">
      {message.text && (
        <MarkdownRenderer
          content={message.text}
          className="prose prose-sm dark:prose-invert max-w-none [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
        />
      )}
      {message.proposal && (
        <ProposalCard message={message} lists={lists} listName={listName} />
      )}
    </div>
  );
}

function ProposalCard({
  message,
  lists,
  listName,
}: {
  message: AssistantMessage;
  lists: PlanList[];
  listName: (key: string) => string;
}) {
  const p = message.proposal;
  const { toggle, apply, dismiss, undo } = useAssistant.getState();
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const count = p.picked.filter(Boolean).length;
  const pending = p.status === "pending";
  return (
    <div className="rounded-lg border border-border bg-card">
      <p className="border-border border-b px-3 py-2 font-medium text-xs">
        {p.summary ?? "Suggested changes"}
        <span className="ml-1 font-normal text-muted-foreground">
          · {p.changes.length} {p.changes.length === 1 ? "change" : "changes"}
        </span>
      </p>
      <ul className="space-y-0.5 px-1.5 py-1.5">
        {p.changes.map((c, i) => {
          const outcome = p.outcomes?.[i];
          const words = describeChange(c, p.ids, listName);
          return (
            <li key={`${i}-${c.op}`}>
              {pending ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted/60">
                  <input
                    type="checkbox"
                    checked={p.picked[i]}
                    onChange={() => toggle(message.id, i)}
                    className="mt-0.5 size-3.5 shrink-0 accent-[var(--primary)]"
                  />
                  <span className="min-w-0 flex-1">{words}</span>
                </label>
              ) : (
                <div
                  className={cn(
                    "flex items-start gap-2 rounded-md px-1.5 py-1 text-sm",
                    !outcome?.ok && "text-muted-foreground",
                  )}
                >
                  {outcome?.ok ? (
                    <CheckIcon
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--pl-green)]"
                      aria-label="Done"
                    />
                  ) : (
                    <XIcon
                      className="mt-0.5 size-3.5 shrink-0"
                      aria-label="Not done"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn(!outcome?.ok && "line-through")}>
                      {words}
                    </span>
                    {outcome &&
                      !outcome.ok &&
                      outcome.why !== "Not chosen." && (
                        <span className="block text-[11px] text-muted-foreground">
                          {outcome.why}
                        </span>
                      )}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-2 border-border border-t px-3 py-2">
        {pending ? (
          <>
            <button
              type="button"
              disabled={!count || busy}
              onClick={async () => {
                setBusy(true);
                await apply(message.id, lists).finally(() => setBusy(false));
              }}
              className="h-7 rounded-md bg-primary px-2.5 font-medium text-primary-foreground text-xs disabled:opacity-40"
            >
              {busy
                ? "Applying…"
                : count === p.changes.length
                  ? "Apply"
                  : `Apply ${count}`}
            </button>
            <button
              type="button"
              onClick={() => dismiss(message.id)}
              className="h-7 rounded-md px-2.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
            >
              Dismiss
            </button>
          </>
        ) : p.status === "dismissed" ? (
          <span className="text-muted-foreground text-xs">Dismissed</span>
        ) : (
          <>
            <span className="text-muted-foreground text-xs">
              {p.undone ? "Undone" : "Applied"}
            </span>
            {!p.undone && !!p.undo?.length && (
              <button
                type="button"
                onClick={() => void undo(message.id)}
                className="ml-auto flex h-7 items-center gap-1 rounded-md px-2 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
              >
                <RotateCcwIcon className="size-3.5" />
                Undo
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
