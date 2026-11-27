import { describe, expect, it } from "vitest";
import { combineLists, dedupeListText } from "./plan-merge";

describe("dedupeListText", () => {
  it("keeps one copy of a paper on a reading list", () => {
    const line =
      "- [ ] [How Geopolitics](zotero://select/library/items/JUKAWHNN) #reading/reading [page:: 4/42] 📅 2026-11-19";
    const text = `# Reading\n\n## Reading list\n\n${line}\n- [ ] [Other](zotero://select/library/items/98XSUG57)\n${line.replace("4/42", "5/42")}\n`;
    expect(dedupeListText(text)).toBe(
      `# Reading\n\n## Reading list\n\n${line}\n- [ ] [Other](zotero://select/library/items/98XSUG57)\n`,
    );
  });

  it("makes one task of two versions, keeping both's subtasks and notes", () => {
    const text = [
      "## To do",
      "",
      "- [ ] Draft the discussion ⏫",
      "    - [ ] Compare with Cohen",
      "- [ ] Draft the discussion 🔼 📅 2026-12-01",
      "    - [ ] Compare with Cohen",
      "    - [ ] Add a table",
      "    A note",
      "",
    ].join("\n");
    expect(dedupeListText(text)).toBe(
      [
        "## To do",
        "",
        "- [ ] Draft the discussion ⏫",
        "    - [ ] Compare with Cohen",
        "    - [ ] Add a table",
        "    A note",
        "",
      ].join("\n"),
    );
  });

  it("leaves a list without repeats as written", () => {
    const text =
      "# Inbox\n\n## To do\n\n- [ ] A 🔺\n- [ ] B\n\n## Later\n\n- [ ] A\n";
    expect(dedupeListText(text)).toBe(text);
  });

  it("keeps a repeating task's done copies apart", () => {
    const text =
      "## To do\n\n- [x] Water plants ✅ 2026-11-20\n- [x] Water plants ✅ 2026-11-27\n- [ ] Water plants 🔁 every week 📅 2026-12-04\n";
    expect(dedupeListText(text)).toBe(text);
  });
});

describe("combineLists", () => {
  it("adds this device's tasks in their section, not at the end", () => {
    const theirs = "# Inbox\n\n## To do\n\n- [ ] A\n\n## Later\n\n- [ ] C\n";
    const mine =
      "# Inbox\n\n## To do\n\n- [ ] A\n- [ ] B\n    - [ ] B1\n\n## Later\n\n- [ ] C\n";
    expect(combineLists(theirs, mine)).toBe(
      "# Inbox\n\n## To do\n\n- [ ] A\n- [ ] B\n    - [ ] B1\n\n## Later\n\n- [ ] C\n",
    );
  });

  it("doesn't add a task edited, moved or checked off on the other device", () => {
    const theirs =
      "## To do\n\n- [ ] Write 🔺 📅 2026-12-01\n\n## Done\n\n- [x] Send ✅ 2026-11-20\n";
    const mine = "## To do\n\n- [ ] Write\n- [ ] Send\n";
    expect(combineLists(theirs, mine)).toBe(theirs);
  });

  it("adds a section only this device had", () => {
    const theirs = "## To do\n\n- [ ] A\n";
    const mine =
      "## To do\n\n- [ ] A\n\n## Meetings\n\n- [ ] Call 📅 2026-12-09\n";
    expect(combineLists(theirs, mine)).toBe(
      "## To do\n\n- [ ] A\n\n## Meetings\n\n- [ ] Call 📅 2026-12-09\n",
    );
  });
});
