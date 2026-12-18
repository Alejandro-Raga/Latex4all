import { describe, expect, it } from "vitest";
import { parsePlan } from "./plan-file";
import { addReading, markBookmark, markStatus, readingItems } from "./reading";
import { kindOf } from "./reading-kinds";
import type { LibraryMirror } from "@/lib/zotero-library";

const withPaper = (paper: Parameters<typeof addReading>[1]) =>
  addReading(parsePlan("# Reading\n"), paper);

describe("bookmarking", () => {
  it("starts a paper on the list: to read, on hold or to re-read become reading", () => {
    for (const status of ["to-read", "paused", "reread"] as const) {
      let plan = withPaper({ title: "A", itemKey: "AAAA0001" });
      plan = markStatus(plan, "AAAA0001", status);
      plan = markBookmark(plan, "AAAA0001", 12, 30);
      const [item] = readingItems(plan);
      expect(item.status).toBe("reading");
      expect(item.bookmark).toBe(12);
    }
  });

  it("leaves a finished paper finished", () => {
    let plan = withPaper({ title: "A", itemKey: "AAAA0001" });
    plan = markStatus(plan, "AAAA0001", "read", "2026-12-18");
    plan = markBookmark(plan, "AAAA0001", 3);
    expect(readingItems(plan)[0].status).toBe("read");
  });

  it("finds a PDF on this computer by its link", () => {
    const url = `file://${encodeURI("/Users/me/Papers/My draft.pdf")}`;
    let plan = withPaper({ title: "My draft", url });
    plan = markBookmark(plan, url, 5);
    const [item] = readingItems(plan);
    expect(item.status).toBe("reading");
    expect(item.bookmark).toBe(5);
  });
});

describe("kinds", () => {
  const mirror = {
    items: {
      BOOK0001: { itemType: "book" },
      ART00001: { itemType: "journalArticle" },
      THES0001: { itemType: "thesis" },
    },
  } as unknown as LibraryMirror;
  const item = (p: Parameters<typeof addReading>[1]) =>
    readingItems(withPaper(p))[0];

  it("comes from Zotero's item type", () => {
    expect(kindOf(item({ title: "B", itemKey: "BOOK0001" }), mirror)).toBe(
      "books",
    );
    expect(kindOf(item({ title: "P", itemKey: "ART00001" }), mirror)).toBe(
      "papers",
    );
    expect(kindOf(item({ title: "T", itemKey: "THES0001" }), mirror)).toBe(
      "theses",
    );
    expect(kindOf(item({ title: "?", itemKey: "GONE0001" }), mirror)).toBe(
      "other",
    );
  });

  it("else from the link", () => {
    expect(
      kindOf(item({ title: "b", url: "file:///x/book.epub" }), mirror),
    ).toBe("books");
    expect(
      kindOf(item({ title: "p", url: "file:///x/paper.pdf" }), mirror),
    ).toBe("papers");
    expect(
      kindOf(item({ title: "w", url: "https://example.org/post" }), mirror),
    ).toBe("web");
  });
});
