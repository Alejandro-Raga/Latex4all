import { expect, test } from "@playwright/test";

test("library and vault side by side without a project", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    // The harness has no native side; anything else is a real error.
    if (!e.message.includes("no native side")) errors.push(e.message);
  });
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto("/e2e/harness.html?scenario=library");
  const bar = (name: string) =>
    page.locator("button[aria-pressed]").filter({ hasText: name });
  await expect(bar("Library")).toHaveAttribute("aria-pressed", "true");
  await expect(bar("Vault")).toHaveAttribute("aria-pressed", "true");
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/library-view.png` });
  }
  // Hide one side from the bar: the other fills the window, and it comes back.
  await bar("Vault").click();
  await expect(bar("Vault")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Swap sides" })).toHaveCount(0);
  // The last open side stays open.
  await bar("Library").click();
  await expect(bar("Library")).toHaveAttribute("aria-pressed", "true");
  await bar("Vault").click();
  await expect(bar("Vault")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Swap sides" }).click();
  // One above the other, and back.
  const group = page.locator("[data-panel-group-direction]").first();
  await expect(group).toHaveAttribute(
    "data-panel-group-direction",
    "horizontal",
  );
  await page.getByRole("button", { name: "One above the other" }).click();
  await expect(group).toHaveAttribute("data-panel-group-direction", "vertical");
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/library-stacked.png` });
  }
  await page.getByRole("button", { name: "Side by side" }).click();
  await expect(group).toHaveAttribute(
    "data-panel-group-direction",
    "horizontal",
  );
  expect(errors).toEqual([]);
});

test("the vault opens on the whole vault's map there", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/e2e/harness.html?scenario=library&vault=1");
  await expect(page.getByText("Whole vault")).toBeVisible();
  const map = page.locator("canvas").first();
  await expect(map).toBeVisible();
  await page.waitForTimeout(2500);
  if (process.env.SHOTS) {
    await map.screenshot({ path: `${process.env.SHOTS}/map-all.png` });
  }
  // One type alone (topics): the notes keep a usable size.
  const legend = page.getByRole("group", { name: "Groups on the map" });
  const chips = legend.getByRole("button");
  for (let i = 0; i < (await chips.count()); i++) {
    const chip = chips.nth(i);
    if (!/topic/i.test(await chip.innerText())) await chip.click();
  }
  await page.waitForTimeout(2500);
  if (process.env.SHOTS) {
    await map.screenshot({ path: `${process.env.SHOTS}/map-topics.png` });
  }
});

test("recently opened papers, at the top of the library", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "latex4all-bookmarks",
      JSON.stringify({
        state: {
          places: {},
          recent: [
            { itemKey: "AAAA1111", label: "Absorptive capacity", at: 2 },
            { itemKey: "BBBB2222", label: "The simple economics", at: 1 },
          ],
        },
        version: 0,
      }),
    );
  });
  await page.setViewportSize({ width: 1300, height: 820 });
  await page.goto("/e2e/harness.html?scenario=library");
  await expect(page.getByText("Recently opened")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Absorptive capacity" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "The simple economics" }),
  ).toBeVisible();
});

test("iPad, a paper across the screen: the vault beside it, the library over it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/e2e/harness.html?scenario=library&vault=1&ipad");
  const panes = page.locator(
    '[data-panel-id="reference"], [data-panel-id="vault"]',
  );
  await expect(panes).toHaveCount(2);
  // A paper read across the screen: the vault goes.
  await page.evaluate(() => (window as any).readerFull.setState({ on: true }));
  await expect(panes).toHaveCount(1);
  // The vault button: it slides in on the right, then takes its room.
  await page.evaluate(() => (window as any).panels.setState({ side: "note" }));
  const side = page.getByRole("complementary", { name: "Beside the paper" });
  await expect(side).toBeVisible();
  await expect(side.getByPlaceholder(/Search notes/)).toBeVisible();
  await expect
    .poll(async () => {
      const box = await side.boundingBox();
      const paper = await page
        .locator('[data-panel-id="reference"]')
        .boundingBox();
      return box && paper ? Math.round(paper.x + paper.width - box.x) : 999;
    })
    .toBeLessThanOrEqual(1);
  // Full screen stays on (the page isn't rebuilt).
  await page.waitForTimeout(400);
  expect(
    await page.evaluate(() => (window as any).readerFull.getState().on),
  ).toBe(true);
  // A second paper is picked in the library, slid over from the left.
  await side.getByRole("button", { name: "Open a second paper…" }).click();
  const library = page.getByRole("dialog", { name: "Library" });
  await expect(library).toContainText("Open beside");
  await expect.poll(async () => (await library.boundingBox())?.x).toBe(0);
  // Away with a tap on the shade.
  await page.getByRole("button", { name: "Close the library" }).click({
    position: { x: 600, y: 400 },
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).panels.getState().library))
    .toBe(false);
  // The paper closed: what was around it goes too.
  await page.evaluate(() => (window as any).readerFull.setState({ on: false }));
  await expect(side).toHaveCount(0, { timeout: 2000 });
  await expect(panes).toHaveCount(2);
});

test("iPad: swapped sides put the vault on the left, the library on the right", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "library-view-layout",
      JSON.stringify({
        reference: true,
        vault: true,
        swapped: true,
        stacked: false,
      }),
    ),
  );
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/e2e/harness.html?scenario=library&vault=1&ipad");
  await page.evaluate(() => (window as any).readerFull.setState({ on: true }));
  await page.evaluate(() =>
    (window as any).panels.setState({ side: "note", library: true }),
  );
  const side = page.getByRole("complementary", { name: "Beside the paper" });
  await expect.poll(async () => (await side.boundingBox())?.x).toBe(0);
  const library = page.getByRole("dialog", { name: "Library" });
  await expect
    .poll(async () => {
      const b = await library.boundingBox();
      return b ? Math.round(b.x + b.width) : 0;
    })
    .toBe(1180);
});

test("iPad: a second paper beside the first, the one in use marked", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/e2e/harness.html?scenario=library&vault=1&ipad&zotero=1");
  await page.evaluate(() => (window as any).readerFull.setState({ on: true }));
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).oneZoteroPaper());
  await page.evaluate(() =>
    (window as any).panels.setState({
      side: "paper",
      second: { itemKey: "SECOND01", label: "The second paper" },
      active: "second",
    }),
  );
  const side = page.getByRole("complementary", { name: "Beside the paper" });
  // Its pages, read as the first paper's are.
  await expect(side.locator(".mupdf-text-layer text").first()).toBeAttached({
    timeout: 30_000,
  });
  await expect(
    side.getByRole("button", { name: "Second paper", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // Closed: the note again.
  await side.getByRole("button", { name: "Close the second paper" }).click();
  await expect(side.getByPlaceholder(/Search notes/)).toBeVisible();
});
