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
  it("is a group of works, with pages, or several years of one author", () => {
    const apa = "as in (Cohen & Levinthal, 1990; Zahra & George, 2002) and";
    expect(citationAt(apa, apa.indexOf("Zahra"))).toBe(
      "(Cohen & Levinthal, 1990; Zahra & George, 2002)",
    );
    const paged = "see (Arora et al., 2018: 12) here";
    expect(citationAt(paged, 8)).toBe("(Arora et al., 2018: 12)");
    const years = "as Smith et al. (2001, 2005) found";
    expect(citationAt(years, 4)).toBe("Smith et al. (2001, 2005)");
  });
  it("is an organization as author, or, on its link, names in a longer aside", () => {
    const org = "security” (Executive Office of the President, 2017). The";
    expect(citationAt(org, org.indexOf("Office"))).toBe(
      "(Executive Office of the President, 2017)",
    );
    const aside =
      "quality (see Murray, Stern, Campbell, & MacCormack, 2012, as one example of this";
    expect(citationAt(aside, aside.indexOf("Stern"))).toBeNull();
    expect(citationAt(aside, aside.indexOf("Stern"), true)).toBe(
      "Murray, Stern, Campbell, & MacCormack, 2012",
    );
  });
  it("is none on plain words or a lone year", () => {
    expect(citationAt(line, at("shown"))).toBeNull();
    expect(citationAt("in the year (2020) alone", 15)).toBeNull();
  });
});
