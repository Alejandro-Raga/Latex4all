import { describe, expect, it } from "vitest";
import {
  fitTransform,
  labelAlpha,
  nodeAt,
  toWorld,
  zoomAt,
} from "./graph-view";

describe("graph view maths", () => {
  it("zooms around the pointer, keeping what's under it still", () => {
    const t = { k: 1, x: 10, y: 20 };
    const p = { x: 110, y: 70 };
    const before = toWorld(t, p);
    const z = zoomAt(t, p, 2);
    expect(z.k).toBe(2);
    expect(toWorld(z, p)).toEqual(before);
  });

  it("caps the zoom", () => {
    expect(zoomAt({ k: 5, x: 0, y: 0 }, { x: 0, y: 0 }, 10).k).toBe(6);
    expect(zoomAt({ k: 0.2, x: 0, y: 0 }, { x: 0, y: 0 }, 0.01).k).toBe(0.15);
  });

  it("fits every node in view", () => {
    const pts = [
      { x: -100, y: -50 },
      { x: 100, y: 50 },
    ];
    const t = fitTransform(pts, 440, 240, 20);
    for (const p of pts) {
      const sx = p.x * t.k + t.x;
      const sy = p.y * t.k + t.y;
      expect(sx).toBeGreaterThanOrEqual(19.9);
      expect(sx).toBeLessThanOrEqual(420.1);
      expect(sy).toBeGreaterThanOrEqual(19.9);
      expect(sy).toBeLessThanOrEqual(220.1);
    }
  });

  it("finds the node under the pointer, nearest first", () => {
    const nodes = [
      { id: "a", x: 0, y: 0, r: 5 },
      { id: "b", x: 8, y: 0, r: 5 },
    ];
    const t = { k: 2, x: 100, y: 100 };
    expect(nodeAt(nodes, t, { x: 100, y: 100 })?.id).toBe("a");
    expect(nodeAt(nodes, t, { x: 117, y: 100 })?.id).toBe("b");
    expect(nodeAt(nodes, t, { x: 300, y: 300 })).toBeNull();
  });

  it("fades labels in as you zoom", () => {
    expect(labelAlpha(0.5)).toBe(0);
    expect(labelAlpha(1.2)).toBe(1);
    expect(labelAlpha(0.95)).toBeCloseTo(0.5);
  });

  it("keeps a crowded graph's labels hidden until zoomed well in", () => {
    expect(labelAlpha(1.3, 1.3, true)).toBe(0);
    expect(labelAlpha(1.3 * 1.8, 1.3, true)).toBeCloseTo(0.5);
    expect(labelAlpha(1.3 * 2.2, 1.3, true)).toBe(1);
  });
});

describe("treeLayout", () => {
  it("puts the note on top and its links below, each under who reached it", async () => {
    const { treeLayout } = await import("./graph-view");
    const links: Record<string, string[]> = {
      topic: ["a", "b"],
      a: ["topic", "a1", "a2", "b"],
      b: ["topic", "a", "b1"],
      a1: ["a"],
      a2: ["a"],
      b1: ["b"],
    };
    const tree = treeLayout("topic", (id) => links[id] ?? [], 2, 100, 50);
    const at = Object.fromEntries(tree.map((n) => [n.id, n]));
    expect(at.topic).toMatchObject({ depth: 0, parent: null, x: 0, y: 0 });
    expect(at.a).toMatchObject({ depth: 1, parent: "topic", y: 50 });
    expect(at.b).toMatchObject({ depth: 1, parent: "topic" });
    expect(at.a1).toMatchObject({ depth: 2, parent: "a", y: 100 });
    expect(at.b1).toMatchObject({ depth: 2, parent: "b" });
    // Leaves a1, a2, b1 in a row; a over a1–a2, b over b1, topic between.
    expect(at.a2.x - at.a1.x).toBe(100);
    expect(at.a.x).toBe((at.a1.x + at.a2.x) / 2);
    expect(at.b.x).toBe(at.b1.x);
  });

  it("stops at the depth asked", async () => {
    const { treeLayout } = await import("./graph-view");
    const tree = treeLayout(
      "a",
      (id) => (id === "a" ? ["b"] : id === "b" ? ["c"] : []),
      1,
    );
    expect(tree.map((n) => n.id)).toEqual(["a", "b"]);
  });
});
