import { describe, expect, it } from "vitest";
import { TextCache } from "@/lib/collab/text-cache";

describe("texts kept between syncs", () => {
  it("are given back only while the file's size and date are the same", () => {
    const cache = new TextCache(1000);
    cache.set("/p/main.tex", 5, 100, "hello");
    expect(cache.get("/p/main.tex", 5, 100)).toBe("hello");
    // Changed on disk: read again (and forgotten).
    expect(cache.get("/p/main.tex", 5, 101)).toBeUndefined();
    expect(cache.get("/p/main.tex", 5, 100)).toBeUndefined();
    cache.set("/p/a.tex", 3, 1, "abc");
    expect(cache.get("/p/a.tex", 4, 1)).toBeUndefined();
  });

  it("aren't kept without a size and a date to tell", () => {
    const cache = new TextCache(1000);
    cache.set("/p/x.tex", undefined, 1, "x");
    expect(cache.get("/p/x.tex", undefined, 1)).toBeUndefined();
    expect(cache.get("/p/x.tex", 1, 1)).toBeUndefined();
  });

  it("let the least recently used go past their budget", () => {
    const cache = new TextCache(10);
    cache.set("/a", 4, 1, "aaaa");
    cache.set("/b", 4, 1, "bbbb");
    expect(cache.get("/a", 4, 1)).toBe("aaaa"); // used: b is now oldest
    cache.set("/c", 4, 1, "cccc");
    expect(cache.get("/b", 4, 1)).toBeUndefined();
    expect(cache.get("/a", 4, 1)).toBe("aaaa");
    expect(cache.get("/c", 4, 1)).toBe("cccc");
  });
});
