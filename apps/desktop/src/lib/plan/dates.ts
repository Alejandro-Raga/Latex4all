/** How a due date reads in a list: "Today", "Tomorrow", "Fri", "20 Nov". */
import { today } from "./plan-file";

export type DueTone = "overdue" | "today" | "soon" | "later";

const DAY = 86_400_000;

const asDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** Days from today to `iso`: negative when past. */
export function daysUntil(iso: string, now = new Date()): number {
  const start = asDate(today(now));
  return Math.round((asDate(iso).getTime() - start.getTime()) / DAY);
}

export function dueLabel(
  iso: string,
  now = new Date(),
): { label: string; tone: DueTone } {
  const days = daysUntil(iso, now);
  const date = asDate(iso);
  const short = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  if (days < 0) {
    return { label: days === -1 ? "Yesterday" : short, tone: "overdue" };
  }
  if (days === 0) return { label: "Today", tone: "today" };
  if (days === 1) return { label: "Tomorrow", tone: "soon" };
  if (days < 7) {
    return {
      label: date.toLocaleDateString(undefined, { weekday: "short" }),
      tone: "soon",
    };
  }
  return { label: short, tone: "later" };
}

/** The date `days` from today, as YYYY-MM-DD. */
export function dayFromToday(days: number, now = new Date()): string {
  const d = asDate(today(now));
  d.setDate(d.getDate() + days);
  return today(d);
}

/** `iso` moved by `days`, by the calendar (a day the clocks change on is
 *  23 or 25 hours long, so adding 24-hour days can land on the wrong one). */
export function addDays(iso: string, days: number): string {
  const d = asDate(iso);
  d.setDate(d.getDate() + days);
  return today(d);
}

/**
 * Something that lasts several days (a conference), as its days read:
 * "13–16 Dec", "30 Nov – 2 Dec"; with its tone (today while it runs).
 */
export function spanLabel(
  start: string,
  due: string,
  now = new Date(),
): { label: string; tone: DueTone } {
  if (start >= due) return dueLabel(due, now);
  const from = asDate(start);
  const to = asDate(due);
  const format = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(to.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  // "13–16 Dec" in the reader's own order (not in TypeScript's types yet).
  const range = (
    format as Intl.DateTimeFormat & {
      formatRange?: (a: Date, b: Date) => string;
    }
  ).formatRange;
  const label = range
    ? range.call(format, from, to)
    : `${format.format(from)} – ${format.format(to)}`;
  if (daysUntil(due, now) < 0) return { label, tone: "overdue" };
  const ahead = daysUntil(start, now);
  if (ahead <= 0) return { label, tone: "today" };
  return { label, tone: ahead < 7 ? "soon" : "later" };
}

/**
 * The day a task shows under in lists by day: its date; for one that
 * lasts several days, its first day while ahead, today while it runs.
 */
export function listDay(
  task: { start?: string; due?: string },
  now = new Date(),
): string | undefined {
  if (!task.due) return undefined;
  if (!task.start || task.start >= task.due) return task.due;
  if (daysUntil(task.due, now) < 0) return task.due;
  return daysUntil(task.start, now) > 0 ? task.start : today(now);
}

/** Whether a task is on `days` from today: its date, or within its days. */
export function onDay(
  task: { start?: string; due?: string },
  days: number,
  now = new Date(),
): boolean {
  if (!task.due) return false;
  const end = daysUntil(task.due, now);
  if (!task.start || task.start >= task.due) return end === days;
  return daysUntil(task.start, now) <= days && end >= days;
}
