import { describe, expect, it } from "vitest";
import { parsePlan, serializePlan } from "./plan-file";
import { addReading, citationGuess, readingItems, readingWhy } from "./reading";

describe("citationGuess", () => {
  it("takes the title after the year (APA)", () => {
    expect(
      citationGuess(
        "[12] Cohen, W. M., & Levinthal, D. A. (1990). Absorptive capacity: A new perspective on learning and innovation. Administrative Science Quarterly, 35(1), 128–152.",
      ),
    ).toEqual({
      title:
        "Absorptive capacity: A new perspective on learning and innovation",
      doi: undefined,
    });
  });

  it("takes a quoted title, and a DOI", () => {
    expect(
      citationGuess(
        'Arora, A., Belenzon, S. and Patacconi, A. "The decline of science in corporate R&D," Strategic Management Journal 39 (2018). https://doi.org/10.1002/smj.2693',
      ),
    ).toEqual({
      title: "The decline of science in corporate R&D",
      doi: "10.1002/smj.2693",
    });
  });

  it("joins words split across lines", () => {
    expect(
      citationGuess(
        "Hicks, D. (1995). Published papers, tacit compe-\ntencies and corporate management. Industrial and Corporate Change.",
      ).title,
    ).toBe("Published papers, tacit competencies and corporate management");
  });

  it("falls back to the whole text", () => {
    expect(citationGuess("Some unusual reference").title).toBe(
      "Some unusual reference",
    );
  });
});

describe("a paper added with why", () => {
  it("keeps the note under it", () => {
    const plan = addReading(parsePlan("# Reading\n"), {
      title: "Absorptive capacity",
      url: "https://doi.org/10.2307/2393553",
      notes: [
        "Their measure of absorptive capacity, for chapter 2",
        "Cited in “Arora 2018”, p. 4",
      ],
    });
    const text = serializePlan(plan);
    expect(text).toContain(
      "- [ ] [Absorptive capacity](https://doi.org/10.2307/2393553) #reading/to-read\n    Their measure of absorptive capacity, for chapter 2\n    Cited in “Arora 2018”, p. 4\n",
    );
    const [item] = readingItems(parsePlan(text));
    expect(readingWhy(item)).toBe(
      "Their measure of absorptive capacity, for chapter 2\nCited in “Arora 2018”, p. 4",
    );
  });
});

describe("who and when, for a paper not in Zotero", () => {
  it("keeps the byline apart from the title", () => {
    const plan = addReading(parsePlan("# P\n"), {
      title: "Hollywood and the bias of the market",
      by: "Rossman, 1998",
    });
    const text = serializePlan(plan);
    expect(text).toContain("[by:: Rossman, 1998]");
    const [item] = readingItems(parsePlan(text));
    expect(item.title).toBe("Hollywood and the bias of the market");
    expect(item.by).toBe("Rossman, 1998");
  });

  it("doesn't add the same paper by hand twice", () => {
    const once = addReading(parsePlan("# P\n"), { title: "A paper" });
    expect(addReading(once, { title: "a  paper" })).toBe(once);
  });
});

describe("citationGuess, acronyms", () => {
  it("ends a title at an acronym's full stop", () => {
    expect(
      citationGuess(
        "Arora, A., Belenzon, S., and Patacconi, A. (2018). The decline of science in corporate R&D. Strategic Management Journal, 39(1):3–32.",
      ).title,
    ).toBe("The decline of science in corporate R&D");
  });
});
