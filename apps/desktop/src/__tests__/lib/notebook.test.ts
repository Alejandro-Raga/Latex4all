import { describe, expect, it } from "vitest";
import {
  isScribble,
  lassoed,
  moved,
  type Page,
  pageText,
  parsePage,
  recognizeShape,
  scratchedOut,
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

describe("smoothing and cutting", () => {
  it("runs a curve through sparse points, through each of them", async () => {
    const { smoothed } = await import(
      "@/components/workspace/preview/ink-tools"
    );
    const pts: [number, number, number][] = [
      [0, 0, 0.2],
      [20, 10, 0.4],
      [40, 0, 0.6],
    ];
    const out = smoothed(pts);
    expect(out.length).toBeGreaterThan(20);
    for (const p of pts) expect(out).toContainEqual(p);
    // Pressure goes from one sample's to the next's.
    expect(out.every(([, , p]) => p >= 0.2 && p <= 0.6)).toBe(true);
  });

  it("cuts a stroke in two, the cut ends blunt", async () => {
    const { cutStroke } = await import("@/lib/notebook/model");
    const path: number[] = [];
    for (let i = 0; i <= 20; i++) path.push(i * 5, 0);
    const pieces = cutStroke(
      {
        id: "s",
        tool: "pen",
        color: "#000",
        width: 1,
        path,
        pressure: path.filter((_, i) => i % 2 === 0).map(() => 0.5),
      },
      50,
      0,
      6,
    );
    expect(pieces?.map((p) => p.cut)).toEqual([
      [false, true],
      [true, false],
    ]);
    expect(pieces?.[0].path.length).toBe(
      (pieces?.[0].pressure.length ?? 0) * 2,
    );
  });
});

describe("the Pencil's samples taken once", () => {
  it("skips samples handed back again", async () => {
    const { freshSamples } = await import(
      "@/components/workspace/preview/ink-tools"
    );
    const ev = (t: number, x: number) =>
      ({ timeStamp: t, clientX: x, clientY: 0 }) as PointerEvent;
    const seen = { t: 0, recent: [] as string[] };
    const a = freshSamples([ev(1, 1), ev(2, 2), ev(3, 3)], seen);
    const b = freshSamples([ev(2, 2), ev(3, 3), ev(4, 4)], seen);
    expect([...a, ...b].map((e) => e.clientX)).toEqual([1, 2, 3, 4]);
    // All timed alike: told apart by where they are.
    const same = { t: 0, recent: [] as string[] };
    const c = freshSamples([ev(5, 1), ev(5, 2)], same);
    const d = freshSamples([ev(5, 2), ev(5, 3)], same);
    expect([...c, ...d].map((e) => e.clientX)).toEqual([1, 2, 3]);
  });

  it("draws an old line without the samples taken twice", async () => {
    const { withoutRepeats } = await import(
      "@/components/workspace/preview/ink-tools"
    );
    const xs = [306.8, 307.3, 307.8, 308.2, 308.7, 309.2, 307.8, 308.2, 309.7];
    const out = withoutRepeats(xs.map((x) => [x, 0, 0.5]));
    expect(out.map((p) => p[0])).toEqual([
      306.8, 307.3, 307.8, 308.2, 308.7, 309.2, 309.7,
    ]);
  });
});

describe("dots", () => {
  const extent = (o: number[][]) => {
    const xs = o.map((p) => p[0]);
    const ys = o.map((p) => p[1]);
    return Math.max(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
  };
  it("a tap is a round dot about as wide as the pen's line", async () => {
    const { penOutline } = await import(
      "@/components/workspace/preview/ink-tools"
    );
    const tap = penOutline([[50, 50, 0.6]], "pen", 1.4);
    const line: [number, number, number][] = [];
    for (let i = 0; i <= 40; i++) line.push([i * 2, 0, 0.6]);
    const mid = penOutline(line, "pen", 1.4);
    // The line's thickness in its middle, from the outline's y spread there.
    const ys = mid.filter((p) => p[0] > 30 && p[0] < 50).map((p) => p[1]);
    const thick = Math.max(...ys) - Math.min(...ys);
    expect(extent(tap)).toBeGreaterThan(thick * 0.8);
  });
  it("a short dash keeps its width (tapers no longer than a third of it)", async () => {
    const { penOutline } = await import(
      "@/components/workspace/preview/ink-tools"
    );
    const dash: [number, number, number][] = [];
    for (let i = 0; i <= 6; i++) dash.push([i * 1.5, 0, 0.6]);
    const o = penOutline(dash, "pen", 1.4);
    const ys = o.filter((p) => p[0] > 3 && p[0] < 6).map((p) => p[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(1.5);
  });
});

describe("scratching out", () => {
  /** A word: a few letter-like strokes along a line, x0 to x0 + 60. */
  const word = (x0: number, y0: number): Page => ({
    strokes: Array.from({ length: 4 }, (_, k) => {
      const path: number[] = [];
      for (let i = 0; i <= 10; i++)
        path.push(x0 + k * 15 + i, y0 + Math.sin(i / 2) * 6);
      return {
        id: `w${k}`,
        tool: "pen" as const,
        color: "#000",
        width: 1.4,
        path,
        pressure: path.filter((_, i) => i % 2 === 0).map(() => 0.5),
      };
    }),
    texts: [],
  });
  /** Back and forth across x0..x0+w, `times` times, drifting down a bit. */
  const zigzag = (
    x0: number,
    y0: number,
    w: number,
    times: number,
    rise = 3,
  ) => {
    const p: number[] = [];
    for (let k = 0; k < times; k++) {
      for (let i = 0; i <= 10; i++) {
        const f = k % 2 ? 1 - i / 10 : i / 10;
        p.push(x0 + f * w, y0 + k * rise + i * 0.2);
      }
    }
    return p;
  };

  it("a scribble over a word takes the word out", () => {
    const got = scratchedOut(word(100, 100), zigzag(95, 92, 70, 7), 1.4);
    expect(got.strokes.sort()).toEqual(["w0", "w1", "w2", "w3"]);
  });

  it("a scribble on empty paper is shading: kept", () => {
    expect(
      scratchedOut(word(100, 100), zigzag(300, 300, 70, 7), 1.4).strokes,
    ).toEqual([]);
  });

  it("shading far bigger than the word under it is kept", () => {
    expect(
      scratchedOut(word(100, 100), zigzag(40, 40, 300, 16, 10), 1.4).strokes,
    ).toEqual([]);
  });

  it("a line underlining or a wave through the word isn't a scribble", () => {
    const wave: number[] = [];
    for (let i = 0; i <= 70; i++) wave.push(95 + i, 100 + Math.sin(i / 6) * 4);
    expect(scratchedOut(word(100, 100), wave, 1.4).strokes).toEqual([]);
    expect(isScribble(zigzag(95, 92, 70, 2))).toBe(false);
  });

  it("a circle drawn round the word isn't one either", () => {
    const ring: number[] = [];
    for (let i = 0; i <= 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      ring.push(130 + Math.cos(a) * 45, 100 + Math.sin(a) * 15);
    }
    expect(scratchedOut(word(100, 100), ring, 1.4).strokes).toEqual([]);
  });
});

describe("scratching out with a tall zigzag", () => {
  const saw = (x0: number, y0: number, w: number, h: number, teeth: number) => {
    const p: number[] = [];
    for (let k = 0; k <= teeth * 2; k++) {
      p.push(x0 + (k / (teeth * 2)) * w, y0 + (k % 2 ? h : 0));
      // Points along each side, as the Pencil sends them.
      if (k < teeth * 2)
        for (let i = 1; i < 6; i++)
          p.push(
            x0 + ((k + i / 6) / (teeth * 2)) * w,
            y0 + (k % 2 ? h - (h * i) / 6 : (h * i) / 6),
          );
    }
    return p;
  };
  it("a dense /\\/\\/\\ across a word is a scribble", () => {
    expect(isScribble(saw(95, 85, 70, 30, 8))).toBe(true);
  });
  it("writing www (a few low teeth) isn't", () => {
    expect(isScribble(saw(95, 85, 70, 10, 3))).toBe(false);
  });
});

describe("a snapped shape, adjusted while the Pencil is down", () => {
  it("a line keeps its start; its end follows (turned, longer)", async () => {
    const { adjustShape } = await import("@/lib/notebook/model");
    const out = adjustShape("line", [0, 0, 50, 0, 100, 0], [100, 0], [0, 150]);
    expect(out.slice(0, 2)).toEqual([0, 0]);
    expect(out[out.length - 2]).toBeCloseTo(0, 5);
    expect(out[out.length - 1]).toBeCloseTo(150, 5);
  });
  it("near 45°, a line settles on it", async () => {
    const { adjustShape } = await import("@/lib/notebook/model");
    const out = adjustShape("line", [0, 0, 10, 0], [10, 0], [100, 97]);
    const [x, y] = out.slice(-2);
    expect(x).toBeCloseTo(y, 5);
  });
  it("a rectangle turns and grows about its middle", async () => {
    const { adjustShape } = await import("@/lib/notebook/model");
    const box = [0, 0, 20, 0, 20, 10, 0, 10, 0, 0];
    // From a corner (20, 10), a quarter turn round the middle (10, 5), twice as far.
    const out = adjustShape("rectangle", box, [20, 10], [10 - 10, 5 + 20]);
    const xs = out.filter((_, i) => i % 2 === 0);
    const ys = out.filter((_, i) => i % 2 === 1);
    // Turned a quarter: now 20 wide (was 10 tall) × 40 tall (was 20 wide).
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(40, 3);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(10, 3);
  });
});

describe("ink on dark paper", () => {
  it("keeps colors their color; only black and grey turn light", async () => {
    const { inkOn } = await import("@/lib/notebook/render");
    expect(inkOn("#e03e3e", "dark")).toBe("#e03e3e");
    expect(inkOn("#2e6fd8", "dark")).toBe("#2e6fd8");
    expect(inkOn("#000000", "dark")).toBe("#ececec");
    // The fountain pen's dark red: still red, lighter.
    const red = inkOn("#8b1e1e", "dark");
    const n = Number.parseInt(red.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    expect(r).toBeGreaterThan(g + 60);
    expect(r).toBeGreaterThan(b + 60);
    expect(inkOn("#8b1e1e", "white")).toBe("#8b1e1e");
  });
});
