/**
 * A project's plan: Plan.md at the project root, tasks written the way
 * Obsidian's Tasks plugin writes them, so the file reads and checks off in
 * Obsidian too:
 *
 *   # Plan
 *
 *   ## To do
 *
 *   - [ ] Draft the discussion ⏫ 📅 2026-11-20 #writing
 *       - [ ] Compare with Cohen 1990
 *       Notes under a task are indented.
 *   - [x] Send the outline ✅ 2026-11-14
 *
 * `##` headings are the sections (a board's columns). Anything else in the
 * file is kept as it is, in its place.
 */

import { nextOccurrence, parseRule, type Rule, ruleText } from "./repeat";

export const PLAN_FILE = "Plan.md";

/** None, low, medium, high, highest: 🔽 🔼 ⏫ 🔺. */
export type Priority = 0 | 1 | 2 | 3 | 4;

const PRIORITY_MARK: Record<Exclude<Priority, 0>, string> = {
  1: "🔽",
  2: "🔼",
  3: "⏫",
  4: "🔺",
};
const MARK_PRIORITY: Record<string, Priority> = {
  "🔽": 1,
  "🔼": 2,
  "⏫": 3,
  "🔺": 4,
};

export interface Task {
  done: boolean;
  /** The words, tags and [[links]] included; dates and priority apart. */
  title: string;
  /** YYYY-MM-DD. */
  due?: string;
  /** When it starts (Obsidian Tasks' 🛫): a milestone with one is a phase. */
  start?: string;
  /** When it was checked off, YYYY-MM-DD. */
  doneOn?: string;
  priority: Priority;
  /** How it repeats: "every day", "every week"… (Obsidian Tasks' 🔁). */
  repeat?: Repeat;
  /**
   * Its time on its day, "HH:MM" or "HH:MM-HH:MM" (a meeting): written
   * `[time:: 10:00-11:00]`, a field Obsidian leaves alone.
   */
  time?: string;
  /**
   * Its deadline moved later on purpose: how many times, and the date it
   * first had. Written `[extended:: 2 from 2026-11-22]`.
   */
  extended?: Extended;
  /**
   * How a closed task ended, when not simply done: written
   * `[outcome:: dropped]`; its box stays checked, so Obsidian sees it closed.
   */
  outcome?: Outcome;
  /**
   * A conference, not a plain task: its dates are the task's span, its
   * deadlines its dated subtasks, its requirements the undated ones.
   * Written `[kind:: conference] [url:: …] [place:: …]`.
   */
  conference?: Conference;
  subtasks: Task[];
  /** Indented lines under it that aren't subtasks, as written. */
  notes: string[];
  /** Its line as read, kept while nothing on it changes. */
  raw?: string;
}

export type Item =
  | { kind: "task"; task: Task }
  | { kind: "line"; line: string };

export interface Section {
  /** The `##` heading; null for what comes before the first one. */
  title: string | null;
  items: Item[];
}

export interface Plan {
  sections: Section[];
}

/** Where a task is: its section and its place among the section's items. */
export interface TaskRef {
  section: number;
  item: number;
  /** For a subtask: its place under the task, level by level. */
  path?: number[];
}

/** A subtask's ref: `sub` under the task at `ref`. */
export const childRef = (ref: TaskRef, sub: number): TaskRef => ({
  ...ref,
  path: [...(ref.path ?? []), sub],
});

const TASK = /^- \[([ xX])\] (.*)$/;
const SUBTASK = /^\s+- \[([ xX])\] (.*)$/;
const DATE = "(\\d{4}-\\d{2}-\\d{2})";
const DUE = new RegExp(`\\s*📅\\s*${DATE}`);
const START = new RegExp(`\\s*🛫\\s*${DATE}`);
/** 🔁 and its rule, up to the next mark (a date, a priority) or a tag. */
const REPEAT =
  /\s*🔁\s*(every\b[^📅🛫✅⏫🔺🔼🔽#]*?)(?=\s*(?:[📅🛫✅⏫🔺🔼🔽#]|$))/u;

/** A repeat rule as written: "every week on Monday, Friday" (see repeat.ts). */
export type Repeat = string;
const DONE = new RegExp(`\\s*✅\\s*${DATE}`);
const PRIORITY = /\s*([🔺⏫🔼🔽])️?/u;

/** How a closed task ended, besides done. */
export type Outcome = "delegated" | "superseded" | "dropped";

export const OUTCOMES: { value: Outcome | undefined; label: string }[] = [
  { value: undefined, label: "Done" },
  { value: "delegated", label: "Delegated" },
  { value: "superseded", label: "Superseded" },
  { value: "dropped", label: "Dropped" },
];

/** A conference's own details (see Task.conference). */
export interface Conference {
  url?: string;
  place?: string;
}

const KIND_CONFERENCE = /\s*\[kind::\s*conference\s*\]/i;
const URL_FIELD = /\s*\[url::\s*([^\]\s][^\]]*?)\s*\]/i;
const PLACE_FIELD = /\s*\[place::\s*([^\]]*?)\s*\]/i;

const OUTCOME = /\s*\[outcome::\s*(delegated|superseded|dropped)\s*\]/i;

/**
 * How many days after its due date a task was closed (0: on time or early,
 * or no due date or close date to tell).
 */
/**
 * A conference whose last day is gone: an event that happened, not a task
 * left undone — it never turns overdue.
 */
export function isEventOver(task: Task, now = new Date()): boolean {
  return !!task.conference && !!task.due && task.due < today(now);
}

export function daysLate(task: Task): number {
  if (!task.done || !task.due || !task.doneOn) return 0;
  const day = (d: string) =>
    Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.max(
    0,
    Math.round((day(task.doneOn) - day(task.due)) / 86_400_000),
  );
}

export interface Extended {
  times: number;
  /** YYYY-MM-DD: the deadline before the first extension. */
  from: string;
}

const CLOCK = "(\\d{1,2}):(\\d{2})";
const TIME = new RegExp(
  `\\s*\\[time::\\s*${CLOCK}(?:\\s*[-–]\\s*${CLOCK})?\\s*\\]`,
  "i",
);
const EXTENDED = new RegExp(
  `\\s*\\[extended::\\s*(\\d+)\\s+from\\s+${DATE}\\s*\\]`,
  "i",
);

/** "9:5" → null, "9:05" → "09:05", "24:00" → null: a clock time, or none. */
export function clockTime(h: string | number, m: string | number) {
  const hh = Number(h);
  const mm = Number(m);
  if (!Number.isInteger(hh) || !Number.isInteger(mm)) return null;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** A task's time as written: "10:00", or "10:00-11:00" (end after start). */
export function timeText(start: string, end?: string): string {
  return end && end > start ? `${start}-${end}` : start;
}

/** A task's time apart: its start, and its end if it has one. */
export function timeParts(time?: string): { start?: string; end?: string } {
  if (!time) return {};
  const [start, end] = time.split("-");
  return { start, ...(end ? { end } : {}) };
}

/** A task's line, after the checkbox. */
function parseTaskText(done: boolean, text: string): Task {
  let rest = text;
  const take = (re: RegExp): string | undefined => {
    const m = re.exec(rest);
    if (!m) return undefined;
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
    return m[1];
  };
  const due = take(DUE);
  const start = take(START);
  const doneOn = take(DONE);
  const mark = take(PRIORITY);
  // The time and an extension: fields, taken out of the title.
  let time: string | undefined;
  const clock = TIME.exec(rest);
  if (clock) {
    const start = clockTime(clock[1], clock[2]);
    const end = clock[3] ? clockTime(clock[3], clock[4]) : null;
    if (start) {
      time = timeText(start, end ?? undefined);
      rest =
        rest.slice(0, clock.index) + rest.slice(clock.index + clock[0].length);
    }
  }
  const outcomeText = take(OUTCOME)?.toLowerCase() as Outcome | undefined;
  let conference: Conference | undefined;
  if (KIND_CONFERENCE.test(rest)) {
    rest = rest.replace(KIND_CONFERENCE, "");
    const url = take(URL_FIELD);
    const place = take(PLACE_FIELD)?.trim();
    conference = { ...(url ? { url } : {}), ...(place ? { place } : {}) };
  }
  let extended: Extended | undefined;
  const ext = EXTENDED.exec(rest);
  if (ext && Number(ext[1]) > 0) {
    extended = { times: Number(ext[1]), from: ext[2] };
    rest = rest.slice(0, ext.index) + rest.slice(ext.index + ext[0].length);
  }
  const ruleMatch = REPEAT.exec(rest);
  const every =
    ruleMatch && parseRule(ruleMatch[1])
      ? ruleText(parseRule(ruleMatch[1]) as Rule)
      : undefined;
  if (every && ruleMatch) {
    rest =
      rest.slice(0, ruleMatch.index) +
      rest.slice(ruleMatch.index + ruleMatch[0].length);
  }
  return {
    done,
    title: rest.trim(),
    due,
    ...(start ? { start } : {}),
    doneOn,
    priority: mark ? MARK_PRIORITY[mark] : 0,
    ...(every ? { repeat: every } : {}),
    ...(time ? { time } : {}),
    ...(extended ? { extended } : {}),
    ...(outcomeText ? { outcome: outcomeText } : {}),
    ...(conference ? { conference } : {}),
    subtasks: [],
    notes: [],
  };
}

/** How far a line is indented, a tab counting as four spaces. */
const indentOf = (line: string) =>
  (/^\s*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;

export function parsePlan(text: string): Plan {
  const sections: Section[] = [{ title: null, items: [] }];
  let current = sections[0];
  let last: Task | null = null;
  let stack: { indent: number; task: Task }[] = [];
  // Blank lines after a task, held until the next line says whose they are:
  // a paragraph break in its notes if that line is indented, else loose.
  let blanks: string[] = [];
  const looseBlanks = () => {
    for (const b of blanks) current.items.push({ kind: "line", line: b });
    blanks = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (last && line.trim() === "") {
      blanks.push(line);
      continue;
    }
    if (
      blanks.length &&
      !(last && /^\s+\S/.test(line) && !SUBTASK.exec(line))
    ) {
      // As before: past a blank line, a subtask isn't the task's any more.
      looseBlanks();
      last = null;
    }
    const heading = /^## (.*)$/.exec(line);
    if (heading) {
      current = { title: heading[1].trim(), items: [] };
      sections.push(current);
      last = null;
      continue;
    }
    const task = TASK.exec(line);
    if (task) {
      last = { ...parseTaskText(task[1] !== " ", task[2]), raw: line };
      current.items.push({ kind: "task", task: last });
      stack = [{ indent: 0, task: last }];
      continue;
    }
    if (last && /^\s+\S/.test(line)) {
      // Nested as indented: a task under the nearest one less indented.
      const indent = indentOf(line);
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }
      const parent = stack[stack.length - 1].task;
      const sub = SUBTASK.exec(line);
      if (sub) {
        const child = { ...parseTaskText(sub[1] !== " ", sub[2]), raw: line };
        parent.subtasks.push(child);
        stack.push({ indent, task: child });
      } else {
        parent.notes.push(...blanks, line);
        blanks = [];
      }
      continue;
    }
    last = null;
    current.items.push({ kind: "line", line });
  }
  looseBlanks();
  // The split leaves one empty line for a final newline: not an item.
  const tail = sections[sections.length - 1].items;
  const end = tail[tail.length - 1];
  if (end?.kind === "line" && end.line === "") tail.pop();
  return { sections };
}

function taskLine(task: Task, indent = ""): string {
  // Unchanged: as it was written (tags after the date, say).
  if (task.raw !== undefined) {
    const was = TASK.exec(task.raw.trimStart());
    if (was) {
      const read = parseTaskText(was[1] !== " ", was[2]);
      if (canonical(read) === canonical(task))
        return indent + task.raw.trimStart();
      // Only checked off, or back: the line as written, its box and date.
      const same = (t: Task) => canonical({ ...t, done: false });
      // A closed task's outcome changed: written anew, not as it was.
      const outcomeKept =
        !task.done || (read.outcome ?? "") === (task.outcome ?? "");
      if (same(read) === same(task) && outcomeKept) {
        const box = (indent + task.raw.trimStart()).replace(
          /- \[[ xX]\]/,
          `- [${task.done ? "x" : " "}]`,
        );
        // Open again: its outcome goes with its done date.
        const bare = task.done
          ? box.replace(DONE, "")
          : box.replace(DONE, "").replace(OUTCOME, "");
        return task.done && task.doneOn ? `${bare} ✅ ${task.doneOn}` : bare;
      }
    }
  }
  const parts = [`${indent}- [${task.done ? "x" : " "}] ${task.title}`];
  // Fields before the marks: Obsidian's Tasks reads its marks from the end.
  if (task.time) parts.push(`[time:: ${task.time}]`);
  if (task.extended)
    parts.push(
      `[extended:: ${task.extended.times} from ${task.extended.from}]`,
    );
  if (task.done && task.outcome) parts.push(`[outcome:: ${task.outcome}]`);
  if (task.conference) {
    parts.push("[kind:: conference]");
    if (task.conference.url) parts.push(`[url:: ${task.conference.url}]`);
    if (task.conference.place)
      parts.push(`[place:: ${task.conference.place.replace(/[[\]]/g, "")}]`);
  }
  if (task.priority) parts.push(PRIORITY_MARK[task.priority]);
  if (task.repeat) parts.push(`🔁 ${task.repeat}`);
  if (task.start) parts.push(`🛫 ${task.start}`);
  if (task.due) parts.push(`📅 ${task.due}`);
  if (task.done && task.doneOn) parts.push(`✅ ${task.doneOn}`);
  return parts.join(" ");
}

/** A task's fields that show on its line. */
const canonical = (t: Task) =>
  JSON.stringify([
    t.done,
    t.title,
    t.priority,
    t.repeat ?? "",
    t.start ?? "",
    t.due ?? "",
    t.done ? (t.doneOn ?? "") : "",
    t.time ?? "",
    t.extended ? `${t.extended.times} ${t.extended.from}` : "",
    t.done ? (t.outcome ?? "") : "",
    t.conference
      ? `${t.conference.url ?? ""} ${t.conference.place ?? ""}`
      : "-",
  ]);

export function serializePlan(plan: Plan): string {
  const lines: string[] = [];
  for (const section of plan.sections) {
    if (section.title !== null) lines.push(`## ${section.title}`);
    for (const item of section.items) {
      if (item.kind === "line") {
        lines.push(item.line);
        continue;
      }
      const emit = (task: Task, depth: number) => {
        lines.push(taskLine(task, "    ".repeat(depth)));
        for (const sub of task.subtasks) emit(sub, depth + 1);
        lines.push(...notesUnder(task.notes, depth));
      };
      emit(item.task, 0);
    }
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

/** A plan to start from. */
/** A new plan: its title alone; sections are added as the work needs. */
export function newPlanText(name: string): string {
  return `# ${name}\n`;
}

const SECTION_DUE = new RegExp(`\\s*📅\\s*${DATE}\\s*$`);

/** A section's name, its date left out: "Draft" from "Draft 📅 2026-12-01". */
export const sectionName = (title: string) =>
  title.replace(SECTION_DUE, "").trim();

/** When a section is to be done by, if it says. */
export const sectionDue = (title: string | null) =>
  title ? SECTION_DUE.exec(title)?.[1] : undefined;

/** A section's title with this date (or none). */
export const withSectionDue = (title: string, due?: string) =>
  due ? `${sectionName(title)} 📅 ${due}` : sectionName(title);

export const today = (now = new Date()): string => {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 10);
};

/** Tags in a title: #word, as Obsidian has them. */
export function tagsOf(title: string): string[] {
  return [...title.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]);
}

/** The sections that hold tasks (headings), with their indices. */
export function taskSections(plan: Plan): { index: number; title: string }[] {
  return plan.sections.flatMap((s, index) =>
    s.title === null ? [] : [{ index, title: s.title }],
  );
}

export function taskAt(plan: Plan, ref: TaskRef): Task | undefined {
  const item = plan.sections[ref.section]?.items[ref.item];
  let task = item?.kind === "task" ? item.task : undefined;
  for (const i of ref.path ?? []) task = task?.subtasks[i];
  return task;
}

/** `task` with the one at `path` under it changed (null: taken out). */
function changedAt(
  task: Task,
  path: number[],
  change: (t: Task) => Task | null,
): Task {
  const [i, ...rest] = path;
  const child = task.subtasks[i];
  if (!child) return task;
  const next = rest.length ? changedAt(child, rest, change) : change(child);
  const subtasks = [...task.subtasks];
  if (next) subtasks[i] = next;
  else subtasks.splice(i, 1);
  return { ...task, subtasks };
}

/** Every task in the plan, with where it is. */
export function allTasks(
  plan: Plan,
): { task: Task; ref: TaskRef; section: string | null }[] {
  return plan.sections.flatMap((s, section) =>
    s.items.flatMap((item, i) =>
      item.kind === "task"
        ? [{ task: item.task, ref: { section, item: i }, section: s.title }]
        : [],
    ),
  );
}

const clone = (plan: Plan): Plan => structuredClone(plan);

/** The index just after a section's last task (before its trailing blanks). */
function endOfTasks(section: Section): number {
  let at = section.items.length;
  while (at > 0) {
    const item = section.items[at - 1];
    if (item.kind === "line" && item.line.trim() === "") at--;
    else break;
  }
  return at;
}

/** Keeps a blank line between a section's heading and its first task. */
function insertTask(section: Section, at: number, task: Task) {
  if (section.title !== null && at === 0) {
    const first = section.items[0];
    if (!(first?.kind === "line" && first.line.trim() === "")) {
      section.items.unshift({ kind: "line", line: "" });
    }
    at = 1;
  }
  // Under the plan's "# Title" (or any other text): a blank line first.
  const before = section.items[at - 1];
  if (before?.kind === "line" && before.line.trim() !== "") {
    section.items.splice(at, 0, { kind: "line", line: "" });
    at++;
  }
  section.items.splice(at, 0, { kind: "task", task });
  // And one after the last task, before the next heading.
  const end = endOfTasks(section);
  if (end === section.items.length)
    section.items.push({ kind: "line", line: "" });
}

/** A new task at the end of a section (the first one with a heading if none). */
export function addTask(
  plan: Plan,
  fields: Partial<Task> & { title: string },
  section?: number,
): Plan {
  const next = clone(plan);
  // No sections: under the title, where tasks without one go.
  const index = section ?? taskSections(next)[0]?.index ?? 0;
  const target = next.sections[index];
  insertTask(target, endOfTasks(target), {
    done: false,
    priority: 0,
    subtasks: [],
    notes: [],
    ...fields,
  });
  return next;
}

export function updateTask(
  plan: Plan,
  ref: TaskRef,
  patch: Partial<Task>,
): Plan {
  const next = clone(plan);
  const item = next.sections[ref.section]?.items[ref.item];
  if (item?.kind !== "task") return plan;
  item.task = ref.path?.length
    ? changedAt(item.task, ref.path, (t) => ({ ...t, ...patch }))
    : { ...item.task, ...patch };
  return next;
}

/** Checks a task off (dated today), or back on. */
/** The date a repeating task comes back on after `from`; null once it ends. */
export function nextDate(from: string, repeat: Repeat): string | null {
  const rule = parseRule(repeat);
  return rule ? nextOccurrence(from, rule) : null;
}

/**
 * Checks a task off (dated today), or back on. A repeating one comes back
 * as a new task above it, due next time, as Obsidian's Tasks does it.
 */
export function toggleTask(plan: Plan, ref: TaskRef, now = new Date()): Plan {
  const task = taskAt(plan, ref);
  if (!task) return plan;
  const checked = updateTask(plan, ref, {
    done: !task.done,
    doneOn: task.done ? undefined : today(now),
    // Open again: no longer ended any way.
    ...(task.done ? { outcome: undefined } : {}),
  });
  if (task.done || !task.repeat || ref.path?.length) return checked;
  const due = nextDate(task.due ?? today(now), task.repeat);
  // Past its end: done for good.
  if (!due) return checked;
  const again: Task = {
    ...detached(task),
    done: false,
    doneOn: undefined,
    // Next time starts on time: at the same hour, not extended.
    extended: undefined,
    outcome: undefined,
    due,
    // Several days long: the same length next time.
    ...(task.start && task.due
      ? { start: shiftedDay(task.start, dayCount(task.due, due)) }
      : {}),
    subtasks: task.subtasks.map((s) => ({
      ...detached(s),
      done: false,
      doneOn: undefined,
      // A conference next year: its deadlines a year on too.
      ...(task.conference && s.due && task.due
        ? { due: shiftedDay(s.due, dayCount(task.due, due)) }
        : {}),
    })),
  };
  checked.sections[ref.section].items.splice(ref.item, 0, {
    kind: "task",
    task: again,
  });
  return checked;
}

const utcDay = (iso: string) =>
  Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const dayCount = (from: string, to: string) =>
  Math.round((utcDay(to) - utcDay(from)) / 86_400_000);
const shiftedDay = (iso: string, days: number) =>
  new Date(utcDay(iso) + days * 86_400_000).toISOString().slice(0, 10);

export function toggleSubtask(
  plan: Plan,
  ref: TaskRef,
  sub: number,
  now = new Date(),
): Plan {
  return toggleTask(plan, childRef(ref, sub), now);
}

export function deleteTask(plan: Plan, ref: TaskRef): Plan {
  if (!taskAt(plan, ref)) return plan;
  const next = clone(plan);
  if (ref.path?.length) {
    const item = next.sections[ref.section].items[ref.item];
    if (item.kind === "task") {
      item.task = changedAt(item.task, ref.path, () => null);
    }
    return next;
  }
  next.sections[ref.section].items.splice(ref.item, 1);
  return next;
}

/**
 * Moves a task to another section, before the task at `before` there (an
 * item index), or at its end.
 */
export function moveTask(
  plan: Plan,
  ref: TaskRef,
  section: number,
  before?: number,
): Plan {
  const task = taskAt(plan, ref);
  if (!task || !plan.sections[section]) return plan;
  // A subtask: out of its parent, then a task of the section.
  const next = ref.path?.length ? deleteTask(plan, ref) : clone(plan);
  if (!ref.path?.length) next.sections[ref.section].items.splice(ref.item, 1);
  let at = before;
  if (
    at !== undefined &&
    section === ref.section &&
    ref.item < at &&
    !ref.path?.length
  )
    at--;
  const target = next.sections[section];
  insertTask(target, at ?? endOfTasks(target), structuredClone(task));
  return next;
}

export function addSection(plan: Plan, title: string): Plan {
  const next = clone(plan);
  const last = next.sections[next.sections.length - 1];
  const end = last.items[last.items.length - 1];
  if (!(end?.kind === "line" && end.line.trim() === "")) {
    last.items.push({ kind: "line", line: "" });
  }
  next.sections.push({ title, items: [{ kind: "line", line: "" }] });
  return next;
}

export function renameSection(plan: Plan, index: number, title: string): Plan {
  if (plan.sections[index]?.title == null) return plan;
  const next = clone(plan);
  next.sections[index].title = title;
  return next;
}

/** A task's description: its note lines, without their indent. */
const PIN = /^\s*📌\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/;

/** The least indent of the lines with text in them. */
const leastIndent = (lines: string[]) =>
  Math.min(
    ...lines.filter((l) => l.trim()).map((l) => indentOf(l)),
    Number.POSITIVE_INFINITY,
  );

/**
 * A task's notes as written under it at this depth: moved right as a block
 * when they sit no deeper than its line (a subtask's notes would otherwise
 * be read back as its parent's).
 */
function notesUnder(notes: string[], depth: number): string[] {
  const shift = 4 * (depth + 1) - leastIndent(notes);
  if (!(shift > 0) || !Number.isFinite(shift)) return notes;
  const pad = " ".repeat(shift);
  return notes.map((n) => (n.trim() ? pad + n : n));
}

/** A task's description: its note lines (pins apart), without their indent. */
export const notesText = (task: Task) => {
  const lines = task.notes.filter((n) => !PIN.test(n));
  const least = leastIndent(lines);
  return lines
    .map((n) => {
      const flat = n.replace(/^\s+/, (s) => s.replace(/\t/g, "    "));
      return Number.isFinite(least)
        ? flat.slice(Math.min(least, indentOf(flat)))
        : "";
    })
    .join("\n")
    .trim();
};

/** Description text as note lines under the task, its pins kept after. */
export const notesLines = (text: string, pins: string[] = []) => [
  ...(text.trim()
    ? text
        .trim()
        .split("\n")
        .map((l) => `    ${l}`)
    : []),
  ...pins.map((p) => `    📌 [[${p}]]`),
];

/** The notes pinned to a task (papers, ideas, topics), by name. */
export const pinsOf = (task: Task): string[] =>
  task.notes.flatMap((n) => {
    const m = PIN.exec(n);
    return m ? [m[1].trim()] : [];
  });

/** The task's notes with these pins (its description as it was). */
export const withPins = (task: Task, pins: string[]): string[] =>
  notesLines(notesText(task), [...new Set(pins)]);

/** A copy of a task to put in another plan (its line rewritten there). */
export const detached = (task: Task): Task => {
  const { raw: _raw, ...rest } = task;
  return { ...rest, subtasks: task.subtasks.map(detached) };
};

/**
 * Deletes a heading; its tasks go to the heading before it (or the first
 * one left), or stay above the headings if there's none.
 */
export function deleteSection(plan: Plan, index: number): Plan {
  const section = plan.sections[index];
  if (!section || section.title === null) return plan;
  const next = clone(plan);
  const [gone] = next.sections.splice(index, 1);
  const tasks = gone.items.filter((i) => i.kind === "task");
  if (tasks.length === 0) return next;
  // The heading before, else the first left that isn't the opening part.
  let target = index - 1;
  if (target < 1 || next.sections[target]?.title == null) {
    target = next.sections.findIndex((s, i) => i > 0 && s.title !== null);
  }
  if (target < 0) target = 0;
  const into = next.sections[target];
  for (const item of tasks) {
    if (item.kind === "task") insertTask(into, endOfTasks(into), item.task);
  }
  return next;
}

/** Makes a task a subtask of another, its own subtasks under it. */
export function nestTask(plan: Plan, ref: TaskRef, parent: TaskRef): Plan {
  const task = taskAt(plan, ref);
  const host = taskAt(plan, parent);
  if (
    !task ||
    !host ||
    (ref.section === parent.section && ref.item === parent.item)
  ) {
    return plan;
  }
  // Its own subtasks come along, under it.
  const withSubs = updateTask(plan, parent, {
    subtasks: [...host.subtasks, detached(task)],
  });
  return deleteTask(withSubs, ref);
}

/** Makes a subtask a task again, right after its parent. */
export function promoteSubtask(plan: Plan, ref: TaskRef, sub: number): Plan {
  const host = taskAt(plan, ref);
  const child = host?.subtasks[sub];
  if (!host || !child) return plan;
  const next = updateTask(plan, ref, {
    subtasks: host.subtasks.filter((_, i) => i !== sub),
  });
  const section = next.sections[ref.section];
  section.items.splice(ref.item + 1, 0, {
    kind: "task",
    task: detached(child),
  });
  return next;
}

/** The plan's opening lines, where its properties are (between "---"s). */
function frontmatter(plan: Plan): { start: number; end: number } | null {
  const items = plan.sections[0]?.items ?? [];
  const line = (i: number) => {
    const item = items[i];
    return item?.kind === "line" ? item.line : null;
  };
  if (line(0)?.trim() !== "---") return null;
  for (let i = 1; i < items.length; i++) {
    if (line(i)?.trim() === "---") return { start: 0, end: i };
  }
  return null;
}

/** A property of the plan (between its "---"s), as written. */
function property(plan: Plan, name: string): string | undefined {
  const fm = frontmatter(plan);
  if (!fm) return undefined;
  const re = new RegExp(`^${name}:\\s*['"]?([^'"]*?)['"]?\\s*$`);
  for (let i = fm.start + 1; i < fm.end; i++) {
    const item = plan.sections[0].items[i];
    const m = item.kind === "line" && re.exec(item.line);
    if (m) return m[1];
  }
  return undefined;
}

/** Sets a property (or takes it away), the others kept. */
function setProperty(
  plan: Plan,
  name: string,
  value: string | undefined,
): Plan {
  const next = clone(plan);
  const items = next.sections[0].items;
  const fm = frontmatter(next);
  const line = `${name}: ${value}`;
  if (fm) {
    const at = items.findIndex(
      (item, i) =>
        i > fm.start &&
        i < fm.end &&
        item.kind === "line" &&
        item.line.startsWith(`${name}:`),
    );
    if (value && at >= 0) items[at] = { kind: "line", line };
    else if (value) items.splice(fm.end, 0, { kind: "line", line });
    else if (at >= 0) {
      items.splice(at, 1);
      // Nothing left between the "---"s: no properties at all.
      if (fm.end - 1 === fm.start + 1) items.splice(fm.start, 2);
    }
    return next;
  }
  if (!value) return plan;
  items.unshift(
    { kind: "line", line: "---" },
    { kind: "line", line },
    { kind: "line", line: "---" },
  );
  return next;
}

/** The project's own deadline, as its plan's `due` property. */
export function projectDue(plan: Plan): string | undefined {
  const due = property(plan, "due");
  return due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : undefined;
}

/** Sets the project's deadline (or takes it away), its other properties kept. */
export const setProjectDue = (plan: Plan, due: string | undefined) =>
  setProperty(plan, "due", due);

const PRIORITY_NAMES = ["", "low", "medium", "high", "highest"] as const;

/** The project's priority, as its plan's `priority` property. */
export function projectPriority(plan: Plan): Priority {
  const p = PRIORITY_NAMES.indexOf(
    (property(plan, "priority") ?? "").toLowerCase() as never,
  );
  return (p > 0 ? p : 0) as Priority;
}

export const setProjectPriority = (plan: Plan, priority: Priority) =>
  setProperty(plan, "priority", PRIORITY_NAMES[priority] || undefined);

/** The project is finished (its plan's `status: completed`). */
export const projectDone = (plan: Plan) =>
  property(plan, "status")?.toLowerCase() === "completed";

export const setProjectDone = (plan: Plan, done: boolean) =>
  setProperty(plan, "status", done ? "completed" : undefined);

/** The notes pinned to a section: 📌 [[…]] lines under its heading. */
export function sectionPins(plan: Plan, index: number): string[] {
  return (plan.sections[index]?.items ?? []).flatMap((i) => {
    if (i.kind !== "line") return [];
    const m = PIN.exec(i.line);
    return m ? [m[1].trim()] : [];
  });
}

/** A section with these pins, right under its heading; the rest kept. */
export function setSectionPins(
  plan: Plan,
  index: number,
  pins: string[],
): Plan {
  const section = plan.sections[index];
  if (!section || section.title === null) return plan;
  const next = clone(plan);
  const items = next.sections[index].items.filter(
    (i) => !(i.kind === "line" && PIN.test(i.line)),
  );
  // Under the heading, apart from its tasks by a blank line.
  while (items[0]?.kind === "line" && items[0].line.trim() === "")
    items.shift();
  const lines = [...new Set(pins)].map((p) => ({
    kind: "line" as const,
    line: `📌 [[${p}]]`,
  }));
  next.sections[index].items = [
    ...lines,
    ...(items.length || lines.length
      ? [{ kind: "line" as const, line: "" }]
      : []),
    ...items,
  ];
  return next;
}
