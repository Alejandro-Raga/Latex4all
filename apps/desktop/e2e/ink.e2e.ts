import { expect, test, type Page } from "@playwright/test";

/** A Pencil stroke through points, as iPadOS reports one (touches). */
async function pencilPath(page: Page, points: { x: number; y: number }[]) {
  await page.evaluate(async (points) => {
    const el = document.elementFromPoint(points[0].x, points[0].y) as Element;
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
    fire("touchstart", touchAt(points[0].x, points[0].y), true);
    for (const p of points.slice(1)) {
      fire("touchmove", touchAt(p.x, p.y), true);
      await new Promise((r) => requestAnimationFrame(r));
    }
    const end = points[points.length - 1];
    fire("touchend", touchAt(end.x, end.y), false);
  }, points);
}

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

test("iPad: the highlighter along text highlights its words, as a selection does", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page
    .getByRole("button", { name: "Draw with the Apple Pencil" })
    .click();
  await page.getByRole("button", { name: "Highlighter" }).click();
  // From the middle of "inference" to the middle of "attacks".
  const ends = await page.evaluate(() => {
    const t = [
      ...document.querySelectorAll(
        '[data-page-number="1"] .mupdf-text-layer text',
      ),
    ].find((x) =>
      (x.textContent ?? "").includes("inference attacks"),
    ) as SVGTextElement;
    const text = t.textContent ?? "";
    const edges = (t.dataset.chars ?? "")
      .split(",")
      .map((p) => p.split(" ").map(Number));
    const y = Number(t.dataset.top) + Number(t.dataset.height) / 2;
    const m = (t.ownerSVGElement as SVGSVGElement).getScreenCTM() as DOMMatrix;
    const at = (i: number) => {
      const p = new DOMPoint(
        (edges[i][0] + edges[i][1]) / 2,
        y,
      ).matrixTransform(m);
      return { x: p.x, y: p.y };
    };
    const a = text.indexOf("inference");
    return { from: at(a + 4), to: at(text.indexOf("attacks") + 3) };
  });
  await pencil(page, ends.from, ends.to);
  // A highlight of the whole words, not a drawing.
  await expect(
    page.locator(".mupdf-annotation-highlight").first(),
  ).toBeAttached();
  await expect(page.locator(".mupdf-annotation-ink path")).toHaveCount(0);
  const saved = await page.evaluate(
    () => [...document.querySelectorAll(".mupdf-annotation-highlight")].length,
  );
  expect(saved).toBeGreaterThan(0);
  // Over the margin, with no text under it: a drawing still.
  const box = (await page.locator('[data-page-number="1"]').boundingBox())!;
  await pencil(
    page,
    { x: box.x + 8, y: box.y + 400 },
    { x: box.x + 10, y: box.y + 480 },
  );
  await expect(page.locator(".mupdf-annotation-ink path")).toHaveCount(1);
});

/** Where the middle of a letter of a line is, on screen. */
async function letter(page: Page, needle: string, plus: number) {
  return page.evaluate(
    ([needle, plus]) => {
      const t = [
        ...document.querySelectorAll(
          '[data-page-number="1"] .mupdf-text-layer text',
        ),
      ].find((x) =>
        (x.textContent ?? "").includes(needle as string),
      ) as SVGTextElement;
      const i =
        (t.textContent ?? "").indexOf(needle as string) + (plus as number);
      const [a, b] = (t.dataset.chars ?? "")
        .split(",")
        [i].split(" ")
        .map(Number);
      const y = Number(t.dataset.top) + Number(t.dataset.height) / 2;
      const p = new DOMPoint((a + b) / 2, y).matrixTransform(
        (t.ownerSVGElement as SVGSVGElement).getScreenCTM() as DOMMatrix,
      );
      return { x: p.x, y: p.y };
    },
    [needle, plus] as const,
  );
}

test("iPad: the highlighter over two lines, a stroke each, is one highlight", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page
    .getByRole("button", { name: "Draw with the Apple Pencil" })
    .click();
  await page.getByRole("button", { name: "Highlighter" }).click();
  // "model updates can still leak sensitive" / "information through".
  await pencil(
    page,
    await letter(page, "model updates", 1),
    await letter(page, "leak sensitive", 12),
  );
  await pencil(
    page,
    await letter(page, "information through", 1),
    await letter(page, "information through", 16),
  );
  const keys = await page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll(".mupdf-highlight-marks path")].map((p) =>
        p.getAttribute("data-annotation"),
      ),
    ),
  ]);
  expect(keys).toHaveLength(1);
  await expect(page.locator(".mupdf-highlight-marks path")).toHaveCount(2);
});

test("iPad: the highlighter drawn round a figure keeps that area, ready for a note", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page
    .getByRole("button", { name: "Draw with the Apple Pencil" })
    .click();
  await page.getByRole("button", { name: "Highlighter" }).click();
  const box = (await page.locator('[data-page-number="1"]').boundingBox())!;
  // A rough oval round part of the page, ending near where it began.
  const cx = box.x + 300;
  const cy = box.y + 500;
  const loop = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 38) * Math.PI * 2;
    return { x: cx + Math.cos(a) * 160, y: cy + Math.sin(a) * 70 };
  });
  await pencilPath(page, loop);
  await expect(page.locator(".mupdf-annotation-area")).toHaveCount(1);
  await expect(page.locator(".mupdf-annotation-ink path")).toHaveCount(0);
  // Its menu, as a highlight's: Add to note there.
  await expect(
    page.getByRole("button", { name: "Add to note…" }),
  ).toBeVisible();
});

test("iPad: pinching in, the pages in view are drawn sharper before the fingers lift", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page.waitForTimeout(500);
  const box = (await page.locator('[data-page-number="1"]').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + 200;
  const fire = (type: string, spread: number, down: boolean) =>
    page.evaluate(
      ({ type, cx, cy, spread, down }) => {
        const el = document.elementFromPoint(cx, cy) as Element;
        const touches = [-1, 1].map((d, i) => ({
          identifier: i,
          target: el,
          clientX: cx + d * spread,
          clientY: cy,
        }));
        // As a TouchList is read (item()).
        const list = (items: object[]) =>
          Object.assign([...items], { item: (i: number) => items[i] ?? null });
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "touches", {
          value: list(down ? touches : []),
        });
        Object.defineProperty(ev, "changedTouches", { value: list(touches) });
        el.dispatchEvent(ev);
      },
      { type, cx, cy, spread, down },
    );
  await fire("touchstart", 60, true);
  for (let s = 66; s <= 96; s += 6) {
    await fire("touchmove", s, true);
    await page.waitForTimeout(60);
  }
  // Still pinching: the part in view drawn sharper, over the page.
  const detail = () =>
    page.evaluate(() => {
      const c = document.querySelector(
        '[data-page-number="1"] canvas.absolute',
      ) as HTMLCanvasElement | null;
      if (!c || c.style.display === "none") return 0;
      // Its sharpness: device pixels a CSS pixel of the page (unstretched).
      return c.width / c.getBoundingClientRect().width;
    });
  await expect.poll(detail, { timeout: 4000 }).toBeGreaterThan(0);
  await fire("touchend", 96, false);
  // Let go: no stretch left on the pages.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (document.querySelector(".mupdf-page")?.parentElement as HTMLElement)
            .style.transform,
      ),
    )
    .toBe("");
});

test("pages drawn by area: white paper, dark text", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  await page.waitForTimeout(500);
  const stats = await page.evaluate(() => {
    const c = document.querySelector(
      '[data-page-number="1"] canvas',
    ) as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    let opaque = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 255) opaque++;
      if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] < 80) dark++;
    }
    return {
      corner: [d[0], d[1], d[2], d[3]],
      dark: dark / (d.length / 4),
      opaque: opaque / (d.length / 4),
    };
  });
  expect(stats.corner).toEqual([255, 255, 255, 255]);
  expect(stats.opaque).toBe(1);
  expect(stats.dark).toBeGreaterThan(0.005);
});
