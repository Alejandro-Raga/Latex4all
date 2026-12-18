/**
 * Reading lists keep up with what's done to a paper anywhere in the app:
 * opened, highlighted, quoted in a note, cited. Each moves the paper forward
 * on every reading list it's on (never back).
 */
import { useProjectStore } from "@/stores/project-store";
import { newPlanText, parsePlan, serializePlan } from "./plan-file";
import {
  INBOX,
  READING,
  listKey,
  useOwnLists,
  type PlanKey,
  inTurn,
  planTextNow,
  projectKey,
  usePlanStore,
  writePlan,
} from "./plan-store";
import {
  addMark,
  addReading,
  isPaper,
  markBookmark,
  markOpened,
  markPage,
  markStatus,
  readingItems,
  type ReadingStatus,
  type ReadingMark,
} from "./reading";
import type { Plan } from "./plan-file";

/** Every plan a paper could be listed in: the general list and projects. */
function allKeys(): PlanKey[] {
  return [
    INBOX,
    READING,
    ...useOwnLists.getState().lists.map((l) => listKey(l.file)),
    ...useProjectStore.getState().recentProjects.map((p) => projectKey(p.path)),
  ];
}

type Change = (plan: Plan, itemKey: string) => Plan;

function changeIn(key: PlanKey, itemKeys: string[], change: Change) {
  // In turn with the plan's other changes, from what they left.
  return inTurn([key], () => applyChange(key, itemKeys, change));
}

async function applyChange(key: PlanKey, itemKeys: string[], change: Change) {
  let text = planTextNow(key);
  if (text === undefined) {
    await usePlanStore.getState().load(key);
    text = planTextNow(key);
  }
  if (!text || !itemKeys.some((k) => text.includes(k))) return;
  let plan = parsePlan(text);
  for (const itemKey of itemKeys) plan = change(plan, itemKey);
  const next = serializePlan(plan);
  if (next !== text) await writePlan(key, next);
}

async function changeAll(
  itemKeys: string | string[],
  change: Change,
  only?: PlanKey,
) {
  const keys = (Array.isArray(itemKeys) ? itemKeys : [itemKeys]).filter(
    Boolean,
  );
  if (keys.length === 0) return;
  for (const key of only ? [only] : allKeys()) {
    await changeIn(key, keys, change).catch(() => {});
  }
}

/**
 * Something done with papers, for the reading lists they're on: opened
 * (started), or highlighted, quoted in a note, cited (a mark each).
 */
export function noteReading(
  itemKeys: string | string[],
  what: "opened" | ReadingMark,
  /** Only this plan (citations count for their own project). */
  only?: PlanKey,
): Promise<void> {
  return changeAll(
    itemKeys,
    what === "opened" ? markOpened : (plan, key) => addMark(plan, key, what),
    only,
  );
}

/** The last page read of a paper, on its reading lists. */
export function notePage(itemKey: string, page: number, pages?: number) {
  return changeAll(itemKey, (plan, key) => markPage(plan, key, page, pages));
}

/** A paper's bookmark, on its reading lists (none: taken away). */
export function noteBookmark(
  itemKey: string,
  page: number | undefined,
  pages?: number,
) {
  return changeAll(itemKey, (plan, key) =>
    markBookmark(plan, key, page, pages),
  );
}

/** What a paper in the reader is, for its reading lists. */
export interface ReaderPaper {
  title: string;
  /** In Zotero. */
  itemKey?: string;
  /** Not in Zotero: a PDF or book on this computer. */
  filePath?: string;
}

/** The key a paper is found by on reading lists: its Zotero item, or its file. */
export function readingKey(paper: ReaderPaper): string | undefined {
  if (paper.itemKey) return paper.itemKey;
  return paper.filePath ? `file://${encodeURI(paper.filePath)}` : undefined;
}

async function textOf(key: PlanKey): Promise<string | null | undefined> {
  let text = planTextNow(key);
  if (text === undefined) {
    await usePlanStore
      .getState()
      .load(key)
      .catch(() => {});
    text = planTextNow(key);
  }
  return text;
}

/** On some reading list already (any status). */
async function listed(key: string): Promise<boolean> {
  for (const plan of allKeys()) {
    const text = await textOf(plan).catch(() => undefined);
    if (!text?.includes(key)) continue;
    if (readingItems(parsePlan(text)).some((i) => isPaper(i, key))) return true;
  }
  return false;
}

/**
 * Bookmarked in the reader: the bookmark on its reading lists, and the
 * paper being read. One on no list yet goes on the general one, so it
 * shows under Now reading. True when it was added.
 */
export async function bookmarkPaper(
  paper: ReaderPaper,
  page: number | undefined,
  pages?: number,
): Promise<boolean> {
  const key = readingKey(paper);
  if (!key) return false;
  let added = false;
  if (page !== undefined && !(await listed(key))) {
    added = await inTurn([READING], async () => {
      const text = await textOf(READING);
      // Couldn't be read: not taken for empty (writing would replace it).
      if (text === undefined) return false;
      const plan = parsePlan(text || newPlanText("Reading"));
      const next = addReading(plan, {
        title: paper.title,
        ...(paper.itemKey ? { itemKey: paper.itemKey } : { url: key }),
      });
      if (next === plan) return false;
      await writePlan(READING, serializePlan(next));
      return true;
    });
  }
  await noteBookmark(key, page, pages);
  return added;
}

/** A paper's status, on every reading list it's on. */
export function noteStatus(itemKey: string, status: ReadingStatus) {
  const day = new Date();
  const z = new Date(day.getTime() - day.getTimezoneOffset() * 60_000);
  const today = z.toISOString().slice(0, 10);
  return changeAll(itemKey, (plan, key) =>
    markStatus(plan, key, status, today),
  );
}
