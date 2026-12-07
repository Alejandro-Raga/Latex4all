import { describe, expect, it } from "vitest";
import { inkBox } from "@/lib/zotero-api";
import { inkPathData } from "@/components/workspace/preview/mupdf-page";

describe("drawings (ink) on a page", () => {
  it("are boxed by their strokes' extremes, in PDF points", () => {
    expect(
      inkBox([
        [10, 700, 30, 690],
        [5, 710, 40, 650],
      ]),
    ).toEqual([5, 650, 40, 710]);
  });

  it("are drawn top-down through the midpoints of their points", () => {
    // Page 800 high: y 700 (from the bottom) is 100 from the top.
    expect(inkPathData([10, 700, 20, 690, 30, 700], 800)).toBe(
      "M10 100Q20 110 25 105L30 100",
    );
  });

  it("show a single touch as a dot", () => {
    expect(inkPathData([10, 700], 800)).toBe("M10 100L10.01 100");
  });
});
