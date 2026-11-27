/**
 * Extending a deadline: the date moves later and the task remembers it, how
 * many times and from when, instead of the old date simply disappearing.
 */
import { type Task, today } from "./plan-file";

/** The date `days` after `iso`, as YYYY-MM-DD. */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return today(new Date(y, m - 1, d + days));
}

/** The same day a month later (the month's last day if it's shorter). */
export function addMonth(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(y, m + 1, 0).getDate();
  return today(new Date(y, m, Math.min(d, last)));
}

/** The ways to extend offered, each with the date it leads to. */
export function extensionChoices(due: string) {
  return [
    { label: "1 day", to: addDays(due, 1) },
    { label: "3 days", to: addDays(due, 3) },
    { label: "1 week", to: addDays(due, 7) },
    { label: "2 weeks", to: addDays(due, 14) },
    { label: "1 month", to: addMonth(due) },
  ];
}

/**
 * The change that extends the task's deadline to `to`. A task without a
 * date just gets one; a date no later than the current one isn't an
 * extension, so it's only a new date.
 */
export function extendTo(task: Task, to: string): Partial<Task> {
  if (!task.due || to <= task.due) return { due: to };
  return {
    due: to,
    extended: {
      times: (task.extended?.times ?? 0) + 1,
      from: task.extended?.from ?? task.due,
    },
  };
}

/** A date change from a date picker: a cleared date takes its time along. */
export function dueChange(due?: string): Partial<Task> {
  return due
    ? { due }
    : { due: undefined, time: undefined, extended: undefined };
}

/** "Extended twice, first due 22 Nov": how it was extended, for people. */
export function extendedText(task: Task): string | null {
  if (!task.extended) return null;
  const { times, from } = task.extended;
  const [y, m, d] = from.split("-").map(Number);
  const first = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
  const count = times === 1 ? "once" : times === 2 ? "twice" : `${times} times`;
  return `Extended ${count}, first due ${first}`;
}
