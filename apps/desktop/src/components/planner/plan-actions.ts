/**
 * Changing plans from the Planner: edits against a plan's latest text,
 * moving tasks between plans, and what's being dragged.
 */
import { IS_IPAD } from "@/lib/platform";
import { open } from "@tauri-apps/plugin-dialog";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import { toast } from "sonner";
import { exists, join } from "@/lib/tauri/fs";
import { useDocumentStore } from "@/stores/document-store";
import { useProjectStore } from "@/stores/project-store";
import { dayFromToday } from "@/lib/plan/dates";
import { movedTo } from "@/lib/plan/extend";
import {
  addSection,
  addTask,
  moveTask,
  nestTask,
  promoteSubtask,
  deleteTask,
  detached,
  newPlanText,
  PLAN_FILE,
  setProjectDue,
  setProjectPriority,
  type Plan,
  parsePlan,
  serializePlan,
  type TaskRef,
  taskAt,
  updateTask,
  toggleTask,
} from "@/lib/plan/plan-file";
import {
  type PlanKey,
  type PlanList,
  inTurn,
  planTextNow,
  usePlanStore,
  writePlan,
} from "@/lib/plan/plan-store";
import {
  isReadingSection,
  isSpecialSection,
  READING_SECTION,
} from "@/lib/plan/reading";
import type { DragTask, Zone } from "./planner-dnd";

export async function textNow(key: PlanKey): Promise<string | null> {
  let text = planTextNow(key);
  if (text === undefined) {
    await usePlanStore.getState().load(key);
    text = planTextNow(key);
  }
  // Couldn't be read: not taken for empty, or the change would replace it.
  if (text === undefined) {
    throw new Error("the plan couldn't be read. Try again in a moment");
  }
  return text;
}

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** Applies a change to a plan as it is now, starting one if there's none. */
export function editPlan(
  list: Pick<PlanList, "key" | "name">,
  change: (plan: Plan) => Plan,
): Promise<void> {
  // After any change to this plan still under way: from what it left.
  return inTurn([list.key], async () => {
    await applyEdit(list, change);
  });
}

/** Applies a change; returns the plan's text from before it, when it changed. */
async function applyEdit(
  list: Pick<PlanList, "key" | "name">,
  change: (plan: Plan) => Plan,
): Promise<string | null | undefined> {
  try {
    const text = await textNow(list.key);
    const plan = parsePlan(text ?? newPlanText(list.name));
    const next = serializePlan(change(plan));
    if (next === text) return undefined;
    await writePlan(list.key, next);
    return text;
  } catch (err) {
    toast.error(`Couldn't save: ${errorText(err)}`);
    return undefined;
  }
}

/**
 * Takes something out of a plan (a task, a section, a milestone), with Undo
 * for a few seconds: it goes back as the plan was before.
 */
export async function removeFromPlan(
  list: Pick<PlanList, "key" | "name">,
  change: (plan: Plan) => Plan,
  what = "Deleted",
): Promise<void> {
  const before = await inTurn([list.key], () => applyEdit(list, change));
  if (before === undefined || before === null) return;
  toast(what, {
    action: {
      label: "Undo",
      onClick: () =>
        void inTurn([list.key], () => writePlan(list.key, before)).catch(
          (err) => toast.error(`Couldn't undo: ${errorText(err)}`),
        ),
    },
  });
}

export type { DragTask } from "./planner-dnd";

/** Moves a task to another plan: into its first section (or its reading list). */
export function moveToPlan(
  drag: DragTask,
  target: Pick<PlanList, "key" | "name">,
): Promise<void> {
  if (drag.list.key === target.key) return Promise.resolve();
  // Both plans held until it's moved: no other change in between.
  return inTurn([drag.list.key, target.key], () => applyMove(drag, target));
}

async function applyMove(
  drag: DragTask,
  target: Pick<PlanList, "key" | "name">,
): Promise<void> {
  try {
    const sourceText = await textNow(drag.list.key);
    if (!sourceText) return;
    const source = parsePlan(sourceText);
    const parent = taskAt(source, drag.ref);
    const task = drag.sub === undefined ? parent : parent?.subtasks[drag.sub];
    if (!task) return;
    await applyEdit(target, (plan) => {
      const reading = plan.sections.findIndex((s) => isReadingSection(s.title));
      if (drag.reading) {
        if (reading >= 0) return addTask(plan, detached(task), reading);
        const withList = addSection(plan, READING_SECTION);
        return addTask(withList, detached(task), withList.sections.length - 1);
      }
      const first = plan.sections.findIndex(
        (s) => s.title !== null && !isSpecialSection(s.title),
      );
      return addTask(plan, detached(task), first >= 0 ? first : undefined);
    });
    const left =
      drag.sub === undefined || !parent
        ? deleteTask(source, drag.ref)
        : updateTask(source, drag.ref, {
            subtasks: parent.subtasks.filter((_, i) => i !== drag.sub),
          });
    await writePlan(drag.list.key, serializePlan(left));
    toast.success(`Moved to ${target.name}`);
  } catch (err) {
    toast.error(`Couldn't move it: ${errorText(err)}`);
  }
}

/** Dropped on Today or Tomorrow: due then. */
export const dueOn = (drag: DragTask, days: number) =>
  editPlan(drag.list, (p) => {
    const { plan, ref } = lifted(p, drag);
    return updateTask(
      plan,
      ref,
      movedTo(taskAt(plan, ref), dayFromToday(days)),
    );
  });

/** Dropped on Completed: done. */
export const completeDrag = (drag: DragTask) =>
  editPlan(drag.list, (p) => {
    if (drag.sub !== undefined) {
      const parent = taskAt(p, drag.ref);
      if (!parent) return p;
      return updateTask(p, drag.ref, {
        subtasks: parent.subtasks.map((s, i) =>
          i === drag.sub ? { ...s, done: true } : s,
        ),
      });
    }
    return taskAt(p, drag.ref)?.done ? p : toggleTask(p, drag.ref);
  });

/**
 * A subtask dragged out becomes a task first, right after its parent;
 * gives the plan and where that task now is.
 */
function lifted(plan: Plan, drag: DragTask): { plan: Plan; ref: TaskRef } {
  if (drag.sub === undefined) return { plan, ref: drag.ref };
  return {
    plan: promoteSubtask(plan, drag.ref, drag.sub),
    ref: { section: drag.ref.section, item: drag.ref.item + 1 },
  };
}

/** Where a target task is once a subtask was lifted out before it. */
function shifted(target: TaskRef, drag: DragTask): TaskRef {
  if (
    drag.sub !== undefined &&
    target.section === drag.ref.section &&
    target.item > drag.ref.item
  ) {
    return { ...target, item: target.item + 1 };
  }
  return target;
}

/** Dropped on a task: before or after it, or inside as its subtask. */
export function dropOnTask(
  list: Pick<PlanList, "key" | "name">,
  target: TaskRef,
  drag: DragTask,
  zone: Zone,
): void {
  if (drag.list.key !== list.key) {
    void moveToPlan(drag, list);
    return;
  }
  void editPlan(list, (p) => {
    // A subtask dropped on its own parent: nothing to do.
    if (
      drag.sub !== undefined &&
      zone === "inside" &&
      target.section === drag.ref.section &&
      target.item === drag.ref.item
    ) {
      return p;
    }
    const { plan, ref } = lifted(p, drag);
    const at = shifted(target, drag);
    if (zone === "inside") return nestTask(plan, ref, at);
    return moveTask(
      plan,
      ref,
      at.section,
      zone === "after" ? at.item + 1 : at.item,
    );
  });
}

/** Dropped on a heading or column: to the end of that section. */
export function dropOnSection(
  list: Pick<PlanList, "key" | "name">,
  section: number,
  drag: DragTask,
): void {
  if (drag.list.key !== list.key) {
    void moveToPlan(drag, list);
    return;
  }
  void editPlan(list, (p) => {
    const { plan, ref } = lifted(p, drag);
    return moveTask(plan, ref, section);
  });
}

/** A folder name from a task's title: its words, without tags or marks. */
const folderName = (title: string) =>
  title
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, n, a) => a ?? n)
    .replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "New project";

/**
 * A task grown into a project: a folder of its own (in the usual place for
 * projects), its subtasks the project's tasks, its description, date and
 * priority the project's notes, deadline and priority. It leaves its list.
 */
export async function makeProject(list: PlanList, ref: TaskRef) {
  try {
    const text = await textNow(list.key);
    if (!text) return;
    const task = taskAt(parsePlan(text), ref);
    if (!task) return;
    const store = useProjectStore.getState();
    let parent = store.lastProjectFolder;
    // The iPad keeps its projects in the app's own folder (no picking one).
    if (IS_IPAD) {
      const { homeDir } = await import("@tauri-apps/api/path");
      parent = await join(await homeDir(), "Documents", "Latex4All");
    }
    if (!parent) {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "Where should the project go?",
      });
      if (typeof picked !== "string") return;
      parent = picked;
      store.setLastProjectFolder(picked);
    }
    const base = folderName(task.title);
    let name = base;
    let path = await join(parent, name);
    for (let n = 2; await exists(path); n++) {
      name = `${base} ${n}`;
      path = await join(parent, name);
    }
    await mkdir(path, { recursive: true });
    let plan = parsePlan(newPlanText(name));
    if (task.notes.length) {
      plan.sections[0].items.push(
        { kind: "line", line: "" },
        ...task.notes.map((n) => ({ kind: "line" as const, line: n.trim() })),
      );
    }
    for (const sub of task.subtasks) plan = addTask(plan, detached(sub));
    plan = setProjectDue(plan, task.due);
    plan = setProjectPriority(plan, task.priority);
    await writeTextFile(await join(path, PLAN_FILE), serializePlan(plan));
    store.addRecentProject(path);
    await editPlan(list, (p) => deleteTask(p, ref));
    toast.success(`“${name}” is now a project`, {
      action: {
        label: "Open",
        onClick: () => void useDocumentStore.getState().openProject(path),
      },
    });
  } catch (err) {
    toast.error(`Couldn't make it a project: ${errorText(err)}`);
  }
}
