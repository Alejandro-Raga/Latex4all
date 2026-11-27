/**
 * Planner lists put together by tasks, not by lines: two devices' copies of
 * a list, or one list where the same task ended up twice (both devices
 * changed its line at once, and the merge kept both versions).
 */
import {
  addSection,
  addTask,
  parsePlan,
  serializePlan,
  type Item,
  type Plan,
  type Task,
} from "./plan-file";

/** A paper on a reading list is its link; any other task, its words. */
function words(task: Task): string {
  const link = /^\[[^\]]*\]\(([^)\s]+)\)/.exec(task.title.trim())?.[1];
  if (link) return link;
  return task.title
    .replace(/\[[\p{L}\p{N}_-]+::[^\]]*\]/gu, " ")
    .replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * What makes two tasks the same task: its words (or paper), and whether
 * and when it was done (a repeating task's done copies stay apart).
 */
export const taskIdentity = (task: Task) =>
  `${task.done ? `x${task.doneOn ?? ""}` : " "}|${words(task)}`;

/** The second copy's subtasks and notes the first lacks, onto the first. */
function absorb(kept: Task, extra: Task): Task {
  const subtasks = dedupeTasks([...kept.subtasks, ...extra.subtasks]);
  const notes = [
    ...kept.notes,
    ...extra.notes.filter((n) => !kept.notes.includes(n)),
  ];
  return { ...kept, subtasks, notes };
}

/** Tasks with the same identity made one (the first, given the others' extras). */
function dedupeTasks(tasks: Task[]): Task[] {
  const out: Task[] = [];
  const at = new Map<string, number>();
  for (const task of tasks) {
    const own = { ...task, subtasks: dedupeTasks(task.subtasks) };
    const id = taskIdentity(own);
    const i = at.get(id);
    if (i === undefined) {
      at.set(id, out.length);
      out.push(own);
    } else out[i] = absorb(out[i], own);
  }
  return out;
}

/** A plan with each section's repeated tasks made one. */
export function dedupePlan(plan: Plan): Plan {
  return {
    sections: plan.sections.map((section) => {
      const items: Item[] = [];
      const at = new Map<string, number>();
      for (const item of section.items) {
        if (item.kind !== "task") {
          items.push(item);
          continue;
        }
        const task = {
          ...item.task,
          subtasks: dedupeTasks(item.task.subtasks),
        };
        const id = taskIdentity(task);
        const i = at.get(id);
        if (i === undefined) {
          at.set(id, items.length);
          items.push({ kind: "task", task });
          continue;
        }
        const kept = items[i];
        if (kept.kind === "task")
          items[i] = { kind: "task", task: absorb(kept.task, task) };
        // The copy's blank line after it goes with it.
        const prev = items[items.length - 1];
        if (
          prev?.kind === "line" &&
          prev.line.trim() === "" &&
          items.length > 1
        ) {
          const before = items[items.length - 2];
          if (before?.kind === "line" && before.line.trim() === "") items.pop();
        }
      }
      return { ...section, items };
    }),
  };
}

/** A list's text with its repeated tasks made one; the same text if none. */
export function dedupeListText(text: string): string {
  const plan = parsePlan(text);
  const next = dedupePlan(plan);
  const out = serializePlan(next);
  // Nothing removed: the text as it was, to the letter.
  return out === serializePlan(plan) ? text : out;
}

/** Every task's words in a plan, subtasks included. */
function allWords(plan: Plan): Set<string> {
  const out = new Set<string>();
  const walk = (t: Task) => {
    out.add(words(t));
    t.subtasks.forEach(walk);
  };
  for (const s of plan.sections)
    for (const item of s.items) if (item.kind === "task") walk(item.task);
  return out;
}

/**
 * Two copies of a list that grew apart before the devices met: theirs,
 * plus this device's tasks it has nowhere (in any section, as a subtask,
 * done or not), each in its own section. A task in both stays once.
 */
export function combineLists(theirs: string, mine: string): string {
  let plan = parsePlan(theirs);
  const have = allWords(plan);
  for (const section of parsePlan(mine).sections) {
    for (const item of section.items) {
      if (item.kind !== "task" || have.has(words(item.task))) continue;
      let index = plan.sections.findIndex((s) => s.title === section.title);
      if (index < 0) {
        // A section only this device had: added (a heading needs a title).
        if (section.title === null) index = 0;
        else {
          plan = addSection(plan, section.title);
          index = plan.sections.length - 1;
        }
      }
      plan = addTask(plan, item.task, index);
      have.add(words(item.task));
    }
  }
  return dedupeListText(serializePlan(plan));
}
