import { describe, expect, it } from "vitest";
import { addMonth, extendTo, extensionChoices, dueChange } from "./extend";
import { parsePlan, serializePlan, toggleTask, updateTask } from "./plan-file";
import { parseQuickAdd } from "./quick-add";

const NOW = new Date(2026, 10, 27, 9, 0); // Friday 27 Nov 2026

describe("a task's time", () => {
  it("is read from its field and written back as it was", () => {
    const text =
      "## Meetings\n\n- [ ] Meeting Discern [time:: 12:00-13:30] 🔼 📅 2026-12-09\n";
    const plan = parsePlan(text);
    const item = plan.sections[1].items[1];
    expect(item.kind === "task" && item.task.title).toBe("Meeting Discern");
    expect(item.kind === "task" && item.task.time).toBe("12:00-13:30");
    expect(serializePlan(plan)).toBe(text);
  });

  it("is written before the marks, so Obsidian's Tasks still reads them", () => {
    const plan = parsePlan("## To do\n\n- [ ] Call 📅 2026-12-01\n");
    const next = updateTask(plan, { section: 1, item: 1 }, { time: "09:30" });
    expect(serializePlan(next)).toBe(
      "## To do\n\n- [ ] Call [time:: 09:30] 📅 2026-12-01\n",
    );
  });

  it("is padded, and a wrong one is left in the title", () => {
    const plan = parsePlan("- [ ] A [time:: 9:05]\n- [ ] B [time:: 25:00]\n");
    const [a, b] = plan.sections[0].items;
    expect(a.kind === "task" && a.task.time).toBe("09:05");
    expect(b.kind === "task" && b.task.time).toBeUndefined();
    expect(b.kind === "task" && b.task.title).toBe("B [time:: 25:00]");
  });

  it("stays with a repeating task; an extension doesn't", () => {
    const plan = parsePlan(
      "## To do\n\n- [ ] Seminar [time:: 10:00] [extended:: 1 from 2026-11-20] 🔁 every week 📅 2026-11-27\n",
    );
    const next = toggleTask(plan, { section: 1, item: 1 }, NOW);
    const [again, done] = next.sections[1].items.slice(1);
    expect(again.kind === "task" && again.task.time).toBe("10:00");
    expect(again.kind === "task" && again.task.extended).toBeUndefined();
    expect(again.kind === "task" && again.task.due).toBe("2026-12-04");
    expect(done.kind === "task" && done.task.done).toBe(true);
  });
});

describe("quick add with a time", () => {
  it("takes a clock time and a span", () => {
    expect(parseQuickAdd("Meeting with Joan friday 10:00-11:30", NOW)).toEqual({
      title: "Meeting with Joan",
      due: "2026-11-27",
      priority: 0,
      time: "10:00-11:30",
    });
    expect(parseQuickAdd("Call 3pm tomorrow", NOW)).toMatchObject({
      title: "Call",
      due: "2026-11-28",
      time: "15:00",
    });
    expect(parseQuickAdd("Reunión a las 12 el martes", NOW)).toMatchObject({
      title: "Reunión",
      time: "12:00",
      due: "2026-12-01",
    });
  });

  it("leaves a time with no day undated, for the list to give it its day", () => {
    const parsed = parseQuickAdd("Standup 9:30", NOW);
    expect(parsed.time).toBe("09:30");
    expect(parsed.due).toBeUndefined();
  });

  it("doesn't take numbers in words for a time", () => {
    for (const text of [
      "Look at 3 papers",
      "Leer los articulos de 2 autores",
      "Chapter 2 draft",
      "Read 10 pages 2026-12-01",
    ]) {
      expect(parseQuickAdd(text, NOW).time).toBeUndefined();
    }
  });
});

describe("extending a deadline", () => {
  const task = {
    done: false,
    title: "Finish the dataset",
    priority: 0 as const,
    due: "2026-11-22",
    subtasks: [],
    notes: [],
  };

  it("remembers the first date and counts", () => {
    const once = { ...task, ...extendTo(task, "2026-11-26") };
    expect(once.extended).toEqual({ times: 1, from: "2026-11-22" });
    const twice = { ...once, ...extendTo(once, "2026-12-03") };
    expect(twice.extended).toEqual({ times: 2, from: "2026-11-22" });
    expect(twice.due).toBe("2026-12-03");
  });

  it("is written and read back", () => {
    const plan = parsePlan("- [ ] Finish 📅 2026-11-22\n");
    const next = updateTask(
      plan,
      { section: 0, item: 0 },
      extendTo(task, "2026-11-29"),
    );
    const text = serializePlan(next);
    expect(text).toBe(
      "- [ ] Finish [extended:: 1 from 2026-11-22] 📅 2026-11-29\n",
    );
    const read = parsePlan(text).sections[0].items[0];
    expect(read.kind === "task" && read.task.extended).toEqual({
      times: 1,
      from: "2026-11-22",
    });
  });

  it("isn't an extension when the date doesn't move later", () => {
    expect(extendTo(task, "2026-11-20")).toEqual({ due: "2026-11-20" });
  });

  it("offers dates from the current deadline", () => {
    expect(extensionChoices("2026-11-22").map((c) => c.to)).toEqual([
      "2026-11-23",
      "2026-11-25",
      "2026-11-29",
      "2026-12-06",
      "2026-12-22",
    ]);
    expect(addMonth("2026-01-31")).toBe("2026-02-28");
  });

  it("drops the time and extension with the date", () => {
    expect(dueChange(undefined)).toEqual({
      due: undefined,
      time: undefined,
      extended: undefined,
    });
  });
});
