import { describe, expect, it } from "vitest";
import { zoteroPageCount } from "./page-counts";

describe("zoteroPageCount", () => {
  it("reads page ranges and a book's pages", () => {
    expect(zoteroPageCount("1477-1492")).toBe(16);
    expect(zoteroPageCount("1477–92")).toBe(16);
    expect(zoteroPageCount("10-12, 15-20")).toBe(9);
    expect(zoteroPageCount(undefined, "250")).toBe(250);
    expect(zoteroPageCount("3", "250")).toBe(250);
  });
  it("gives none for what isn't a length", () => {
    expect(zoteroPageCount("e0123")).toBeNull();
    expect(zoteroPageCount("123")).toBeNull();
    expect(zoteroPageCount("xii-xx")).toBeNull();
    expect(zoteroPageCount("20-10")).toBeNull();
    expect(zoteroPageCount("")).toBeNull();
  });
});
