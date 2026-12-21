import { afterAll, describe, expect, it } from "vitest";
import { addDays, daysUntil, listDay, onDay, spanLabel } from "./dates";

const tz = process.env.TZ;
afterAll(() => {
  process.env.TZ = tz;
});

describe("Planner dates where the clocks change", () => {
  for (const zone of [
    "Europe/Madrid",
    "America/New_York",
    "Australia/Sydney",
  ]) {
    it(`adds days by the calendar in ${zone}`, () => {
      process.env.TZ = zone;
      // Across the autumn and spring changes of both hemispheres.
      expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
      expect(addDays("2026-10-31", 2)).toBe("2026-11-02");
      expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
      expect(addDays("2026-04-04", 2)).toBe("2026-04-06");
      expect(addDays("2026-10-03", 3)).toBe("2026-10-06");
      expect(addDays("2026-11-02", -10)).toBe("2026-10-23");
      expect(daysUntil("2026-10-26", new Date(2026, 9, 24, 23, 30))).toBe(2);
    });
  }
});

describe("tasks lasting several days", () => {
  const now = new Date(2026, 11, 14, 10); // Mon 14 Dec 2026
  const conference = { start: "2026-12-13", due: "2026-12-16" };

  it("show under today while they run, their first day before", () => {
    expect(listDay(conference, now)).toBe("2026-12-14");
    expect(listDay({ start: "2026-12-20", due: "2026-12-22" }, now)).toBe(
      "2026-12-20",
    );
    expect(listDay({ start: "2026-12-01", due: "2026-12-03" }, now)).toBe(
      "2026-12-03",
    );
    expect(listDay({ due: "2026-12-18" }, now)).toBe("2026-12-18");
  });

  it("are on each of their days", () => {
    expect(onDay(conference, 0, now)).toBe(true);
    expect(onDay(conference, 2, now)).toBe(true);
    expect(onDay(conference, 3, now)).toBe(false);
    expect(onDay({ due: "2026-12-15" }, 1, now)).toBe(true);
  });

  it("read as a span, today's tone while they run", () => {
    const { label, tone } = spanLabel("2026-12-13", "2026-12-16", now);
    expect(label).toMatch(/13/);
    expect(label).toMatch(/16/);
    expect(tone).toBe("today");
    expect(spanLabel("2026-12-20", "2026-12-22", now).tone).toBe("soon");
    expect(spanLabel("2026-12-01", "2026-12-03", now).tone).toBe("overdue");
  });
});
