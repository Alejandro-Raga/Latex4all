import { expect, open, test } from "./fixtures";

test("highlighting a draft: a comment straight after, and the highlight opened with a click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await open(page, "scenario=reader");
  const lines = page.locator('[data-page-number="1"] .mupdf-text-layer text');
  await expect
    .poll(() => lines.count(), { timeout: 30_000 })
    .toBeGreaterThan(8);
  // Select a line, as by hand.
  const target = await page.evaluate(() => {
    const all = [
      ...document.querySelectorAll(
        '[data-page-number="1"] .mupdf-text-layer text',
      ),
    ] as SVGTextElement[];
    const t = all.filter((x) => (x.textContent ?? "").trim().length > 25)[3];
    const r = t.getBoundingClientRect();
    return { x0: r.left + 2, x1: r.right - 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(target.x0, target.y);
  await page.mouse.down();
  await page.mouse.move(target.x1, target.y, { steps: 8 });
  await page.mouse.up();
  // A color: highlighted, and a box to comment right away.
  await page
    .getByRole("button", { name: /yellow/i })
    .first()
    .click();
  const comment = page.getByRole("textbox", { name: "Comment" });
  await expect(comment).toBeFocused();
  await comment.fill("Check this claim");
  await comment.press("Enter");
  await expect(comment).toHaveCount(0);
  // A plain click on the highlight opens it: the comment's there to edit.
  await page.mouse.click((target.x0 + target.x1) / 2, target.y);
  await expect(
    page.getByRole("button", { name: "Edit comment" }),
  ).toBeVisible();
});

test("a citation added to read: found in the paper's references, by its title", async ({
  page,
}) => {
  // Offline: the lookups find nothing, so the title is the reference's own.
  await page.route(/api\.(crossref|openalex)\.org/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ message: { items: [] }, results: [] }),
    }),
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await open(page, "scenario=reader&pdf=paper-ieee");
  const lines = page.locator('[data-page-number="1"] .mupdf-text-layer text');
  await expect
    .poll(() => lines.count(), { timeout: 30_000 })
    .toBeGreaterThan(8);
  // Just "[4]", as by hand.
  const target = await page.evaluate(() => {
    const t = [
      ...document.querySelectorAll(
        '[data-page-number="1"] .mupdf-text-layer text',
      ),
    ].find((x) =>
      (x.textContent ?? "").includes("inference attacks [4]"),
    ) as SVGTextElement;
    const i = (t.textContent ?? "").indexOf("[4]");
    const a = t.getExtentOfChar(i);
    const b = t.getExtentOfChar(i + 2);
    const m = t.getScreenCTM() as DOMMatrix;
    const at = (x: number, y: number) => {
      const p = new DOMPoint(x, y).matrixTransform(m);
      return { x: p.x, y: p.y };
    };
    return {
      from: at(a.x + 0.5, a.y + a.height / 2),
      to: at(b.x + b.width - 0.5, b.y + b.height / 2),
    };
  });
  await page.mouse.move(target.from.x, target.from.y);
  await page.mouse.down();
  await page.mouse.move(target.to.x, target.to.y, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Add to read…" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
    "Comprehensive privacy analysis of deep learning",
  );
  await expect(
    page.getByText("Not found online. Check the title."),
  ).toBeVisible();
});

test("finding text in a paper: every place marked, the one shown apart, a list of them", async ({
  page,
}) => {
  await page.goto("/e2e/harness.html?scenario=reader");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page.getByRole("button", { name: "Find in this paper" }).click();
  await page
    .getByRole("textbox", { name: "Find in this paper" })
    .fill("quantum");
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible();
  const marks = page.locator(".pdf-search-hit");
  await expect(page.locator(".pdf-search-hit.current")).toHaveCount(1);
  expect(await marks.count()).toBeGreaterThan(1);
  // On to the next.
  await page
    .getByRole("textbox", { name: "Find in this paper" })
    .press("Enter");
  await expect(page.getByText(/^2 of \d+$/)).toBeVisible();
  // Every place, with its page and words.
  await page.getByRole("button", { name: "Every place it's found" }).click();
  await expect(
    page.getByRole("button", { name: /^p\. 1/ }).first(),
  ).toBeVisible();
  // Closed: no marks left.
  await page
    .getByRole("textbox", { name: "Find in this paper" })
    .press("Escape");
  await expect(marks).toHaveCount(0);
});

test("a citation tapped shows its reference, ready to add to read", async ({
  page,
}) => {
  await page.route(/api\.(crossref|openalex)\.org/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ message: { items: [] }, results: [] }),
    }),
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await open(page, "scenario=reader&pdf=paper-ieee");
  const lines = page.locator('[data-page-number="1"] .mupdf-text-layer text');
  await expect
    .poll(() => lines.count(), { timeout: 30_000 })
    .toBeGreaterThan(8);
  // The middle of "[4]" in "inference attacks [4]".
  const point = await page.evaluate(() => {
    const t = [
      ...document.querySelectorAll(
        '[data-page-number="1"] .mupdf-text-layer text',
      ),
    ].find((x) =>
      (x.textContent ?? "").includes("inference attacks [4]"),
    ) as SVGTextElement;
    const i = (t.textContent ?? "").indexOf("[4]") + 1;
    const box = t.getExtentOfChar(i);
    const p = new DOMPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    ).matrixTransform(t.getScreenCTM() as DOMMatrix);
    return { x: p.x, y: p.y };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
    "Comprehensive privacy analysis of deep learning",
  );
});

test("a paper's table of contents, when it has one, goes to its sections", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=thesis-standard");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page.getByRole("button", { name: "Contents" }).click();
  await page.getByRole("button", { name: /^Introduction/ }).click();
  // Moved on, to the page the entry names.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (document.querySelector("[data-local-zoom-shortcuts]") as HTMLElement)
            ?.scrollTop ?? 0,
      ),
    )
    .toBeGreaterThan(1000);
  // A letter has none: no button.
  await page.goto("/e2e/harness.html?scenario=reader&pdf=letter-formal");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await expect(
    page.getByRole("button", { name: "Find in this paper" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Contents" })).toHaveCount(0);
});
