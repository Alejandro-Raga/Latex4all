import { describe, expect, it } from "vitest";
import { wordAround } from "@/components/workspace/preview/pdf-viewer";

describe("the word a finger holds", () => {
  const text = "Corporate science, d’autres R&D-intensive firms";
  const word = (at: number) => text.slice(...wordAround(text, at));
  it("is the whole word around the letter", () => {
    expect(word(3)).toBe("Corporate");
    expect(word(12)).toBe("science");
    expect(word(20)).toBe("d’autres");
    expect(word(32)).toBe("D-intensive");
  });
  it("is the word just before, from the end of one", () => {
    expect(word(17)).toBe("science");
  });
});
