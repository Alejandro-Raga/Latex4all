import { describe, expect, it } from "vitest";
import { citationAt } from "@/lib/plan/references";

describe("the citation under a tap", () => {
  const line =
    "as shown before [4], [3, 5–7] and by Rossman (1998); see (Kuhn, 1962).";
  const at = (word: string, plus = 1) => line.indexOf(word) + plus;
  it("is the numbered one around the letter", () => {
    expect(citationAt(line, at("[4]"))).toBe("[4]");
    expect(citationAt(line, at("5–7"))).toBe("[3, 5–7]");
  });
  it("is an author and year, in the sentence or in brackets", () => {
    expect(citationAt(line, at("Rossman"))).toBe("Rossman (1998)");
    expect(citationAt(line, at("Kuhn"))).toBe("(Kuhn, 1962)");
  });
  it("is none on plain words or a lone year", () => {
    expect(citationAt(line, at("shown"))).toBeNull();
    expect(citationAt("in the year (2020) alone", 15)).toBeNull();
  });
});
