import { beforeEach, describe, expect, it, vi } from "vitest";

// The Rust side, as background syncs use it: which folder holds which
// project, and a record of every connection made.
const folders: Record<string, string> = {};
const calls: Array<{ what: string; channel?: string | null; root?: string }> =
  [];
let connectGate: Promise<void> = Promise.resolve();

vi.mock("@/lib/tauri/collab", async (original) => {
  const real = await original<typeof import("@/lib/tauri/collab")>();
  return {
    ...real,
    parseLink: vi.fn(async (link: string) => ({
      link,
      short: link,
      projectId: link.split("#")[0].split("/p/")[1],
    })),
    readLink: vi.fn(async (root: string) =>
      folders[root] ? { link: "", projectId: folders[root] } : null,
    ),
    loadDoc: vi.fn(async () => null),
    listenForSyncEvents: vi.fn(async () => () => {}),
    connect: vi.fn(
      async (_link: string, _seq: number, root: string, channel: string) => {
        calls.push({ what: "connect", channel, root });
        await connectGate;
        // Offline: the run ends here, which is all these tests need.
        throw new Error("offline");
      },
    ),
    disconnect: vi.fn(async (channel: string) => {
      calls.push({ what: "disconnect", channel });
    }),
    publish: vi.fn(async () => {}),
    compact: vi.fn(async () => {}),
    p2pPeers: vi.fn(async () => {}),
    saveDoc: vi.fn(async () => {}),
  };
});

const A = "a".repeat(32);
const B = "b".repeat(32);
const link = (id: string) => `https://relay.example.org/p/${id}#key`;

describe("syncing projects that aren't open", () => {
  beforeEach(() => {
    calls.length = 0;
    for (const k of Object.keys(folders)) delete folders[k];
    connectGate = Promise.resolve();
  });

  it("runs one at a time, each on a channel of its own", async () => {
    const { syncInBackground } = await import("@/stores/collab-store");
    folders["/p/A"] = A;
    folders["/p/B"] = B;
    let open!: () => void;
    connectGate = new Promise((r) => {
      open = r;
    });
    const first = syncInBackground("/p/A", link(A)).catch(() => {});
    const second = syncInBackground("/p/B", link(B)).catch(() => {});
    const connecting = () => calls.filter((c) => c.what === "connect");
    await vi.waitFor(() => expect(connecting()).toHaveLength(1), {
      timeout: 5000,
    });
    await new Promise((r) => setTimeout(r, 50));
    // The second hasn't started while the first is still connecting.
    expect(connecting()).toHaveLength(1);
    open();
    await Promise.all([first, second]);
    const connects = calls.filter((c) => c.what === "connect");
    expect(connects.map((c) => c.root)).toEqual(["/p/A", "/p/B"]);
    expect(connects[0].channel).not.toBe(connects[1].channel);
    // The first was closed before the second began.
    const order = calls.map((c) => `${c.what}:${c.channel}`);
    expect(order.indexOf(`disconnect:${connects[0].channel}`)).toBeLessThan(
      order.indexOf(`connect:${connects[1].channel}`),
    );
  });

  it("asked twice for one folder, runs once", async () => {
    const { syncInBackground } = await import("@/stores/collab-store");
    folders["/p/A"] = A;
    const one = syncInBackground("/p/A", link(A));
    const two = syncInBackground("/p/A", link(A));
    expect(two).toBe(one);
    await one.catch(() => {});
    expect(calls.filter((c) => c.what === "connect")).toHaveLength(1);
  });

  it("never syncs into a folder that's another project now", async () => {
    const { syncInBackground } = await import("@/stores/collab-store");
    folders["/p/A"] = B;
    await syncInBackground("/p/A", link(A)).catch(() => {});
    await syncInBackground("/p/none", link(A)).catch(() => {});
    expect(calls.filter((c) => c.what === "connect")).toHaveLength(0);
  });
});
