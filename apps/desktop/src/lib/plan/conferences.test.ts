import { describe, expect, it } from "vitest";
import { clashes, conferencesIn, isPast, nextDeadline } from "./conferences";
import { parsePlan } from "./plan-file";

const text = [
  "## Conferences",
  "- [ ] ICIS [kind:: conference] [place:: Lisbon] 🛫 2027-12-12 📅 2027-12-15",
  "    - [x] Abstract 📅 2027-03-01",
  "    - [ ] Full paper 📅 2027-05-01",
  "    - [ ] 16 pages",
  "    - [x] AIS template",
  "- [ ] EGOS [kind:: conference] 🛫 2027-12-14 📅 2027-12-17",
  "    - [ ] Short paper 📅 2027-05-04",
  "- [ ] AOM [kind:: conference] 🛫 2027-08-06 📅 2027-08-10",
  "    - [ ] Submission 📅 2027-01-10",
  "- [ ] Old one [kind:: conference] 📅 2026-06-01",
  "- [ ] Not a conference 📅 2027-12-13",
].join("\n");

const items = conferencesIn([
  { key: "list:Conferences.md", name: "Conferences", plan: parsePlan(text) },
]);
const now = "2027-02-01";

describe("conferences", () => {
  it("gathers the conference tasks only, with their parts", () => {
    expect(items.map((c) => c.task.title)).toEqual([
      "ICIS",
      "EGOS",
      "AOM",
      "Old one",
    ]);
    const icis = items[0];
    expect([icis.from, icis.to]).toEqual(["2027-12-12", "2027-12-15"]);
    expect(icis.deadlines.map((d) => d.title)).toEqual([
      "Abstract",
      "Full paper",
    ]);
    expect([icis.met, icis.required]).toEqual([1, 2]);
    expect(nextDeadline(icis, now)?.title).toBe("Full paper");
  });

  it("knows which are over", () => {
    expect(items.map((c) => isPast(c, now))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it("finds overlapping days and deadlines close together", () => {
    const found = clashes(items, now);
    expect(found.get(0)?.map((c) => [c.kind, c.with])).toEqual([
      ["dates", "EGOS"],
      ["deadlines", "EGOS"],
    ]);
    expect(found.get(1)?.[1].detail).toBe(
      "Short paper 3 days from its Full paper",
    );
    expect(found.get(2)).toBeUndefined();
    expect(found.get(3)).toBeUndefined();
  });
});
