import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ IS_IPAD: true }));

const { exportStore, importStore } = await import(
  "@/lib/collab/app-state-sync"
);

const ipad = {
  roots: {},
  home: "/var/mobile/Containers/Data/App",
  sep: "/",
} as const;
const vault = (mode: string, vaultPath: string | null, paperTag: string) =>
  JSON.stringify({ state: { mode, vaultPath, paperTag }, version: 0 });

describe("the iPad's own vault choice", () => {
  it("sends the computers' vault folder, not its own server choice", () => {
    const computers = vault("local", "@home/Seafile/Commonplace", "paper");
    const mine = vault("server", null, "article");
    const out = JSON.parse(
      exportStore("latex4all-vault", mine, { ...ipad }, computers) as string,
    );
    expect(out.state.mode).toBe("local");
    expect(out.state.vaultPath).toBe("@home/Seafile/Commonplace");
    // Everything else is shared as usual.
    expect(out.state.paperTag).toBe("article");
  });

  it("keeps its server choice when the computers' settings come in", () => {
    const computers = vault("local", "@home/Seafile/Commonplace", "paper");
    const mine = vault("server", null, "article");
    const out = JSON.parse(
      importStore("latex4all-vault", computers, mine, { ...ipad }) as string,
    );
    expect(out.state.mode).toBe("server");
    expect(out.state.vaultPath).toBeNull();
    expect(out.state.paperTag).toBe("paper");
  });
});
