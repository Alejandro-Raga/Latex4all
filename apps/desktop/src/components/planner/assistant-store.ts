/**
 * The Planner's assistant: a chat of its own, apart from the editor's. It
 * runs Claude Code in a folder of its own in the app's data (not synced,
 * holding no plans), told by that folder's CLAUDE.md what it's for and
 * barred by its settings from writing files or running commands. It reads
 * the planner as the app writes it out in each message, and proposes
 * changes; only what the user approves is applied, by the Planner's own
 * edits, with Undo.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { appDataDir, join } from "@tauri-apps/api/path";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { engineOfProvider } from "@/lib/agent-events";
import {
  applyChanges,
  type Change,
  type Outcome,
  proposalIn,
  snapshot,
  type TaskHandle,
  withoutProposal,
} from "@/lib/plan/assistant";
import {
  newPlanText,
  parsePlan,
  serializePlan,
  today,
} from "@/lib/plan/plan-file";
import {
  INBOX,
  inTurn,
  isProjectKey,
  type PlanList,
  planTextNow,
  useOwnLists,
  writePlan,
} from "@/lib/plan/plan-store";
import { createLogger } from "@/lib/debug/logger";
import {
  CLAUDE_CODE_PROVIDER_ID,
  useClaudeChatStore,
} from "@/stores/claude-chat-store";
import { textNow } from "./plan-actions";
import {
  ASSISTANT_INSTRUCTIONS,
  ASSISTANT_SETTINGS,
} from "./assistant-instructions";

const log = createLogger("planner-assistant");

/** Its folder in the app's data: not one app-data-sync carries. */
const FOLDER = "planner-chat";
/** What it may never use: it proposes; the app writes. */
const FORBIDDEN_TOOLS =
  /^(Edit|MultiEdit|Write|NotebookEdit|Bash|BashOutput|KillShell)$/;

export type ProposalStatus = "pending" | "applied" | "dismissed";

export interface ProposalState {
  summary?: string;
  changes: Change[];
  /** The ids the AI saw when it wrote these, to find each task. */
  ids: Record<string, TaskHandle>;
  /** Which changes are ticked to apply. */
  picked: boolean[];
  status: ProposalStatus;
  outcomes?: Outcome[];
  /** Each list as it was before, and as Apply left it: for Undo. */
  undo?: { key: string; before: string | null; after: string }[];
  undone?: boolean;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  proposal?: ProposalState;
}

interface AssistantState {
  messages: AssistantMessage[];
  sessionId: string | null;
  /** What ran the session (Claude, or a service's key): another can't resume it. */
  sessionProvider: string | null;
  /** The planner as last written out to it: sent again only when changed. */
  lastSnapshot: string | null;
  lastIds: Record<string, TaskHandle>;
  streaming: boolean;
  /** What it's doing now ("Reading the website…"), while streaming. */
  activity: string | null;
  error: string | null;
  tabId: string;
  /** The reply as it comes, this turn. */
  partial: string;
  send: (text: string, lists: PlanList[]) => Promise<void>;
  stop: () => void;
  clear: () => void;
  toggle: (messageId: string, index: number) => void;
  apply: (messageId: string, lists: PlanList[]) => Promise<void>;
  dismiss: (messageId: string) => void;
  undo: (messageId: string) => Promise<void>;
}

const newTabId = () =>
  `planner-assistant-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const newId = () => Math.random().toString(36).slice(2, 10);

/** The folder, with its instructions and settings written (each time: kept current). */
async function folder(): Promise<string> {
  const dir = await join(await appDataDir(), FOLDER);
  await mkdir(await join(dir, ".claude"), { recursive: true });
  await writeTextFile(await join(dir, "CLAUDE.md"), ASSISTANT_INSTRUCTIONS);
  await writeTextFile(
    await join(dir, ".claude", "settings.json"),
    JSON.stringify(ASSISTANT_SETTINGS, null, 2),
  );
  return dir;
}

const kindOf = (l: PlanList) =>
  l.key === INBOX ? "inbox" : isProjectKey(l.key) ? "project" : "list";

/** Every list's plan, read now. */
async function readAll(lists: PlanList[]) {
  return Promise.all(
    lists.map(async (l) => {
      const text = await textNow(l.key).catch(() => planTextNow(l.key) ?? null);
      return {
        key: l.key,
        name: l.key === INBOX ? "Inbox" : l.name,
        kind: kindOf(l) as "inbox" | "list" | "project",
        plan: text ? parsePlan(text) : null,
        text,
      };
    }),
  );
}

/** The editor chat's choice of model, as the assistant uses it. */
function modelChoice() {
  const s = useClaudeChatStore.getState();
  const chosen = s.selectedProviderCredentialId;
  // ChatGPT and Gemini run their own tools, without these rules: Claude Code it is.
  const credential =
    chosen && chosen !== CLAUDE_CODE_PROVIDER_ID && !engineOfProvider(chosen)
      ? chosen
      : null;
  return {
    // Planning weighs many things: never the smallest model on "auto".
    model: credential
      ? null
      : s.selectedModel === "auto"
        ? "sonnet"
        : s.selectedModel,
    effortLevel: s.effortLevel,
    providerCredentialId: credential,
    providerModelOverride: credential
      ? s.selectedProviderModels[credential] || null
      : null,
  };
}

let listening: Promise<void> | null = null;

export const useAssistant = create<AssistantState>()(
  persist(
    (set, get) => {
      const patchProposal = (
        messageId: string,
        change: (p: ProposalState) => ProposalState,
      ) =>
        set((s) => ({
          messages: s.messages.map((m) =>
            m.id === messageId && m.proposal
              ? { ...m, proposal: change(m.proposal) }
              : m,
          ),
        }));

      /** The turn's end: its reply kept, with its proposal if it made one. */
      const finish = (error?: string) => {
        const { partial, lastIds } = get();
        const proposal = proposalIn(partial);
        const text = proposal ? withoutProposal(partial) : partial.trim();
        set((s) => ({
          streaming: false,
          activity: null,
          partial: "",
          error: error ?? null,
          messages:
            text || proposal
              ? [
                  ...s.messages,
                  {
                    id: newId(),
                    role: "assistant",
                    text,
                    ...(proposal
                      ? {
                          proposal: {
                            ...proposal,
                            ids: lastIds,
                            picked: proposal.changes.map(() => true),
                            status: "pending" as const,
                          },
                        }
                      : {}),
                  },
                ]
              : s.messages,
        }));
      };

      const onLine = (data: string) => {
        let msg: any;
        try {
          msg = JSON.parse(data);
        } catch {
          return;
        }
        if (msg.session_id && !get().sessionId)
          set({ sessionId: msg.session_id });
        if (msg.type === "assistant") {
          for (const block of msg.message?.content ?? []) {
            if (block.type === "text" && block.text) {
              set((s) => ({
                partial: s.partial
                  ? `${s.partial}\n\n${block.text}`
                  : block.text,
                activity: null,
              }));
            } else if (block.type === "tool_use") {
              if (FORBIDDEN_TOOLS.test(block.name)) {
                // Barred by its settings too; stopped here all the same.
                log.warn(`stopped: tried ${block.name}`);
                get().stop();
                finish(
                  "The assistant tried to change files itself and was stopped. Nothing was changed.",
                );
                return;
              }
              set({
                activity:
                  block.name === "WebFetch"
                    ? "Reading the website…"
                    : block.name === "WebSearch"
                      ? "Searching the web…"
                      : "Thinking…",
              });
            }
          }
        }
        if (msg.type === "result") {
          if (msg.session_id) set({ sessionId: msg.session_id });
          if (msg.is_error && !get().partial)
            set({
              partial: "",
              error: String(msg.result ?? "It stopped with an error."),
            });
        }
      };

      const listenOnce = () => {
        listening ??= (async () => {
          await listen<{ tab_id: string; data: string }>(
            "claude-output",
            (e) => {
              if (e.payload.tab_id === get().tabId && get().streaming)
                onLine(e.payload.data);
            },
          );
          await listen<{ tab_id: string; success: boolean }>(
            "claude-complete",
            (e) => {
              if (e.payload.tab_id !== get().tabId || !get().streaming) return;
              const failed = !e.payload.success && !get().partial;
              finish(
                failed
                  ? (get().error ?? "It stopped before answering. Try again.")
                  : (get().error ?? undefined),
              );
            },
          );
          await listen<{ tab_id: string; data: string }>(
            "claude-error",
            (e) => {
              if (e.payload.tab_id !== get().tabId) return;
              log.warn(`stderr: ${e.payload.data}`);
              // Kept for when it stops without a reply.
              if (/error|failed|denied|not found|limit/i.test(e.payload.data))
                set({ error: e.payload.data.trim().slice(0, 400) });
            },
          );
        })();
        return listening;
      };

      return {
        messages: [],
        sessionId: null,
        sessionProvider: null,
        lastSnapshot: null,
        lastIds: {},
        streaming: false,
        activity: null,
        error: null,
        tabId: newTabId(),
        partial: "",

        send: async (text, lists) => {
          const words = text.trim();
          if (!words || get().streaming) return;
          await listenOnce();
          set((s) => ({
            messages: [
              ...s.messages,
              { id: newId(), role: "user", text: words },
            ],
            streaming: true,
            activity: "Reading your planner…",
            error: null,
            partial: "",
          }));
          try {
            const dir = await folder();
            const all = await readAll(lists);
            const snap = snapshot(all, today());
            const choice = modelChoice();
            const provider = choice.providerCredentialId ?? "claude";
            if (get().sessionId && get().sessionProvider !== provider)
              set({ sessionId: null });
            set({ sessionProvider: provider });
            const { sessionId, lastSnapshot } = get();
            // The planner again only when it changed: the chat already has it.
            const fresh = !sessionId || snap.text !== lastSnapshot;
            if (fresh) set({ lastSnapshot: snap.text, lastIds: snap.ids });
            const prompt = fresh
              ? `<planner>\n${snap.text}\n</planner>\n\n${words}`
              : `(The planner is as in the last <planner> above. Today is ${today()}.)\n\n${words}`;
            const args = {
              projectPath: dir,
              prompt,
              tabId: get().tabId,
              ...choice,
            };
            if (sessionId)
              await invoke("resume_claude_code", { ...args, sessionId });
            else await invoke("execute_claude_code", args);
          } catch (err) {
            set({
              streaming: false,
              activity: null,
              error: String(err instanceof Error ? err.message : err),
            });
          }
        },

        stop: () => {
          void invoke("cancel_claude_execution", { tabId: get().tabId }).catch(
            () => {},
          );
        },

        clear: () => {
          get().stop();
          set({
            messages: [],
            sessionId: null,
            sessionProvider: null,
            lastSnapshot: null,
            lastIds: {},
            streaming: false,
            activity: null,
            error: null,
            partial: "",
            tabId: newTabId(),
          });
        },

        toggle: (messageId, index) =>
          patchProposal(messageId, (p) => ({
            ...p,
            picked: p.picked.map((v, i) => (i === index ? !v : v)),
          })),

        dismiss: (messageId) =>
          patchProposal(messageId, (p) => ({ ...p, status: "dismissed" })),

        apply: async (messageId, lists) => {
          const message = get().messages.find((m) => m.id === messageId);
          const proposal = message?.proposal;
          if (!proposal || proposal.status !== "pending") return;
          const chosen = proposal.changes.filter((_, i) => proposal.picked[i]);
          if (!chosen.length) return;
          // Lists asked for that aren't there yet are made first.
          const own = useOwnLists.getState();
          const keyByName = (name: string): string | null => {
            const want = name.trim().toLowerCase();
            const hit = lists.find(
              (l) =>
                l.key === name ||
                l.name.toLowerCase() === want ||
                (l.key === INBOX && want === "inbox"),
            );
            if (hit) return hit.key;
            const made = chosen.some(
              (c) =>
                c.op === "new_list" && c.name.trim().toLowerCase() === want,
            );
            return made ? (own.add(name.trim()) ?? null) : null;
          };
          const keys = [...new Set(lists.map((l) => l.key))];
          await inTurn(keys, async () => {
            const all = await readAll(lists);
            const before = new Map(all.map((a) => [a.key, a.text]));
            const result = applyChanges(chosen, proposal.ids, {
              plans: new Map(all.map((a) => [a.key, a.plan])),
              listKey: keyByName,
              blank: (key) =>
                parsePlan(
                  newPlanText(
                    lists.find((l) => l.key === key)?.name ??
                      key.replace(/^list:|\.md$/g, ""),
                  ),
                ),
            });
            const undo: ProposalState["undo"] = [];
            for (const [key, plan] of result.plans) {
              const after = serializePlan(plan);
              if (after === before.get(key)) continue;
              await writePlan(key, after);
              // A list made by this: undone to an empty one, its name kept.
              const was =
                before.get(key) ??
                serializePlan(result.plans.get(key) as never)
                  .split("\n")[0]
                  .concat("\n");
              undo.push({ key, before: was, after });
            }
            // Outcomes back in the order of all the changes, unticked ones none.
            let k = 0;
            const outcomes = proposal.changes.map((_, i) =>
              proposal.picked[i]
                ? result.outcomes[k++]
                : { ok: false, why: "Not chosen." },
            );
            patchProposal(messageId, (p) => ({
              ...p,
              status: "applied",
              outcomes,
              undo,
            }));
          });
        },

        undo: async (messageId) => {
          const proposal = get().messages.find(
            (m) => m.id === messageId,
          )?.proposal;
          if (!proposal?.undo?.length || proposal.undone) return;
          const keys = proposal.undo.map((u) => u.key);
          let kept = 0;
          await inTurn(keys, async () => {
            for (const u of proposal.undo ?? []) {
              const now = await textNow(u.key).catch(() => null);
              // Changed since (by hand, or on another device): left as it is.
              if (now !== u.after) {
                kept++;
                continue;
              }
              await writePlan(u.key, u.before ?? newPlanText(u.key));
            }
          });
          patchProposal(messageId, (p) => ({ ...p, undone: true }));
          if (kept)
            set({
              error: `${kept === 1 ? "One list" : `${kept} lists`} changed since, so ${kept === 1 ? "it was" : "they were"} left as ${kept === 1 ? "it is" : "they are"}.`,
            });
        },
      };
    },
    {
      name: "planner-assistant",
      partialize: (s) => ({
        messages: s.messages.slice(-60),
        sessionId: s.sessionId,
        sessionProvider: s.sessionProvider,
        lastSnapshot: s.lastSnapshot,
        lastIds: s.lastIds,
      }),
    },
  ),
);
