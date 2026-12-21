import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "./quick-add";

// A Monday.
const NOW = new Date(2026, 10, 16, 10, 0);
const q = (text: string) => parseQuickAdd(text, NOW);

describe("parseQuickAdd", () => {
  it("takes the date and priority out, keeping tags and links", () => {
    expect(q("Revise the intro tomorrow !high #paper2")).toEqual({
      title: "Revise the intro #paper2",
      due: "2026-11-17",
      priority: 3,
    });
    expect(q("Read [[Cohen1990]]")).toEqual({
      title: "Read [[Cohen1990]]",
      due: undefined,
      priority: 0,
    });
  });

  it("reads the usual ways of saying when", () => {
    expect(q("a today").due).toBe("2026-11-16");
    expect(q("a by friday").due).toBe("2026-11-20");
    expect(q("a next friday").due).toBe("2026-11-27");
    expect(q("a monday").due).toBe("2026-11-16");
    expect(q("a next week").due).toBe("2026-11-23");
    expect(q("a in 3 days").due).toBe("2026-11-19");
    expect(q("a in 2 weeks").due).toBe("2026-11-30");
    expect(q("a on nov 20").due).toBe("2026-11-20");
    expect(q("a 3 march").due).toBe("2027-03-03");
    expect(q("a due 2026-12-01").due).toBe("2026-12-01");
  });

  it("in Spanish too", () => {
    expect(q("Leer mañana")).toMatchObject({
      title: "Leer",
      due: "2026-11-17",
    });
    expect(q("Enviar el viernes").due).toBe("2026-11-20");
    expect(q("Revisar 20 de noviembre").due).toBe("2026-11-20");
  });

  it("leaves words that only look like dates", () => {
    expect(q("Satisfy the reviewers")).toMatchObject({
      title: "Satisfy the reviewers",
      due: undefined,
    });
    expect(q("Section 3 may need work")).toMatchObject({
      title: "Section 3 may need work",
      due: undefined,
    });
  });

  it("reads priority marks", () => {
    expect(q("a !!!").priority).toBe(3);
    expect(q("a !low").priority).toBe(1);
    expect(q("a !urgent").priority).toBe(4);
    expect(q("Wow! great").title).toBe("Wow! great");
  });
});

describe("repeats", () => {
  it("are read from the words, in English and Spanish", () => {
    const now = new Date("2026-11-17T10:00:00");
    expect(parseQuickAdd("Water the plants every week", now)).toEqual({
      title: "Water the plants",
      due: "2026-11-17",
      priority: 0,
      repeat: "every week",
    });
    expect(parseQuickAdd("Revisar correo cada día", now).repeat).toBe(
      "every day",
    );
  });
});

describe("repeat rules typed", () => {
  const now = new Date("2026-11-17T10:00:00");
  it("take intervals, days of the week and weekdays", () => {
    expect(parseQuickAdd("Seminar every 2 weeks", now).repeat).toBe(
      "every 2 weeks",
    );
    expect(parseQuickAdd("Gym every week on mon and thu", now)).toMatchObject({
      title: "Gym",
      repeat: "every week on Monday, Thursday",
    });
    expect(parseQuickAdd("Check email weekdays", now).repeat).toBe(
      "every week on Monday, Tuesday, Wednesday, Thursday, Friday",
    );
  });
});

describe("spans of days (a conference)", () => {
  const now = new Date(2026, 10, 18); // Wed 18 Nov 2026
  const span = (text: string) => {
    const t = parseQuickAdd(text, now);
    return [t.title, t.start, t.due];
  };

  it("reads days of one month", () => {
    expect(span("ICIS 13-16 dec")).toEqual([
      "ICIS",
      "2026-12-13",
      "2026-12-16",
    ]);
    expect(span("AOM del 13 al 16 de diciembre")).toEqual([
      "AOM",
      "2026-12-13",
      "2026-12-16",
    ]);
    expect(span("SMS dec 13–16 !high")).toEqual([
      "SMS",
      "2026-12-13",
      "2026-12-16",
    ]);
  });

  it("reads a date to a date, across months and years", () => {
    expect(span("Workshop from dec 30 to jan 2")).toEqual([
      "Workshop",
      "2026-12-30",
      "2027-01-02",
    ]);
    expect(span("Congreso del 30 de noviembre al 2 de diciembre")).toEqual([
      "Congreso",
      "2026-11-30",
      "2026-12-02",
    ]);
    expect(span("Retreat from monday to friday")).toEqual([
      "Retreat",
      "2026-11-23",
      "2026-11-27",
    ]);
  });

  it("leaves words that aren't days alone", () => {
    expect(span("Informe de 3 a 5 páginas")).toEqual([
      "Informe de 3 a 5 páginas",
      undefined,
      undefined,
    ]);
    expect(span("Read chapter 1-3 friday")[1]).toBeUndefined();
    expect(parseQuickAdd("Meeting 10:00-11:00 friday", now).time).toBe(
      "10:00-11:00",
    );
  });
});

describe("moving a task that lasts several days", () => {
  it("keeps its length", async () => {
    const { movedTo, startChange, dueChange } = await import("./extend");
    const task = { start: "2026-12-13", due: "2026-12-16" };
    expect(movedTo(task, "2026-12-20")).toEqual({
      due: "2026-12-20",
      start: "2026-12-17",
    });
    expect(movedTo({ due: "2026-12-16" }, "2026-12-20")).toEqual({
      due: "2026-12-20",
    });
    expect(startChange({ due: "2026-12-10" }, "2026-12-13")).toEqual({
      start: "2026-12-13",
      due: "2026-12-13",
    });
    expect(dueChange("2026-12-10", "2026-12-13")).toEqual({
      due: "2026-12-10",
      start: undefined,
    });
  });
});
