import { describe, expect, it } from "vitest";
import {
  calendarEntries,
  entryDays,
  monthDays,
  shiftMonth,
  toIcs,
  weekDays,
} from "./calendar";
import { addMilestone, milestones } from "./milestones";
import { parsePlan, serializePlan, setProjectDue } from "./plan-file";
import { workTasks } from "./reading";

const PLAN = `# Paper

## To do

- [ ] Draft the intro 📅 2026-11-20 #writing
- [ ] No date
- [x] Done one 📅 2026-11-18 ✅ 2026-11-18

## Milestones

- [ ] First draft 📅 2026-12-01
`;

describe("milestones", () => {
  it("are their own section, apart from the tasks", () => {
    const plan = parsePlan(PLAN);
    expect(milestones(plan).map((m) => [m.task.title, m.task.due])).toEqual([
      ["First draft", "2026-12-01"],
    ]);
    expect(workTasks(plan).map((t) => t.task.title)).toEqual([
      "Draft the intro #writing",
      "No date",
      "Done one",
    ]);
  });

  it("are added under Milestones, made if missing", () => {
    const plan = addMilestone(
      parsePlan("# P\n\n## To do\n"),
      "Submission",
      "2027-01-15",
    );
    expect(serializePlan(plan)).toBe(
      "# P\n\n## To do\n\n## Milestones\n\n- [ ] Submission 📅 2027-01-15\n",
    );
  });
});

describe("calendar", () => {
  const plan = setProjectDue(parsePlan(PLAN), "2027-01-15");
  const entries = calendarEntries([
    { key: "project:/p", name: "Paper", plan, project: true },
  ]);

  it("gathers dated tasks, milestones and the deadline", () => {
    expect(entries.map((e) => [e.kind, e.date, e.title, e.done])).toEqual([
      ["task", "2026-11-20", "Draft the intro #writing", false],
      ["task", "2026-11-18", "Done one", true],
      ["milestone", "2026-12-01", "First draft", false],
      ["deadline", "2027-01-15", "Paper is due", false],
    ]);
  });

  it("lays out weeks from Monday, and six weeks a month", () => {
    expect(weekDays("2026-11-18")).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
    const days = monthDays(2026, 10);
    expect(days).toHaveLength(42);
    expect(days[0]).toBe("2026-10-26");
    expect(days).toContain("2026-11-30");
    expect(shiftMonth("2026-11-18", 2)).toBe("2027-01-01");
  });

  it("writes an .ics calendar of what's not done, readable", () => {
    const ics = toIcs(entries, new Date("2026-11-17T10:00:00Z"));
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain(
      "DTSTART;VALUE=DATE:20261120\r\nDTEND;VALUE=DATE:20261121",
    );
    expect(ics).toContain("SUMMARY:Draft the intro (Paper)");
    expect(ics).toContain("SUMMARY:◆ First draft (Paper)");
    expect(ics).toContain("SUMMARY:Paper is due");
    expect(ics).not.toContain("Done one");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
  });
});

describe("timed tasks on the calendar", () => {
  it("export as events at their time, an hour long without an end", async () => {
    const { toIcs } = await import("./calendar");
    const base = {
      kind: "task" as const,
      date: "2026-12-09",
      title: "Meeting Discern",
      done: false,
      listKey: "inbox",
      listName: "Inbox",
    };
    const ics = toIcs(
      [
        { ...base, time: "12:00-13:30" },
        { ...base, title: "Call", time: "23:30" },
        { ...base, title: "All day" },
      ],
      new Date(Date.UTC(2026, 10, 27)),
    );
    expect(ics).toContain("DTSTART:20261209T120000\r\nDTEND:20261209T133000");
    expect(ics).toContain("DTSTART:20261209T233000\r\nDTEND:20261209T235900");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261209");
  });

  it("lays out overlapping meetings side by side", async () => {
    const { layOutDay } = await import("./calendar");
    const out = layOutDay([
      { id: "a", time: "10:00-11:00" },
      { id: "b", time: "10:30" },
      { id: "c", time: "12:00-12:15" },
      { id: "d" },
    ]);
    const by = Object.fromEntries(out.map((o) => [o.entry.id, o]));
    expect(by.a).toMatchObject({ top: 600, length: 60, column: 0, columns: 2 });
    expect(by.b).toMatchObject({ top: 630, length: 60, column: 1, columns: 2 });
    expect(by.c).toMatchObject({ top: 720, length: 30, column: 0, columns: 1 });
    expect(by.d).toBeUndefined();
  });
});

describe("dropping a task on an hour", () => {
  it("starts it then, keeping how long it lasts", async () => {
    const { timeAt } = await import("./calendar");
    expect(timeAt(9)).toBe("09:00");
    expect(timeAt(9, "14:30")).toBe("09:00");
    expect(timeAt(9, "14:30-16:00")).toBe("09:00-10:30");
    expect(timeAt(23, "10:00-12:00")).toBe("23:00-23:59");
  });
});

describe("tasks lasting several days", () => {
  const plan = parsePlan(
    "# P\n\n## To do\n\n- [ ] ICIS 🛫 2026-12-13 📅 2026-12-16\n",
  );
  const [entry] = calendarEntries([
    { key: "p", name: "Paper", plan, project: true },
  ]).filter((e) => e.kind === "task");

  it("are on each of their days", () => {
    expect(entry.start).toBe("2026-12-13");
    expect(entryDays(entry)).toEqual([
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
    ]);
  });

  it("are one event in other calendars, through their last day", () => {
    const ics = toIcs([entry], new Date("2026-12-01T00:00:00Z"));
    expect(ics).toContain("DTSTART;VALUE=DATE:20261213");
    expect(ics).toContain("DTEND;VALUE=DATE:20261217");
  });
});
