/**
 * Notebooks between devices, with a device on a version from before them:
 * that version took files in a folder it didn't know for deleted (it
 * couldn't write them) and deleted them everywhere. Notebooks now sync in a
 * map of their own, and no version deletes what it doesn't hold.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

// Each device's app folder, in memory; `device` says whose is being used.
const disks: Record<string, Map<string, string>> = {
  a: new Map(),
  b: new Map(),
};
let device = "a";
const disk = () => disks[device];
const rel = (p: string) => p.replace(/^\/app\//, "");

vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: async () => "/app",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async (p: string) =>
    [...disk().keys()].some((k) => k.startsWith(`${rel(p)}/`)),
  mkdir: async () => {},
  readDir: async (p: string) =>
    [...disk().keys()]
      .filter((k) => k.startsWith(`${rel(p)}/`))
      .map((k) => ({ name: k.slice(rel(p).length + 1), isFile: true })),
  readTextFile: async (p: string) => {
    const t = disk().get(rel(p));
    if (t === undefined) throw new Error("missing");
    return t;
  },
}));
vi.mock("@/lib/safe-write", () => ({
  writeTextSafely: async (p: string, t: string) => void disk().set(rel(p), t),
}));
vi.mock("@/lib/tauri/fs", () => ({
  trashFileFromDisk: async (p: string) => void disk().delete(rel(p)),
}));
vi.mock("@/lib/notebook/store", () => ({ notebookFileSynced: async () => {} }));
vi.mock("@/lib/plan/plan-store", () => ({
  INBOX: "inbox",
  READING: "reading",
  listKey: (n: string) => n,
  usePlanStore: { getState: () => ({ load: async () => {} }) },
}));

const { syncAppData } = await import("@/lib/collab/app-data-sync");

/** What a version from before notebooks did with a file it couldn't hold. */
function oldVersionPass(doc: Y.Doc, known: Record<string, string>) {
  const files = doc.getMap<Y.Text>("appFiles");
  for (const path of [...files.keys()]) {
    if (/^(planner|pdf-notes)\//.test(path)) continue;
    if (known[path] !== undefined) files.delete(path);
    else known[path] = "seen";
  }
}

describe("app data sync channels", () => {
  beforeEach(() => {
    disks.a = new Map();
    disks.b = new Map();
  });

  it("an older device's passes never delete a notebook", async () => {
    const doc = new Y.Doc();
    disks.a.set("notebooks/nb-1.json", '{"id":"nb-1"}');
    disks.a.set("notebooks/nb-1.p1.json", '{"strokes": []}');
    let knownA = {};
    const oldKnown: Record<string, string> = {};
    for (let i = 0; i < 4; i++) {
      device = "a";
      knownA = await syncAppData(doc, knownA);
      oldVersionPass(doc, oldKnown);
    }
    expect(disks.a.has("notebooks/nb-1.p1.json")).toBe(true);
    // And they reach a device on this version.
    device = "b";
    await syncAppData(doc, {});
    expect(disks.b.get("notebooks/nb-1.json")).toBe('{"id":"nb-1"}');
  });

  it("a notebook deleted on one device is deleted on the other", async () => {
    const doc = new Y.Doc();
    disks.a.set("notebooks/nb-1.json", '{"id":"nb-1"}');
    // Another kept (a device with none left is taken for one whose folder
    // couldn't be read, and passes nothing on).
    disks.a.set("notebooks/nb-2.json", '{"id":"nb-2"}');
    device = "a";
    let knownA = await syncAppData(doc, {});
    device = "b";
    let knownB = await syncAppData(doc, {});
    disks.a.delete("notebooks/nb-1.json");
    device = "a";
    knownA = await syncAppData(doc, knownA);
    device = "b";
    knownB = await syncAppData(doc, knownB);
    expect(disks.b.has("notebooks/nb-1.json")).toBe(false);
    void knownA;
    void knownB;
  });

  it("a folder this version doesn't know is left alone in the document", async () => {
    const doc = new Y.Doc();
    const t = new Y.Text();
    t.insert(0, "x");
    doc.getMap<Y.Text>("appFiles").set("future/thing.json", t);
    disks.a.set("planner/Inbox.md", "- a");
    device = "a";
    let known = {};
    for (let i = 0; i < 3; i++) known = await syncAppData(doc, known);
    expect(doc.getMap("appFiles").has("future/thing.json")).toBe(true);
  });

  it("a file too big to sync isn't taken for deleted", async () => {
    const doc = new Y.Doc();
    disks.a.set("pdf-notes/a.json", '{"notes":[]}');
    device = "a";
    let knownA = await syncAppData(doc, {});
    device = "b";
    await syncAppData(doc, {});
    // Grown past the limit on device a.
    disks.a.set(
      "pdf-notes/a.json",
      `{"notes":[],"pad":"${"x".repeat(3 * 1024 * 1024)}"}`,
    );
    device = "a";
    knownA = await syncAppData(doc, knownA);
    expect(doc.getMap("appFiles").has("pdf-notes/a.json")).toBe(true);
    device = "b";
    await syncAppData(doc, {});
    expect(disks.b.has("pdf-notes/a.json")).toBe(true);
    void knownA;
  });
});
