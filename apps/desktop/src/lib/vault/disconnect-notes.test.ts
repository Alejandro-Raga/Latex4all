import { describe, expect, it } from "vitest";
import { withoutLinksTo } from "./disconnect-notes";

describe("withoutLinksTo", () => {
  it("drops the entries connecting made, on both kinds of list", () => {
    const text = [
      "---",
      "topics:",
      '- "[[Open science]]"',
      '- "[[Corporate science]]"',
      "---",
      "Body",
      "",
      "## Related",
      "",
      "- [[Open science]]",
      "- [[Other]]",
    ].join("\n");
    expect(withoutLinksTo(text, "Open science").text).toBe(
      [
        "---",
        "topics:",
        '- "[[Corporate science]]"',
        "---",
        "Body",
        "",
        "## Related",
        "",
        "- [[Other]]",
      ].join("\n"),
    );
  });

  it("drops a paper's Literature line, its title and year with it", () => {
    const text =
      "## Literature\n\n- [[cohen1990]] Absorptive capacity (1990)\n- [[arora2018]] The decline (2018)\n";
    expect(withoutLinksTo(text, "cohen1990", "Absorptive capacity").text).toBe(
      "## Literature\n\n- [[arora2018]] The decline (2018)\n",
    );
  });

  it("keeps a sentence, its link made plain words", () => {
    const text =
      "As [[cohen1990|Cohen and Levinthal]] argue, see also [[cohen1990]].\n- [[cohen1990]] is where the term starts\n";
    expect(withoutLinksTo(text, "cohen1990", "Absorptive capacity").text).toBe(
      "As Cohen and Levinthal argue, see also cohen1990.\n- cohen1990 is where the term starts\n",
    );
  });

  it("leaves quoted passages and counts them", () => {
    const text =
      "> quote\n> — [[cohen1990#^abcd1234|cohen1990, p. 3]] · [PDF](zotero://x)\n\n- [[cohen1990]]\n";
    const out = withoutLinksTo(text, "cohen1990");
    expect(out.passages).toBe(1);
    expect(out.text).toBe(
      "> quote\n> — [[cohen1990#^abcd1234|cohen1990, p. 3]] · [PDF](zotero://x)\n\n",
    );
  });

  it("matches names in any case, and only that name", () => {
    expect(
      withoutLinksTo(
        "- [[open science]]\n- [[Open science 2]]\n",
        "Open science",
      ).text,
    ).toBe("- [[Open science 2]]\n");
  });
});
