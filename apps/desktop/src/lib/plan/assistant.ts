/**
 * The Planner's assistant, its pure part: the planner written out for the
 * AI to read (each task with a short id), the changes it proposes (a JSON
 * block in its reply), those changes in words, and applying the ones the
 * user approved to the plans — through the same edits the Planner makes,
 * never by writing the files.
 */
import { parseRule, type Rule, ruleText } from "./repeat";
import {
  addTask,
  deleteTask,
  detached,
  type Plan,
  type Priority,
  type Task,
  type TaskRef,
  sectionName,
  taskAt,
  taskSections,
  toggleTask,
  updateTask,
  addSection,
  childRef,
  notesLines,
  pinsOf,
} from "./plan-file";
import { workTasks } from "./reading";

/* ───────────────────────────── The snapshot ───────────────────────────── */

export interface SnapshotList {
  key: string;
  name: string;
  kind: "inbox" | "list" | "project";
  plan: Plan | null;
}

/** A task the AI may name by its id: where it was, and what it was called. */
export interface TaskHandle {
  listKey: string;
  ref: TaskRef;
  title: string;
}

export interface Snapshot {
  text: string;
  ids: Record<string, TaskHandle>;
}

const PRIORITY_NAMES = ["none", "low", "medium", "high", "highest"] as const;

/** At most this many open tasks are written out (the rest named as a count). */
const MAX_TASKS = 800;

/** The planner in words, today first, each open task with its id. */
export function snapshot(lists: SnapshotList[], now: string): Snapshot {
  const ids: Record<string, TaskHandle> = {};
  let n = 0;
  let left = 0;
  const weekday = new Date(`${now}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
  });
  const out: string[] = [
    `Today is ${weekday} ${now}.`,
    "",
    "Lists (use the id or the exact name in `list`):",
  ];
  for (const l of lists) out.push(`- ${l.name} — id \`${l.key}\` (${l.kind})`);
  out.push("", "Open tasks, by list and section:");
  const line = (task: Task, id: string, depth: number) => {
    const bits = [`[${id}] ${task.title}`];
    if (task.conference) {
      bits.push("conference");
      if (task.conference.place) bits.push(`in ${task.conference.place}`);
      if (task.conference.url) bits.push(task.conference.url);
    }
    if (task.start) bits.push(`starts ${task.start}`);
    if (task.due) bits.push(`${task.start ? "ends" : "due"} ${task.due}`);
    if (task.time) bits.push(`at ${task.time}`);
    if (task.priority) bits.push(`priority ${PRIORITY_NAMES[task.priority]}`);
    if (task.repeat) bits.push(`repeats ${task.repeat}`);
    if (task.done) bits.push("done");
    return `${"  ".repeat(depth)}- ${bits.join(" · ")}`;
  };
  for (const l of lists) {
    if (!l.plan) continue;
    const open = workTasks(l.plan).filter((t) => !t.task.done);
    out.push("", `## ${l.name} (\`${l.key}\`)`);
    const sections = taskSections(l.plan).map((s) => sectionName(s.title));
    if (sections.length) out.push(`Sections: ${sections.join(", ")}`);
    if (!open.length) out.push("(no open tasks)");
    let section: string | null | undefined;
    for (const t of open) {
      if (n >= MAX_TASKS) {
        left++;
        continue;
      }
      if (t.section !== section) {
        section = t.section;
        if (section) out.push(`### ${sectionName(section)}`);
      }
      const id = `t${++n}`;
      ids[id] = { listKey: l.key, ref: t.ref, title: t.task.title };
      out.push(line(t.task, id, 0));
      const walk = (task: Task, ref: TaskRef, depth: number) =>
        task.subtasks.forEach((sub, i) => {
          const at = childRef(ref, i);
          const subId = `t${++n}`;
          ids[subId] = { listKey: l.key, ref: at, title: sub.title };
          out.push(line(sub, subId, depth));
          walk(sub, at, depth + 1);
        });
      walk(t.task, t.ref, 1);
    }
  }
  if (left) out.push("", `(${left} more open tasks not shown)`);
  return { text: out.join("\n"), ids };
}

/* ───────────────────────────── The proposal ───────────────────────────── */

export interface TaskFields {
  title?: string;
  due?: string | null;
  start?: string | null;
  time?: string | null;
  priority?: Priority;
  repeat?: string | null;
  notes?: string | null;
  conference?: { url?: string; place?: string } | null;
}

export type Change =
  | ({
      op: "add";
      list: string;
      section?: string;
      title: string;
      subtasks?: { title: string; due?: string }[];
    } & TaskFields)
  | ({ op: "update"; task: string } & TaskFields)
  | { op: "complete"; task: string }
  | { op: "delete"; task: string }
  | { op: "move"; task: string; list: string; section?: string }
  | { op: "add_subtask"; task: string; title: string; due?: string }
  | { op: "new_list"; name: string };

export interface Proposal {
  summary?: string;
  changes: Change[];
}

export const BLOCK = "planner-changes";
const FENCE = new RegExp(`\`\`\`${BLOCK}\\s*\\n([\\s\\S]*?)\`\`\``, "g");
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}(-\d{2}:\d{2})?$/;

function priorityOf(v: unknown): Priority | undefined {
  if (typeof v === "number" && v >= 0 && v <= 4)
    return Math.round(v) as Priority;
  if (typeof v === "string") {
    const i = PRIORITY_NAMES.indexOf(v.toLowerCase() as never);
    if (i >= 0) return i as Priority;
  }
  return undefined;
}

const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
/** A date, a time or a repeat: kept as given, null to take it away. */
const clearable = (v: unknown, ok: (s: string) => boolean) =>
  v === null
    ? null
    : typeof v === "string" && ok(v.trim())
      ? v.trim()
      : undefined;

function fieldsOf(raw: Record<string, unknown>): TaskFields {
  const f: TaskFields = {};
  const title = str(raw.title);
  if (title) f.title = title.replace(/\s+/g, " ");
  const due = clearable(raw.due, (s) => ISO.test(s));
  if (due !== undefined) f.due = due;
  const start = clearable(raw.start, (s) => ISO.test(s));
  if (start !== undefined) f.start = start;
  const time = clearable(raw.time, (s) => CLOCK.test(s));
  if (time !== undefined) f.time = time;
  const priority = priorityOf(raw.priority);
  if (priority !== undefined) f.priority = priority;
  const repeat = clearable(raw.repeat, (s) => !!parseRule(s));
  if (repeat !== undefined)
    f.repeat = repeat && ruleText(parseRule(repeat) as Rule);
  if (raw.notes === null) f.notes = null;
  else if (typeof raw.notes === "string") f.notes = raw.notes;
  if (raw.conference === null) f.conference = null;
  else if (raw.conference && typeof raw.conference === "object") {
    const c = raw.conference as Record<string, unknown>;
    f.conference = {
      ...(str(c.url) ? { url: str(c.url) } : {}),
      ...(str(c.place) ? { place: str(c.place) } : {}),
    };
  }
  return f;
}

/** One change as the AI wrote it, checked; null if it makes no sense. */
function changeOf(raw: unknown): Change | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const task = str(r.task);
  switch (r.op) {
    case "add": {
      const title = str(r.title);
      if (!title) return null;
      const subtasks = Array.isArray(r.subtasks)
        ? r.subtasks.flatMap((s) => {
            const t = str((s as Record<string, unknown>)?.title);
            const due = str((s as Record<string, unknown>)?.due);
            return t
              ? [{ title: t, ...(due && ISO.test(due) ? { due } : {}) }]
              : [];
          })
        : undefined;
      return {
        ...fieldsOf(r),
        op: "add",
        list: str(r.list) ?? "inbox",
        ...(str(r.section) ? { section: str(r.section) } : {}),
        title: title.replace(/\s+/g, " "),
        ...(subtasks?.length ? { subtasks } : {}),
      };
    }
    case "update":
      return task ? { ...fieldsOf(r), op: "update", task } : null;
    case "complete":
    case "delete":
      return task ? { op: r.op, task } : null;
    case "move": {
      const list = str(r.list);
      return task && list
        ? {
            op: "move",
            task,
            list,
            ...(str(r.section) ? { section: str(r.section) } : {}),
          }
        : null;
    }
    case "add_subtask": {
      const title = str(r.title);
      const due = str(r.due);
      return task && title
        ? {
            op: "add_subtask",
            task,
            title,
            ...(due && ISO.test(due) ? { due } : {}),
          }
        : null;
    }
    case "new_list": {
      const name = str(r.name);
      return name ? { op: "new_list", name } : null;
    }
    default:
      return null;
  }
}

/** The proposal in a reply, if it has one (the last, if several). */
export function proposalIn(reply: string): Proposal | null {
  let found: Proposal | null = null;
  for (const m of reply.matchAll(FENCE)) {
    try {
      const raw = JSON.parse(m[1]);
      const list = Array.isArray(raw) ? raw : raw?.changes;
      if (!Array.isArray(list)) continue;
      const changes = list.map(changeOf).filter((c): c is Change => !!c);
      if (changes.length)
        found = {
          ...(typeof raw?.summary === "string" ? { summary: raw.summary } : {}),
          changes,
        };
    } catch {
      // Not JSON: not a proposal.
    }
  }
  return found;
}

/** The reply without its proposal block: what's read as text. */
export const withoutProposal = (reply: string) =>
  reply
    .replace(FENCE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/* ───────────────────────────── In words ───────────────────────────── */

const day = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

function fieldWords(f: TaskFields): string[] {
  const w: string[] = [];
  if (f.start && f.due) w.push(`${day(f.start)} to ${day(f.due)}`);
  else if (f.due) w.push(`due ${day(f.due)}`);
  else if (f.due === null) w.push("no date");
  if (f.start === null) w.push("no start date");
  if (f.time) w.push(`at ${f.time}`);
  if (f.priority !== undefined)
    w.push(
      f.priority ? `${PRIORITY_NAMES[f.priority]} priority` : "no priority",
    );
  if (f.repeat) w.push(`repeats ${f.repeat}`);
  if (f.repeat === null) w.push("no longer repeats");
  if (f.conference) w.push("as a conference");
  if (f.conference === null) w.push("no longer a conference");
  if (typeof f.notes === "string") w.push("new description");
  return w;
}

/** A change in a sentence: "Add “Draft intro” to Inbox, due Fri 26 Dec". */
export function describe(
  change: Change,
  ids: Record<string, TaskHandle>,
  listName: (key: string) => string,
): string {
  const named = (id: string) => {
    const h = ids[id];
    return h ? `“${h.title}”` : `a task (${id}) not in the planner`;
  };
  switch (change.op) {
    case "add": {
      const w = fieldWords(change);
      const subs = change.subtasks?.length
        ? `with ${change.subtasks.length} ${change.subtasks.length === 1 ? "subtask" : "subtasks"}`
        : "";
      return [
        `Add “${change.title}” to ${listName(change.list)}${change.section ? ` › ${change.section}` : ""}`,
        [...w, subs].filter(Boolean).join(", "),
      ]
        .filter(Boolean)
        .join(", ");
    }
    case "update": {
      const w = fieldWords(change);
      if (change.title && ids[change.task]?.title !== change.title)
        w.unshift(`rename to “${change.title}”`);
      return `Change ${named(change.task)}: ${w.join(", ") || "no change"}`;
    }
    case "complete":
      return `Check off ${named(change.task)}`;
    case "delete":
      return `Delete ${named(change.task)}`;
    case "move":
      return `Move ${named(change.task)} to ${listName(change.list)}${change.section ? ` › ${change.section}` : ""}`;
    case "add_subtask":
      return `Add “${change.title}” under ${named(change.task)}${change.due ? `, due ${day(change.due)}` : ""}`;
    case "new_list":
      return `Make a new list, “${change.name}”`;
  }
}

/* ───────────────────────────── Applying ───────────────────────────── */

export interface Outcome {
  ok: boolean;
  /** Why it wasn't done. */
  why?: string;
}

/** What a change's fields make of a task. */
function patchOf(f: TaskFields, was?: Task): Partial<Task> {
  const p: Partial<Task> = {};
  if (f.title) p.title = f.title;
  if (f.due !== undefined) p.due = f.due ?? undefined;
  if (f.start !== undefined) p.start = f.start ?? undefined;
  if (f.time !== undefined) p.time = f.time ?? undefined;
  if (f.priority !== undefined) p.priority = f.priority;
  if (f.repeat !== undefined) p.repeat = f.repeat ?? undefined;
  // The description anew; the notes pinned to it kept.
  if (f.notes !== undefined)
    p.notes = notesLines(f.notes ?? "", was ? pinsOf(was) : []);
  if (f.conference !== undefined)
    p.conference = f.conference
      ? { ...(was?.conference ?? {}), ...f.conference }
      : undefined;
  // A start after the end, or a time with no day: as the Planner would.
  const due = p.due ?? was?.due;
  const start = p.start ?? was?.start;
  if (start && due && start > due) p.start = undefined;
  if (start && !due) p.due = start;
  return p;
}

/** The section a task goes in: one named so (made if missing), else the first. */
function sectionIndex(
  plan: Plan,
  name?: string,
): { plan: Plan; index?: number } {
  if (!name) return { plan };
  const want = name.trim().toLowerCase();
  const found = taskSections(plan).find(
    (s) => sectionName(s.title).toLowerCase() === want,
  );
  if (found) return { plan, index: found.index };
  const next = addSection(plan, name.trim());
  return { plan: next, index: next.sections.length - 1 };
}

/** Where a task named by id is now: where it was, if it's still it. */
function locate(plan: Plan, h: TaskHandle): TaskRef | null {
  const there = taskAt(plan, h.ref);
  if (there && there.title === h.title) return h.ref;
  // Moved within the plan since: by its title, if only one has it.
  if (h.ref.path?.length) return null;
  const same = workTasks(plan).filter((t) => t.task.title === h.title);
  return same.length === 1 ? same[0].ref : null;
}

export interface ApplyInput {
  /** The plans as they are now, by key (null: none yet). */
  plans: Map<string, Plan | null>;
  /** A list's key from what the AI wrote (an id or a name); null: no such list. */
  listKey: (name: string) => string | null;
  /** A plan to start a list with. */
  blank: (key: string) => Plan;
}

/**
 * The approved changes, applied in an order that keeps every id pointing
 * at its task: changes to tasks first, then what takes tasks out (from the
 * last up), then what adds. Returns the plans changed and each change's
 * outcome, in the order given.
 */
export function applyChanges(
  changes: Change[],
  ids: Record<string, TaskHandle>,
  input: ApplyInput,
): { plans: Map<string, Plan>; outcomes: Outcome[]; newLists: string[] } {
  const plans = new Map<string, Plan>();
  const planOf = (key: string) => {
    const had = plans.get(key) ?? input.plans.get(key);
    return had ?? input.blank(key);
  };
  const outcomes: Outcome[] = changes.map(() => ({ ok: false }));
  const newLists: string[] = [];
  const known = new Set<string>();
  const keyOf = (name: string) => {
    const k = input.listKey(name);
    return k && (input.plans.has(k) || known.has(k)) ? k : null;
  };
  // Lists first: what's added may go in them.
  changes.forEach((c, i) => {
    if (c.op !== "new_list") return;
    const key = input.listKey(c.name);
    if (!key) {
      outcomes[i] = { ok: false, why: "That name can't be a list." };
      return;
    }
    known.add(key);
    if (!input.plans.has(key)) newLists.push(c.name);
    outcomes[i] = { ok: true };
  });
  const handle = (i: number, id: string) => {
    const h = ids[id];
    if (!h) outcomes[i] = { ok: false, why: "That task isn't in the planner." };
    return h;
  };
  // 1. Changes in place.
  changes.forEach((c, i) => {
    if (c.op !== "update" && c.op !== "add_subtask") return;
    const h = handle(i, c.task);
    if (!h) return;
    const plan = planOf(h.listKey);
    const ref = locate(plan, h);
    const task = ref && taskAt(plan, ref);
    if (!ref || !task) {
      outcomes[i] = { ok: false, why: "That task changed or went since." };
      return;
    }
    const patch =
      c.op === "update"
        ? patchOf(c, task)
        : {
            subtasks: [
              ...task.subtasks,
              {
                done: false,
                title: c.title,
                priority: 0 as Priority,
                ...(c.due ? { due: c.due } : {}),
                subtasks: [],
                notes: [],
              },
            ],
          };
    plans.set(h.listKey, updateTask(plan, ref, patch));
    outcomes[i] = { ok: true };
  });
  // 2. What takes tasks out of where they are, the last first, so the
  // places of those before stay as they were.
  const outs = changes
    .map((c, i) => ({ c, i }))
    .filter(
      ({ c }) => c.op === "complete" || c.op === "delete" || c.op === "move",
    )
    .map(({ c, i }) => {
      const h = handle(i, (c as { task: string }).task);
      if (!h) return null;
      const ref = locate(planOf(h.listKey), h);
      if (!ref) {
        outcomes[i] = { ok: false, why: "That task changed or went since." };
        return null;
      }
      return { c, i, h, ref };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort(
      (a, b) =>
        b.ref.section - a.ref.section ||
        b.ref.item - a.ref.item ||
        (b.ref.path ?? [])
          .join(".")
          .localeCompare((a.ref.path ?? []).join(".")),
    );
  const moved: { task: Task; to: string; section?: string; i: number }[] = [];
  for (const { c, i, h, ref } of outs) {
    const plan = planOf(h.listKey);
    if (c.op === "complete") {
      if (taskAt(plan, ref)?.done) {
        outcomes[i] = { ok: true };
        continue;
      }
      plans.set(h.listKey, toggleTask(plan, ref));
      outcomes[i] = { ok: true };
    } else if (c.op === "delete") {
      plans.set(h.listKey, deleteTask(plan, ref));
      outcomes[i] = { ok: true };
    } else if (c.op === "move") {
      const to = keyOf(c.list);
      const task = taskAt(plan, ref);
      if (!to || !task) {
        outcomes[i] = { ok: false, why: "There's no list by that name." };
        continue;
      }
      if (to === h.listKey && !c.section) {
        outcomes[i] = { ok: true };
        continue;
      }
      plans.set(h.listKey, deleteTask(plan, ref));
      moved.push({ task: detached(task), to, section: c.section, i });
    }
  }
  // 3. What's added: new tasks, and the ones moved in.
  const put = (key: string, task: Task, section?: string) => {
    const at = sectionIndex(planOf(key), section);
    plans.set(key, addTask(at.plan, task, at.index));
  };
  for (const m of moved) {
    put(m.to, m.task, m.section);
    outcomes[m.i] = { ok: true };
  }
  changes.forEach((c, i) => {
    if (c.op !== "add") return;
    const key = keyOf(c.list);
    if (!key) {
      outcomes[i] = { ok: false, why: "There's no list by that name." };
      return;
    }
    const task: Task = {
      done: false,
      priority: 0,
      notes: [],
      ...patchOf(c),
      title: c.title,
      subtasks: (c.subtasks ?? []).map((s) => ({
        done: false,
        title: s.title,
        priority: 0 as Priority,
        ...(s.due ? { due: s.due } : {}),
        subtasks: [],
        notes: [],
      })),
    };
    put(key, task, c.section);
    outcomes[i] = { ok: true };
  });
  return { plans, outcomes, newLists };
}
