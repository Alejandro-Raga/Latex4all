/**
 * The Planner's calendar: every dated thing in the plans, by day (tasks,
 * milestones, projects' deadlines), the days a month or week shows, and the
 * same written as an .ics file for Apple, Google or Outlook calendars.
 */
import { milestones } from "./milestones";
import {
  type Plan,
  projectDue,
  timeParts,
  timeText,
  sectionDue,
  sectionName,
  type TaskRef,
  taskAt,
  today,
} from "./plan-file";
import {
  datedSubtasks,
  isSpecialSection,
  readingItems,
  workTasks,
} from "./reading";

export type EntryKind = "task" | "milestone" | "deadline" | "reading";

export interface CalendarEntry {
  kind: EntryKind;
  /** YYYY-MM-DD. */
  date: string;
  title: string;
  done: boolean;
  /** The plan it's in. */
  listKey: string;
  listName: string;
  /** The task or milestone, to change it (not for deadlines). */
  ref?: TaskRef;
  /** A task's time on the day: "HH:MM" or "HH:MM-HH:MM". */
  time?: string;
  /** Its first day, when it lasts several (a conference); `date` is its last. */
  start?: string;
  /** A conference's own days or one of its deadlines: the conference. */
  conference?: string;
}

/** The longest span shown day by day (longer: its first and last days). */
const MAX_SPAN_DAYS = 62;

/**
 * The days an entry shows on: its date, or each day from its start to its
 * date (only the two ends when it lasts months).
 */
export function entryDays(entry: CalendarEntry): string[] {
  if (!entry.start || entry.start >= entry.date) return [entry.date];
  const days: string[] = [];
  for (let d = entry.start; d <= entry.date; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > MAX_SPAN_DAYS) return [entry.start, entry.date];
  }
  return days;
}

/** Everything dated in these plans. */
export function calendarEntries(
  plans: { key: string; name: string; plan: Plan; project: boolean }[],
): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  for (const { key, name, plan, project } of plans) {
    for (const t of [...workTasks(plan), ...datedSubtasks(plan)]) {
      if (!t.task.due) continue;
      // A conference's deadline says whose: "Full paper" alone says little.
      const top = t.ref.path?.length
        ? taskAt(plan, { section: t.ref.section, item: t.ref.item })
        : undefined;
      const conference = t.task.conference
        ? t.task.title
        : top?.conference
          ? top.title
          : undefined;
      out.push({
        kind: "task",
        date: t.task.due,
        title:
          conference && top?.conference
            ? `${conference}: ${t.task.title}`
            : t.task.title,
        ...(conference ? { conference } : {}),
        done: t.task.done,
        listKey: key,
        listName: name,
        ref: t.ref,
        ...(t.task.time ? { time: t.task.time } : {}),
        ...(t.task.start && t.task.start < t.task.due
          ? { start: t.task.start }
          : {}),
      });
    }
    for (const r of readingItems(plan)) {
      if (!r.task.due) continue;
      out.push({
        kind: "reading",
        date: r.task.due,
        title: r.title,
        done: r.status === "read",
        listKey: key,
        listName: name,
        ref: r.ref,
      });
    }
    // A section with a date: a step to reach by then.
    plan.sections.forEach((section) => {
      const due = sectionDue(section.title);
      if (!due || !section.title || isSpecialSection(section.title)) return;
      out.push({
        kind: "milestone",
        date: due,
        title: sectionName(section.title),
        done: false,
        listKey: key,
        listName: name,
      });
    });
    for (const m of milestones(plan)) {
      if (!m.task.due) continue;
      out.push({
        kind: "milestone",
        date: m.task.due,
        title: m.task.title,
        done: m.task.done,
        listKey: key,
        listName: name,
        ref: m.ref,
      });
    }
    const due = project ? projectDue(plan) : undefined;
    if (due) {
      out.push({
        kind: "deadline",
        date: due,
        title: `${name} is due`,
        done: false,
        listKey: key,
        listName: name,
      });
    }
  }
  return out;
}

const asDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (iso: string, n: number) => {
  const d = asDate(iso);
  d.setDate(d.getDate() + n);
  return today(d);
};

/** The Monday of the week a day is in. */
export function weekStart(iso: string): string {
  const day = asDate(iso).getDay();
  return addDays(iso, -((day + 6) % 7));
}

/** The seven days of a day's week, Monday first. */
export function weekDays(iso: string): string[] {
  const start = weekStart(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** The six weeks a month's calendar shows, Monday first. */
export function monthDays(year: number, month: number): string[] {
  const first = today(new Date(year, month, 1));
  const start = weekStart(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Moves a day by whole months, kept within the month. */
export function shiftMonth(iso: string, months: number): string {
  const d = asDate(iso);
  return today(new Date(d.getFullYear(), d.getMonth() + months, 1));
}

export { addDays };

/* ─────────────────────────── .ics ─────────────────────────── */

const icsText = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

/** Lines no longer than 75 characters, as the format asks. */
const fold = (line: string) => {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    parts.push(rest.slice(0, 75));
    rest = ` ${rest.slice(75)}`;
  }
  parts.push(rest);
  return parts.join("\r\n");
};

/** A short stable id, so a calendar updates an event rather than doubling it. */
function uid(entry: CalendarEntry): string {
  let hash = 0;
  for (const ch of `${entry.listKey}|${entry.kind}|${entry.title}`) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return `${entry.kind}-${hash.toString(36)}@latex4all`;
}

/** Readable titles: links as their text, tags and marks left out. */
const plainTitle = (title: string) =>
  title
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (_, n: string, a?: string) => a ?? n,
    )
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();

/** An hour after "HH:MM", up to the day's last minute. */
function hourAfter(start: string): string {
  const [h, m] = start.split(":").map(Number);
  return h >= 23
    ? "23:59"
    : `${String(h + 1).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A task's time moved to start at `hour` o'clock, keeping how long it
 * lasts; one without a time (or an end) starts then, with no end.
 */
export function timeAt(hour: number, was?: string): string {
  const start = `${pad(hour)}:00`;
  const { start: s0, end: e0 } = timeParts(was);
  if (!s0 || !e0) return start;
  const end = Math.min(hour * 60 + minutesOf(e0) - minutesOf(s0), 23 * 60 + 59);
  return timeText(start, `${pad(Math.floor(end / 60))}:${pad(end % 60)}`);
}

/** Minutes since midnight of "HH:MM". */
export const minutesOf = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h * 60 + m;
};

/**
 * Timed entries of a day side by side where they overlap: each one's
 * column, and how many columns its overlapping group needs.
 */
export function layOutDay<E extends { time?: string }>(
  entries: E[],
  minimum = 30,
): {
  entry: E;
  top: number;
  length: number;
  column: number;
  columns: number;
}[] {
  const timed = entries
    .map((entry) => {
      const { start, end } = timeParts(entry.time);
      if (!start) return null;
      const top = minutesOf(start);
      const stop = end && end > start ? minutesOf(end) : top + 60;
      return { entry, top, length: Math.max(stop - top, minimum) };
    })
    .filter((x): x is { entry: E; top: number; length: number } => !!x)
    .sort((a, b) => a.top - b.top || b.length - a.length);
  const out: {
    entry: E;
    top: number;
    length: number;
    column: number;
    columns: number;
  }[] = [];
  let group: typeof out = [];
  let groupEnd = -1;
  const close = () => {
    const columns = Math.max(1, ...group.map((g) => g.column + 1));
    for (const g of group) g.columns = columns;
    out.push(...group);
    group = [];
  };
  for (const t of timed) {
    if (t.top >= groupEnd) {
      close();
      groupEnd = -1;
    }
    // The first column free at its start.
    const busy = new Set(
      group.filter((g) => g.top + g.length > t.top).map((g) => g.column),
    );
    let column = 0;
    while (busy.has(column)) column++;
    group.push({ ...t, column, columns: 1 });
    groupEnd = Math.max(groupEnd, t.top + t.length);
  }
  close();
  return out;
}

/** All-day events for the entries not done, as an .ics calendar. */
export function toIcs(entries: CalendarEntry[], now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Latex4All//Planner//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Latex4All",
  ];
  for (const e of entries) {
    if (e.done) continue;
    // Several days long: from its first day through its last.
    const start = (e.start ?? e.date).replace(/-/g, "");
    const end = addDays(e.date, 1).replace(/-/g, "");
    const at = timeParts(e.start ? undefined : e.time);
    // A task with a time: an event at that time (an hour if it has no end),
    // in the computer's own time zone, and busy.
    const until = at.start && (at.end ?? hourAfter(at.start));
    const timed =
      at.start && until
        ? [
            `DTSTART:${start}T${at.start.replace(":", "")}00`,
            `DTEND:${start}T${until.replace(":", "")}00`,
          ]
        : null;
    const what =
      e.kind === "deadline"
        ? plainTitle(e.title)
        : e.kind === "milestone"
          ? `◆ ${plainTitle(e.title)} (${e.listName})`
          : e.kind === "reading"
            ? `Read: ${plainTitle(e.title)} (${e.listName})`
            : `${plainTitle(e.title)} (${e.listName})`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid(e)}`,
      `DTSTAMP:${stamp}`,
      ...(timed ?? [`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`]),
      fold(`SUMMARY:${icsText(what)}`),
      `CATEGORIES:${{ task: "Task", milestone: "Milestone", deadline: "Deadline", reading: "Reading" }[e.kind]}`,
      timed ? "TRANSP:OPAQUE" : "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
