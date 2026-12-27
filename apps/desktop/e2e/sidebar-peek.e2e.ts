import { expect, open, test } from "./fixtures";

const folded = () =>
  localStorage.setItem(
    "latex4all-panes",
    JSON.stringify({ code: true, pdf: true, sidebarFolded: true }),
  );

test("folded, the files open over the editor without moving it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(folded);
  await open(page, "scenario=workspace");
  const editor = page.locator(".cm-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  const before = await editor.boundingBox();
  const files = page.getByRole("complementary", { name: "Project files" });
  await expect(files).toHaveCount(0);

  const show = page.getByRole("button", { name: "Show files" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await show.click();
  await expect(files).toBeVisible();
  await expect(show).toHaveAttribute("aria-expanded", "true");
  await expect(files.getByText("refs.bib")).toBeVisible();
  await expect(files.getByText("Outline", { exact: true })).toBeVisible();
  // Over the editor: the editor keeps its place and size.
  expect(await editor.boundingBox()).toEqual(before);
  // No empty band over the top bar: its header sits in the top bar's row.
  const mid = async (l: ReturnType<typeof page.locator>) => {
    const b = await l.boundingBox();
    return b ? b.y + b.height / 2 : Number.NaN;
  };
  const header = files.getByRole("button", { name: "Rename project folder" });
  const share = page.getByRole("button", { name: /^Share/ }).first();
  expect(Math.abs((await mid(header)) - (await mid(share)))).toBeLessThan(6);
  await page.screenshot({ path: "test-results/sidebar-peek.png" });

  // A file picked: open, and the files out of the way again.
  await files.getByText("refs.bib").click();
  await expect(files).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (
            await import("/src/stores/document-store.ts")
          ).useDocumentStore.getState().activeFileId,
      ),
    )
    .toBe("refs.bib");

  // Esc closes it; so does a click in the editor; the rail button toggles.
  await show.click();
  await expect(files).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(files).toHaveCount(0);
  await show.click();
  // Where the editor shows past it.
  await editor.click({
    position: { x: (before?.width ?? 400) - 40, y: 120 },
  });
  await expect(files).toHaveCount(0);
  await show.click();
  await show.click();
  await expect(files).toHaveCount(0);

  // A menu it opens doesn't close it.
  await show.click();
  await files.getByRole("button", { name: "Add" }).click();
  await expect(
    page.getByRole("menuitem", { name: "New folder" }),
  ).toBeVisible();
  await expect(files).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(files).toBeVisible();

  // Reopened with another file active: the app hasn't moved (the page
  // itself never scrolls).
  expect(await page.evaluate(() => document.body.scrollTop)).toBe(0);
  const pinBox = await files
    .getByRole("button", { name: "Dock sidebar" })
    .boundingBox();
  expect(pinBox?.y ?? -1).toBeGreaterThan(0);

  // The pin: docked beside the editor, which makes room for it.
  await files.getByRole("button", { name: "Dock sidebar" }).click();
  await expect(files).toHaveCount(0);
  await expect(page.locator("[data-sidebar-files]")).toBeVisible();
  await expect
    .poll(async () => (await editor.boundingBox())?.x ?? 0)
    .toBeGreaterThan((before?.x ?? 0) + 100);
});

test("docked, the sidebar is where it was, with no flyout", async ({
  page,
}) => {
  await open(page, "scenario=workspace");
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-sidebar-files]")).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Project files" }),
  ).toHaveCount(0);
});
