import { describe, expect, it } from "vitest";
import {
  lassoed,
  moved,
  type Page,
  pageText,
  parsePage,
  recognizeShape,
} from "@/lib/notebook/model";

/** A hand's wobble: deterministic, a unit or so either way. */
const wobble = (i: number) => Math.sin(i * 1.7) * 0.8 + Math.cos(i * 0.9) * 0.5;

function line(ax: number, ay: number, bx: number, by: number, n = 40) {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    out.push(
      ax + ((bx - ax) * i) / n + wobble(i),
      ay + ((by - ay) * i) / n + wobble(i + 3),
    );
  }
  return out;
}

function circle(cx: number, cy: number, rx: number, ry: number, n = 80) {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push(
      cx + rx * Math.cos(a) + wobble(i),
      cy + ry * Math.sin(a) + wobble(i + 5),
    );
  }
  return out;
}

function polyline(corners: [number, number][]) {
  const out: number[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const seg = line(...corners[i], ...corners[i + 1], 20);
    out.push(...(i ? seg.slice(2) : seg));
  }
  return out;
}

describe("recognizeShape", () => {
  it("straightens a line, level when near level", () => {
    const s = recognizeShape(line(10, 100, 210, 104));
    expect(s?.kind).toBe("line");
    const p = s?.path ?? [];
    expect(p[p.length - 1]).toBeCloseTo(p[1], 0);
  });

  it("rounds a circle", () => {
    const s = recognizeShape(circle(200, 200, 60, 62));
    expect(s?.kind).toBe("ellipse");
  });

  it("keeps an ellipse's proportions", () => {
    const s = recognizeShape(circle(200, 200, 100, 40));
    expect(s?.kind).toBe("ellipse");
    const ys = (s?.path ?? []).filter((_, i) => i % 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(70);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(90);
  });

  it("squares a rectangle", () => {
    const s = recognizeShape(
      polyline([
        [50, 50],
        [250, 52],
        [248, 150],
        [52, 148],
        [51, 55],
      ]),
    );
    expect(s?.kind).toBe("rectangle");
  });

  it("finds a triangle", () => {
    const s = recognizeShape(
      polyline([
        [100, 50],
        [180, 180],
        [20, 180],
        [98, 56],
      ]),
    );
    expect(s?.kind).toBe("triangle");
  });

  it("leaves a scribble alone", () => {
    const out: number[] = [];
    for (let i = 0; i < 60; i++) out.push(i * 4, (i % 6) * 15 + wobble(i));
    expect(recognizeShape(out)).toBeNull();
  });
});

const page = (): Page => ({
  strokes: [
    {
      id: "a",
      tool: "pen",
      color: "#000",
      width: 1.4,
      path: [10, 10, 20, 20, 30, 30],
      pressure: [0.5, 0.6, 0.4],
    },
    {
      id: "b",
      tool: "pen",
      color: "#000",
      width: 1.4,
      path: [300, 300, 310, 310],
      pressure: [0.5, 0.5],
    },
  ],
  texts: [{ id: "t", x: 5, y: 5, w: 40, size: 12, color: "#000", text: "hi" }],
});

describe("lasso", () => {
  it("takes what's inside", () => {
    const got = lassoed(page(), [0, 0, 100, 0, 100, 100, 0, 100]);
    expect(got.strokes).toEqual(["a"]);
    expect(got.texts).toEqual(["t"]);
  });

  it("moves and scales what's taken", () => {
    const p = moved(page(), new Set(["a"]), { k: 2, dx: 5, dy: 0 });
    expect(p.strokes[0].path.slice(0, 2)).toEqual([25, 20]);
    expect(p.strokes[0].width).toBeCloseTo(2.8);
    expect(p.strokes[1].path[0]).toBe(300);
  });
});

describe("page files", () => {
  it("round-trips, one item per line", () => {
    const text = pageText(page());
    expect(parsePage(text)).toEqual(page());
    expect(text.split("\n").filter((l) => l.includes('"id"')).length).toBe(3);
  });
});

describe("notebook block in a note", () => {
  const note =
    "---\ntags: [paper]\n---\n%% begin zotero %%\nstuff\n%% end zotero %%\n\n## My notes\n\nmine\n";
  it("goes below the Zotero part", async () => {
    const { withNotebookBlock } = await import("@/lib/notebook/export");
    const out = withNotebookBlock(note, "paper-abc", "Handwritten notes", [
      "a.svg",
    ]);
    expect(out).toContain(
      "%% end zotero %%\n\n%% begin notebook paper-abc %%\n## Handwritten notes\n\n![[a.svg]]\n%% end notebook %%\n\n## My notes",
    );
  });
  it("is brought up to date in place, and goes when empty", async () => {
    const { withNotebookBlock } = await import("@/lib/notebook/export");
    const one = withNotebookBlock(note, "x", "H", ["a.svg"]);
    const two = withNotebookBlock(one, "x", "H", ["a.svg", "b.svg"]);
    expect(two).toContain("![[a.svg]]\n![[b.svg]]");
    expect(two.match(/begin notebook/g)?.length).toBe(1);
    expect(withNotebookBlock(two, "x", "H", [])).toBe(note);
  });
});
