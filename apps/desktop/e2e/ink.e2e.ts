import { expect, test, type Page } from "@playwright/test";

/** A Pencil stroke across a page, as iPadOS reports one (touches). */
async function pencil(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.evaluate(
    async ({ from, to }) => {
      const el = document.elementFromPoint(from.x, from.y) as Element;
      const touchAt = (x: number, y: number) => ({
        identifier: 7,
        target: el,
        clientX: x,
        clientY: y,
        force: 0.5,
        touchType: "stylus",
      });
      const fire = (type: string, t: object, down: boolean) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "touches", { value: down ? [t] : [] });
        Object.defineProperty(ev, "targetTouches", { value: down ? [t] : [] });
        Object.defineProperty(ev, "changedTouches", { value: [t] });
        el.dispatchEvent(ev);
      };
      fire("touchstart", touchAt(from.x, from.y), true);
      for (let i = 1; i <= 12; i++) {
        const x = from.x + ((to.x - from.x) * i) / 12;
        const y = from.y + ((to.y - from.y) * i) / 12;
        fire("touchmove", touchAt(x, y), true);
        await new Promise((r) => requestAnimationFrame(r));
      }
      fire("touchend", touchAt(to.x, to.y), false);
    },
    { from, to },
  );
}

test("iPad: a drawing still being saved to Zotero can be erased at once", async ({
  page,
}) => {
  const deleted: string[] = [];
  await page.route(/api\.zotero\.org/, async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      // Zotero slow to answer, as it can be.
      await new Promise((r) => setTimeout(r, 2500));
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ successful: { "0": { key: "INK00001" } } }),
      });
    }
    if (req.method() === "DELETE") {
      deleted.push(req.url());
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({
      contentType: "application/json",
      headers: { "Last-Modified-Version": "5" },
      body: JSON.stringify({
        key: "INK00001",
        version: 5,
        data: { version: 5 },
      }),
    });
  });
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(
    "/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad&zoteroPaper=1",
  );
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page
    .getByRole("button", { name: "Draw with the Apple Pencil" })
    .click();
  const box = (await page.locator('[data-page-number="1"]').boundingBox())!;
  const from = { x: box.x + 200, y: box.y + 300 };
  const to = { x: box.x + 420, y: box.y + 320 };
  await pencil(page, from, to);
  const strokes = page.locator(".mupdf-annotation-ink path");
  await expect(strokes).toHaveCount(1);
  // The eraser at once, and across the line while Zotero is still saving it.
  await page.getByRole("button", { name: "Eraser" }).click();
  await pencil(
    page,
    { x: from.x + 100, y: from.y - 30 },
    { x: from.x + 110, y: to.y + 30 },
  );
  await expect(strokes).toHaveCount(0, { timeout: 1000 });
  // Once Zotero has it, it's deleted there too.
  await expect.poll(() => deleted.length, { timeout: 8000 }).toBe(1);
  expect(deleted[0]).toContain("INK00001");
});
