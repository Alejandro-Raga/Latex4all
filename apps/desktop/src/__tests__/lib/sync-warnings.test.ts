import { describe, expect, it } from "vitest";
import {
  usageWarnings,
  warningForError,
  warningForPeerProblem,
} from "@/lib/collab/sync-warnings";

const MB = 1024 * 1024;

describe("sync warnings", () => {
  it("warn as a project fills up, and when it's full", () => {
    const usage = (used: number) =>
      usageWarnings({
        projectBytes: used * MB,
        maxProjectBytes: 100 * MB,
        relayNearlyFull: false,
      }).map((w) => [w.id, w.level]);
    expect(usage(50)).toEqual([]);
    expect(usage(85)).toEqual([["nearly-full", "warning"]]);
    expect(usage(100)).toEqual([["full", "error"]]);
    expect(
      usageWarnings({
        projectBytes: 0,
        maxProjectBytes: 100 * MB,
        relayNearlyFull: true,
      }).map((w) => w.id),
    ).toEqual(["relay-full"]);
  });

  it("word the relay's errors and per-file failures for people", () => {
    expect(warningForError("quota")?.id).toBe("full");
    expect(warningForError("outdated")?.level).toBe("error");
    expect(warningForError("corrupt")).toBeNull();
    expect(warningForError("chat-quota")).toBeNull();

    expect(
      warningForError("Couldn't share figures/big.pdf: too-large"),
    ).toEqual({
      id: "too-large:figures/big.pdf",
      code: "R05",
      level: "warning",
      text: "figures/big.pdf is over 25 MB, so it isn't shared.",
    });
    expect(warningForError("Couldn't share plot.png: quota")?.id).toBe("full");
    expect(
      warningForError("Couldn't download plot.png: Couldn't reach the relay")
        ?.id,
    ).toBe("get:plot.png");
    expect(warningForError("gone")?.code).toBe("R03");
    expect(warningForError("something new")?.code).toBe("X00");
  });

  it("give peer-to-peer problems a code and words", () => {
    const w = warningForPeerProblem("F01");
    expect(w.code).toBe("F01");
    expect(w.id).toBe("peer:F01");
    expect(w.text).toMatch(/folder/);
    expect(warningForPeerProblem("Z99").code).toBe("Z99");
  });

  it("say briefly why a file didn't go, and that it's tried again", () => {
    expect(
      warningForError("Couldn't share paper.pdf: The relay answered 502.")
        ?.text,
    ).toBe(
      "Couldn't share paper.pdf: the relay didn't answer. Trying again in a few minutes.",
    );
    expect(
      warningForError(
        "Couldn't share a.pdf: Couldn't reach the relay: error sending request",
      )?.text,
    ).toContain(": no connection to the relay.");
    expect(warningForError("Couldn't share a.pdf: something odd")?.text).toBe(
      "Couldn't share a.pdf. Trying again in a few minutes.",
    );
  });

  it("name a file once, without the system's full paths", () => {
    const w = warningForError(
      "Couldn't move generated/a.tex: failed to rename old path: /Users/me/p/generated/a.tex to new path: /Users/me/p/generated/a (2).tex with error: Permission denied (os error 13)",
    );
    expect(w?.id).toBe("file:generated/a.tex");
    expect(w?.text).toBe("Couldn't move generated/a.tex.");
    expect(
      warningForError("Couldn't keep your copy of b.tex: os error 32")?.text,
    ).toBe(
      "Couldn't keep your copy of b.tex: another program has it open (Seafile, an editor or an antivirus).",
    );
  });
});
