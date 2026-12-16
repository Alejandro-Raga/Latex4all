import { afterAll, describe, expect, it } from "vitest";
import { addDays, daysUntil } from "./dates";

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
