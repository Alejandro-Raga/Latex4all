import { describe, expect, it } from "vitest";
import {
  applyChanges,
  describe as describeChange,
  proposalIn,
  snapshot,
  withoutProposal,
} from "./assistant";
import { newPlanText, parsePlan, serializePlan, taskAt } from "./plan-file";

const inbox = parsePlan(
  [
    "# Inbox",
    "",
    "## To do",
    "",
    "- [ ] Draft intro 📅 2026-12-26",
    "    - [ ] Outline",
    "- [ ] Email Ana ⏫",
    "- [x] Old thing ✅ 2026-12-01",
    "",
  ].join("\n"),
);
const work = parsePlan(
  ["# Work", "", "## Doing", "", "- [ ] Review R2", ""].join("\n"),
);

const lists = [
  { key: "inbox", name: "Inbox", kind: "inbox" as const, plan: inbox },
  { key: "list:Work.md", name: "Work", kind: "list" as const, plan: work },
];
const snap = snapshot(lists, "2026-12-22");

const input = () => ({
  plans: new Map(lists.map((l) => [l.key, l.plan])),
  listKey: (name: string) => {
    const l = lists.find(
      (x) => x.key === name || x.name.toLowerCase() === name.toLowerCase(),
    );
    return l ? l.key : `list:${name}.md`;
  },
  blank: (key: string) => parsePlan(newPlanText(key)),
});

describe("snapshot", () => {
  it("writes today, the lists and each open task with an id", () => {
    expect(snap.text).toContain("Today is Tuesday 2026-12-22.");
    expect(snap.text).toContain("- Work — id `list:Work.md` (list)");
    expect(snap.text).toContain("[t1] Draft intro · due 2026-12-26");
    expect(snap.text).toContain("  - [t2] Outline");
    expect(snap.text).toContain("[t3] Email Ana · priority high");
    expect(snap.text).not.toContain("Old thing");
    expect(snap.ids.t4).toMatchObject({
      listKey: "list:Work.md",
      title: "Review R2",
    });
  });
});

describe("proposals", () => {
  const reply = [
    "Here's a plan for the week.",
    "",
    "```planner-changes",
    JSON.stringify({
      summary: "Spread the intro over the week",
      changes: [
        { op: "update", task: "t1", due: "2026-12-24", priority: "high" },
        {
          op: "add",
          list: "Work",
          title: "Write discussion",
          due: "2026-12-23",
          subtasks: [{ title: "Results" }],
        },
        { op: "complete", task: "t3" },
        { op: "bogus" },
        { op: "add", title: "" },
      ],
    }),
    "```",
  ].join("\n");

  it("reads the block and keeps only changes that make sense", () => {
    const p = proposalIn(reply);
    expect(p?.summary).toBe("Spread the intro over the week");
    expect(p?.changes.map((c) => c.op)).toEqual(["update", "add", "complete"]);
    expect(withoutProposal(reply)).toBe("Here's a plan for the week.");
  });

  it("says each change in words", () => {
    const p = proposalIn(reply);
    const name = (k: string) => (input().listKey(k) === "inbox" ? "Inbox" : k);
    const words = p?.changes.map((c) => describeChange(c, snap.ids, name));
    expect(words?.[0]).toMatch(/^Change “Draft intro”: due .*, high priority$/);
    expect(words?.[1]).toMatch(
      /^Add “Write discussion” to Work, due .*, with 1 subtask$/,
    );
    expect(words?.[2]).toBe("Check off “Email Ana”");
  });

  it("ignores a reply without a block, or with broken JSON", () => {
    expect(proposalIn("Just advice.")).toBeNull();
    expect(proposalIn("```planner-changes\n{nope\n```")).toBeNull();
  });
});

describe("applying", () => {
  it("applies in an order that keeps ids on their tasks", () => {
    const { plans, outcomes } = applyChanges(
      [
        { op: "add", list: "inbox", title: "New one", due: "2026-12-30" },
        { op: "delete", task: "t1" },
        {
          op: "update",
          task: "t3",
          title: "Email Ana about R2",
          due: "2026-12-23",
        },
        { op: "move", task: "t4", list: "Inbox" },
      ],
      snap.ids,
      input(),
    );
    expect(outcomes.every((o) => o.ok)).toBe(true);
    const text = serializePlan(plans.get("inbox") as never);
    expect(text).not.toContain("Draft intro");
    expect(text).toContain("- [ ] Email Ana about R2 ⏫ 📅 2026-12-23");
    expect(text).toContain("- [ ] New one 📅 2026-12-30");
    expect(text).toContain("- [ ] Review R2");
    expect(serializePlan(plans.get("list:Work.md") as never)).not.toContain(
      "Review R2",
    );
  });

  it("refuses a task that changed since the snapshot", () => {
    const changed = new Map(input().plans);
    changed.set(
      "inbox",
      parsePlan(serializePlan(inbox).replace("Email Ana", "Call Ana")),
    );
    const { outcomes } = applyChanges(
      [
        { op: "complete", task: "t3" },
        { op: "complete", task: "t99" },
      ],
      snap.ids,
      { ...input(), plans: changed },
    );
    expect(outcomes).toEqual([
      { ok: false, why: "That task changed or went since." },
      { ok: false, why: "That task isn't in the planner." },
    ]);
  });

  it("makes a new list and adds to it, in a section made for it", () => {
    const { plans, newLists, outcomes } = applyChanges(
      [
        { op: "new_list", name: "Teaching" },
        {
          op: "add",
          list: "Teaching",
          section: "Week 1",
          title: "Slides",
          conference: null,
        },
      ],
      snap.ids,
      input(),
    );
    expect(outcomes.every((o) => o.ok)).toBe(true);
    expect(newLists).toEqual(["Teaching"]);
    const plan = plans.get("list:Teaching.md");
    expect(serializePlan(plan as never)).toContain("## Week 1");
    expect(serializePlan(plan as never)).toContain("- [ ] Slides");
  });

  it("adds a subtask and makes a task a conference", () => {
    const { plans } = applyChanges(
      [
        { op: "add_subtask", task: "t1", title: "Abstract", due: "2026-12-24" },
        { op: "update", task: "t1", conference: { url: "https://x.org" } },
      ],
      snap.ids,
      input(),
    );
    const task = taskAt(plans.get("inbox") as never, snap.ids.t1.ref);
    expect(task?.conference).toEqual({ url: "https://x.org" });
    expect(task?.subtasks.map((s) => s.title)).toEqual(["Outline", "Abstract"]);
  });
});
