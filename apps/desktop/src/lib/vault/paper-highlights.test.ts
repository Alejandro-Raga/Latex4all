import { describe, expect, it } from "vitest";
import { newGroupNote } from "./add-passage";
import type { PaperData } from "./paper-note";
import {
  passagesOf,
  withoutEmptyHeadings,
  withoutPassages,
  withPassages,
} from "./paper-highlights";
import type { VaultNote } from "./vault-index";

const paper: PaperData = {
  key: "ITEM0001",
  fields: { itemType: "journalArticle", title: "Are Ideas Getting Harder?" },
  pdfKey: "ATT00001",
  annotations: [
    {
      key: "BBBB2222",
      type: "highlight",
      text: "Second",
      pageIndex: 2,
      sortIndex: "00002|000100|00010",
    },
    {
      key: "AAAA1111",
      type: "highlight",
      text: "First",
      comment: "Mine",
      pageLabel: "1",
      pageIndex: 0,
      sortIndex: "00000|000100|00010",
    },
    { key: "INK00001", type: "ink", sortIndex: "00001" },
    { key: "NOTE0001", type: "note", comment: "A sticky note" },
    { key: "AREA0001", type: "image", pageIndex: 1, sortIndex: "00001|1" },
  ],
};

const note = {
  name: "Bloom2020",
  title: "Are Ideas Getting Harder?",
  authors: [],
  year: "2020",
} as unknown as VaultNote;

describe("a paper's highlights", () => {
  it("are those a note can quote, in reading order", () => {
    const ps = passagesOf(paper);
    expect(ps.map((p) => p.annotationKey)).toEqual([
      "AAAA1111",
      "AREA0001",
      "BBBB2222",
    ]);
    expect(ps[1].image).toBe("image-area0001.png");
    expect(ps[0].comment).toBe("Mine");
  });

  it("are filed once each, under the paper", () => {
    const topic = newGroupNote("topic", "Growth", "2026-12-27");
    const first = withPassages(topic, note, passagesOf(paper));
    expect(first.added).toHaveLength(3);
    expect(first.text.match(/### \[\[Bloom2020\]\]/g)).toHaveLength(1);
    expect(first.text).toContain("> First");
    expect(first.text.indexOf("> First")).toBeLessThan(
      first.text.indexOf("> Second"),
    );
    const again = withPassages(first.text, note, passagesOf(paper));
    expect(again.added).toHaveLength(0);
    expect(again.text).toBe(first.text);
  });

  it("go out together, and their heading with them", () => {
    const topic = newGroupNote("topic", "Growth", "2026-12-27");
    const filed = withPassages(topic, note, passagesOf(paper)).text;
    const one = withoutPassages(filed, [
      { annotationKey: "AAAA1111", comment: "Mine" },
    ]);
    expect(one).not.toContain("> First");
    expect(one).not.toContain("Mine");
    expect(one).toContain("### [[Bloom2020]]");
    const all = withoutPassages(
      filed,
      passagesOf(paper).map((p) => ({
        annotationKey: p.annotationKey,
        comment: p.comment,
      })),
    );
    expect(all).not.toContain("### [[Bloom2020]]");
    expect(all).toContain("- [[Bloom2020]]");
    expect(all).toContain("## My notes");
  });
});

describe("empty paper headings", () => {
  it("go only between the markers, and only when empty", () => {
    const text = [
      "### Mine, outside",
      "",
      "%% begin zotero %%",
      "## Passages",
      "",
      "### [[A]] Empty",
      "",
      "### [[B]] Full",
      "",
      "> quote",
      "%% end zotero %%",
    ].join("\n");
    const out = withoutEmptyHeadings(text);
    expect(out).toContain("### Mine, outside");
    expect(out).not.toContain("[[A]] Empty");
    expect(out).toContain("### [[B]] Full");
  });
});
