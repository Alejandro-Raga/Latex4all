import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures";

const PAPER = /The decline of science in corporate R&D/;
const IDEA = "Ideas/Firms retreat from research.md";
const TOPIC = "Topics/Corporate science.md";

const file = (page: Page, path: string) =>
  page.evaluate((p) => (window as any).vaultFiles.get(p) as string, path);
const tags = (page: Page, key: string) =>
  page.evaluate(
    (k) =>
      ((window as any).zoteroTags[k] ?? []).map((t: { tag: string }) => t.tag),
    key,
  );

/** Through a menu's submenus by keyboard: hovering across them is timing-bound. */
async function into(page: Page, ...names: (string | RegExp)[]) {
  for (const name of names) {
    await page.getByRole("menuitem", { name }).last().focus();
    await page.keyboard.press("ArrowRight");
  }
}

test("a paper's highlights: add the rest, take one out, move one", async ({
  page,
}) => {
  await open(page, "scenario=vault&zotero=1");
  await page
    .getByRole("button", { name: PAPER })
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Highlights…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Highlights" }),
  ).toBeVisible();
  const items = dialog
    .getByRole("list", { name: "Highlights" })
    .getByRole("listitem");
  await expect(items).toHaveCount(2);

  // The idea quotes one of the two: the rest go in at once.
  const idea = dialog
    .getByRole("region", { name: "Notes" })
    .locator("div", { hasText: "Firms retreat from research" })
    .first();
  await expect(idea).toContainText("1 of 2");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/highlights-manager.png" });
  await idea.getByRole("button", { name: "Add the rest" }).click();
  await expect(idea).toContainText("2 of 2");
  expect(await file(page, IDEA)).toContain("annotation=ANN00002");
  await expect
    .poll(() => tags(page, "ANN00002"))
    .toEqual(["idea: Firms retreat from research"]);

  // One out of the idea, with ×.
  await items
    .first()
    .getByRole("button", { name: "Take out of Firms retreat from research" })
    .click();
  await expect(idea).toContainText("1 of 2");
  expect(await file(page, IDEA)).not.toContain("annotation=ANN00001");
  expect(await file(page, IDEA)).toContain("annotation=ANN00002");

  // The other moved to the topic: in there, out of the idea.
  await items
    .nth(1)
    .getByRole("button", { name: "Move from Firms retreat from research" })
    .click();
  await into(page, /^Topics/);
  await page.getByRole("menuitem", { name: /Corporate science/ }).click();
  await expect.poll(() => file(page, TOPIC)).toContain("annotation=ANN00002");
  expect(await file(page, IDEA)).not.toContain("annotation=ANN00002");
  await expect
    .poll(() => tags(page, "ANN00002"))
    .toEqual(["topic: Corporate science"]);
});

test("connected to a topic, a paper brings its highlights, and Undo takes them out", async ({
  page,
}) => {
  await open(page, "scenario=vault&zotero=1");
  await page
    .getByRole("button", { name: PAPER })
    .first()
    .click({ button: "right" });
  await into(page, "Connect to note", /^Topics/);
  await page.getByRole("menuitem", { name: /Corporate science/ }).click();
  await expect(page.getByText("2 highlights added there")).toBeVisible();
  const topic = await file(page, TOPIC);
  expect(topic).toContain("[[Arora2018]]");
  expect(topic).toContain("annotation=ANN00001");
  expect(topic).toContain("annotation=ANN00002");
  // Filed under the paper once, in reading order.
  expect(topic.match(/### \[\[Arora2018\]\]/g)).toHaveLength(1);
  expect(topic.indexOf("ANN00001")).toBeLessThan(topic.indexOf("ANN00002"));

  await page.getByRole("button", { name: "Undo highlights" }).click();
  await expect.poll(() => file(page, TOPIC)).not.toContain("annotation=");
  // Still connected: the paper stays in its Literature.
  expect(await file(page, TOPIC)).toContain("- [[Arora2018]]");
});

test("a highlight quoted in an idea: taken out from its own menu", async ({
  page,
}) => {
  await open(page, "scenario=vault&zotero=1");
  await page
    .getByRole("button", { name: /Firms retreat from research/ })
    .first()
    .click();
  const card = page.locator("figure", {
    hasText: "Large firms have withdrawn from research.",
  });
  // On its words: the paper's link in it has a menu of its own.
  await card.getByText("Large firms have withdrawn").click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Move to note" }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: "Take out of this note" }).click();
  await expect
    .poll(() => file(page, IDEA))
    .not.toContain("annotation=ANN00001");
  await expect(card).toHaveCount(0);
});

test("in a paper's own note, its highlights can't be taken out or moved", async ({
  page,
}) => {
  await open(page, "scenario=vault&zotero=1");
  await page.getByRole("button", { name: PAPER }).first().click();
  await expect(page.getByRole("button", { name: "Highlights" })).toBeVisible();
  await page
    .locator("figure", { hasText: "Large firms have withdrawn from research." })
    .getByText("Large firms have withdrawn")
    .click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Add to note" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Move to note" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("menuitem", { name: "Take out of this note" }),
  ).toHaveCount(0);
});

test("a topic collects the highlights of the papers already in it", async ({
  page,
}) => {
  await open(page, "scenario=vault&zotero=1");
  // Connected, its highlights taken out again: as a paper connected before.
  await page
    .getByRole("button", { name: PAPER })
    .first()
    .click({ button: "right" });
  await into(page, "Connect to note", /^Topics/);
  await page.getByRole("menuitem", { name: /Corporate science/ }).click();
  await page.getByRole("button", { name: "Undo highlights" }).click();
  await expect.poll(() => file(page, TOPIC)).not.toContain("annotation=");

  await page
    .getByRole("button", { name: /^Corporate science/ })
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Collect highlights" }).click();
  await expect(page.getByText("2 highlights added from 1 paper")).toBeVisible();
  const topic = await file(page, TOPIC);
  expect(topic).toContain("annotation=ANN00001");
  expect(topic).toContain("annotation=ANN00002");

  // Again: nothing new.
  await page
    .getByRole("button", { name: /^Corporate science/ })
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Collect highlights" }).click();
  await expect(page.getByText("No new highlights to add.")).toBeVisible();
});
