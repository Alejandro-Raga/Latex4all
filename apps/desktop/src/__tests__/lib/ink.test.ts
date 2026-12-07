import { describe, expect, it } from "vitest";
import { inkBox } from "@/lib/zotero-api";
import { inkPathData } from "@/components/workspace/preview/mupdf-page";
import { erase, touches } from "@/components/workspace/preview/ink-tools";
import { inkPosition } from "@/lib/zotero-api";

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

describe("the eraser", () => {
  it("touches a stroke within its reach, the line's width included", () => {
    const line = [0, 0, 100, 0];
    expect(touches(line, 2, 50, 5, 4)).toBe(true); // 5 ≤ 4 + 1
    expect(touches(line, 2, 50, 6, 4)).toBe(false);
    expect(touches([10, 10], 2, 12, 10, 1)).toBe(true);
  });

  it("takes out whole strokes, keeping their pressures in step", () => {
    const drawing = {
      paths: [
        [0, 0, 10, 0],
        [0, 50, 10, 50],
      ],
      pressures: [
        [1, 1],
        [0.5, 0.8],
      ],
      width: 2,
    };
    expect(erase(drawing, 5, 0, 3)).toEqual({
      paths: [[0, 50, 10, 50]],
      pressures: [[0.5, 0.8]],
    });
    expect(erase(drawing, 5, 25, 3)).toBeNull();
  });
});

describe("a drawing's place, as Zotero keeps it", () => {
  it("is plain ink for a pen, with this app's pen beside for the others", () => {
    expect(
      JSON.parse(
        inkPosition({ pageIndex: 2, width: 1.4, paths: [[1, 2, 3, 4]] }),
      ),
    ).toEqual({ pageIndex: 2, width: 1.4, paths: [[1, 2, 3, 4]] });
    expect(
      JSON.parse(
        inkPosition({
          pageIndex: 0,
          width: 2,
          paths: [[1, 2, 3, 4]],
          tool: "fountain",
          pressures: [[0.5, 1.234]],
        }),
      ).latex4all,
    ).toEqual({ tool: "fountain", pressures: [[0.5, 1.23]] });
  });
});
