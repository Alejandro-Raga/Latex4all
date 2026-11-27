import { describe, expect, it } from "vitest";
import { findReference, inTextCites, type TextLine } from "./references";

describe("inTextCites", () => {
  it("reads author and year, in brackets or not", () => {
    expect(inTextCites("(Rossman, 1998)")).toEqual([
      { surname: "Rossman", year: "1998" },
    ]);
    expect(inTextCites("Rossman (1998)")).toEqual([
      { surname: "Rossman", year: "1998" },
    ]);
    expect(inTextCites("Cohen and Levinthal 1990")).toEqual([
      { surname: "Cohen", year: "1990" },
    ]);
    expect(inTextCites("(Smith et al., 2001a)")).toEqual([
      { surname: "Smith", year: "2001a" },
    ]);
  });

  it("reads several, and several years of one author", () => {
    expect(
      inTextCites("(e.g., Smith et al., 2001; Jones, 2003a, 2005)"),
    ).toEqual([
      { surname: "Smith", year: "2001" },
      { surname: "Jones", year: "2003a" },
      { surname: "Jones", year: "2005" },
    ]);
  });

  it("gives each year its own author, when commas part them", () => {
    expect(
      inTextCites(
        "(Coombs and Georghiou, 2002; Mowery, 2009, Arora et al., 2018)",
      ),
    ).toEqual([
      { surname: "Coombs", year: "2002" },
      { surname: "Mowery", year: "2009" },
      { surname: "Arora", year: "2018" },
    ]);
  });

  it("keeps name prefixes and accents", () => {
    expect(inTextCites("(van der Berg, 2010; Núñez, 2012)")).toEqual([
      { surname: "van der Berg", year: "2010" },
      { surname: "Núñez", year: "2012" },
    ]);
  });

  it("reads numbered citations and ranges", () => {
    expect(inTextCites("[12]")).toEqual([{ number: 12 }]);
    expect(inTextCites("[3, 5–7]")).toEqual([
      { number: 3 },
      { number: 5 },
      { number: 6 },
      { number: 7 },
    ]);
  });

  it("doesn't take a reference entry or a sentence for a citation", () => {
    expect(
      inTextCites(
        "Rossman, G. (1998). Hollywood and the bias of the market. American Journal of Sociology.",
      ),
    ).toBeNull();
    expect(inTextCites("as shown in the previous section")).toBeNull();
    expect(inTextCites("the results from 1998 were")).toBeNull();
  });
});

const lines = (text: string): TextLine[] =>
  text
    .trim()
    .split("\n")
    .map((l) => ({
      text: l.replace(/^ +/, ""),
      x: l.startsWith("  ") ? 82 : 72,
    }));

const PAPER = lines(`
Introduction
As Rossman (1998) argued, markets have a bias.
Rossman, G. (2001). Not this one either.
References
Arora, A., Belenzon, S., & Patacconi, A. (2018). The decline of science in
  corporate R&D. Strategic Management Journal, 39(1), 3–32.
Rossman, G. (1998a). An early working paper on markets. Mimeo.
Rossman, G. (1998b). Hollywood and the bias of the mar-
  ket. American Journal of Sociology, 104(2), 455–
  480. https://doi.org/10.1086/210043
Rossman, G. (2001). A later paper. Social Forces, 80, 1–20.
Smith, J., Jones, K. (2001) Something else entirely.
`);

describe("findReference", () => {
  it("finds the entry by author and year, its lines joined", () => {
    expect(findReference({ surname: "Arora", year: "2018" }, PAPER)).toBe(
      "Arora, A., Belenzon, S., & Patacconi, A. (2018). The decline of science in corporate R&D. Strategic Management Journal, 39(1), 3–32.",
    );
  });

  it("tells an author's papers apart by year and letter", () => {
    expect(findReference({ surname: "Rossman", year: "1998b" }, PAPER)).toBe(
      "Rossman, G. (1998b). Hollywood and the bias of the market. American Journal of Sociology, 104(2), 455– 480. https://doi.org/10.1086/210043",
    );
    expect(findReference({ surname: "Rossman", year: "1998a" }, PAPER)).toBe(
      "Rossman, G. (1998a). An early working paper on markets. Mimeo.",
    );
    expect(findReference({ surname: "Rossman", year: "2001" }, PAPER)).toBe(
      "Rossman, G. (2001). A later paper. Social Forces, 80, 1–20.",
    );
  });

  it("looks only in the reference list", () => {
    const text = findReference({ surname: "Rossman", year: "2001" }, PAPER);
    expect(text).not.toContain("Not this one");
  });

  it("is null when the entry isn't there", () => {
    expect(
      findReference({ surname: "Nobody", year: "1990" }, PAPER),
    ).toBeNull();
    expect(
      findReference({ surname: "Rossman", year: "2015" }, PAPER),
    ).toBeNull();
  });

  it("finds numbered entries, without indents to go by", () => {
    const numbered: TextLine[] = [
      "References",
      "[1] A. Arora, S. Belenzon, The decline of science,",
      "Strategic Management Journal 39 (2018) 3–32.",
      "[2] W. Cohen, D. Levinthal, Absorptive capacity,",
      "Administrative Science Quarterly 35 (1990).",
    ].map((text) => ({ text, x: 72 }));
    expect(findReference({ number: 2 }, numbered)).toBe(
      "[2] W. Cohen, D. Levinthal, Absorptive capacity, Administrative Science Quarterly 35 (1990).",
    );
  });

  it("matches a name without its accents", () => {
    const accented = lines(`
References
Nunez, P. (2012). Science in firms. Research Policy, 41, 1–10.
`);
    expect(findReference({ surname: "Núñez", year: "2012" }, accented)).toBe(
      "Nunez, P. (2012). Science in firms. Research Policy, 41, 1–10.",
    );
  });
});
