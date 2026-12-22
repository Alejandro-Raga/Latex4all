/**
 * Conferences: tasks marked as one (Task.conference), gathered from every
 * list, each with its next deadline and the others it clashes with — its
 * days overlapping another's, or a deadline the same week as another's.
 */
import { type Plan, type Task, type TaskRef, today } from "./plan-file";
import { workTasks } from "./reading";

export interface ConferenceDeadline {
  title: string;
  due: string;
  done: boolean;
  /** Its place under the conference. */
  index: number;
}

export interface ConferenceItem {
  task: Task;
  ref: TaskRef;
  listKey: string;
  listName: string;
  /** Its days: first and last (one day, when only a date is set). */
  from?: string;
  to?: string;
  deadlines: ConferenceDeadline[];
  /** Requirements met, of how many. */
  met: number;
  required: number;
}

export interface Clash {
  kind: "dates" | "deadlines";
  /** The other conference's title. */
  with: string;
  /** For deadlines: the two that fall close together. */
  detail?: string;
}

/** Deadlines this many days apart or less count as a clash. */
export const CLASH_DAYS = 7;

export function conferencesIn(
  plans: { key: string; name: string; plan: Plan }[],
): ConferenceItem[] {
  const out: ConferenceItem[] = [];
  for (const { key, name, plan } of plans) {
    for (const { task, ref } of workTasks(plan)) {
      if (!task.conference) continue;
      const deadlines = task.subtasks
        .map((s, index) => ({ s, index }))
        .filter(({ s }) => s.due)
        .map(({ s, index }) => ({
          title: s.title,
          due: s.due as string,
          done: s.done,
          index,
        }))
        .sort((a, b) => a.due.localeCompare(b.due));
      const reqs = task.subtasks.filter((s) => !s.due);
      const to = task.due ?? task.start;
      const from = task.start ?? task.due;
      out.push({
        task,
        ref,
        listKey: key,
        listName: name,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        deadlines,
        met: reqs.filter((s) => s.done).length,
        required: reqs.length,
      });
    }
  }
  return out;
}

/** The first deadline not yet met, today or later. */
export function nextDeadline(
  c: ConferenceItem,
  now = today(),
): ConferenceDeadline | undefined {
  return c.deadlines.find((d) => !d.done && d.due >= now);
}

/** Over: its last day gone, or (no dates) every deadline done or gone. */
export function isPast(c: ConferenceItem, now = today()): boolean {
  if (c.task.done) return true;
  if (c.to) return c.to < now;
  return c.deadlines.length > 0 && !nextDeadline(c, now);
}

const dayNumber = (iso: string) =>
  Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) /
  86_400_000;

/** What each conference clashes with, by its index in `items`. */
export function clashes(
  items: ConferenceItem[],
  now = today(),
): Map<number, Clash[]> {
  const out = new Map<number, Clash[]>();
  const push = (i: number, c: Clash) => out.set(i, [...(out.get(i) ?? []), c]);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (isPast(a, now) || isPast(b, now)) continue;
      if (
        a.from &&
        a.to &&
        b.from &&
        b.to &&
        a.from <= b.to &&
        b.from <= a.to
      ) {
        push(i, { kind: "dates", with: b.task.title });
        push(j, { kind: "dates", with: a.task.title });
      }
      // Two deadlines in the same few days: each named once, the closest.
      let best: [ConferenceDeadline, ConferenceDeadline, number] | null = null;
      for (const da of a.deadlines) {
        if (da.done || da.due < now) continue;
        for (const db of b.deadlines) {
          if (db.done || db.due < now) continue;
          const gap = Math.abs(dayNumber(da.due) - dayNumber(db.due));
          if (gap <= CLASH_DAYS && (!best || gap < best[2]))
            best = [da, db, gap];
        }
      }
      if (best) {
        const [da, db, gap] = best;
        const apart = (x: string, y: string) =>
          gap === 0
            ? `${x} on the same day as its ${y}`
            : `${x} ${gap} ${gap === 1 ? "day" : "days"} from its ${y}`;
        push(i, {
          kind: "deadlines",
          with: b.task.title,
          detail: apart(da.title, db.title),
        });
        push(j, {
          kind: "deadlines",
          with: a.task.title,
          detail: apart(db.title, da.title),
        });
      }
    }
  }
  return out;
}

/** "3 days", "tomorrow", "today": how far off a day is. */
export function untilText(iso: string, now = today()): string {
  const days = Math.round(dayNumber(iso) - dayNumber(now));
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 0) return days === -1 ? "yesterday" : `${-days} days ago`;
  if (days < 60) return `in ${days} days`;
  const months = Math.round(days / 30.4);
  return `in ${months} months`;
}
