import { expect, type Page, test } from "@playwright/test";

type Pt = { x: number; y: number };

/** Strokes on a page of the notebook, as the store has them. */
const strokes = (page: Page, p = "p1") =>
  page.evaluate(
    (p) =>
      (
        window as unknown as {
          notebooks: {
            getState: () => { pages: Record<string, { strokes: unknown[] }> };
          };
        }
      ).notebooks.getState().pages[`nb-e2e.${p}`].strokes,
    p,
  ) as Promise<{ path: number[]; shape?: boolean }[]>;

async function draw(page: Page, points: Pt[], holdMs = 0) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const p of points.slice(1))
    await page.mouse.move(p.x, p.y, { steps: 3 });
  if (holdMs) await page.waitForTimeout(holdMs);
  await page.mouse.up();
}

async function firstPage(page: Page) {
  await page.setViewportSize({ width: 1032, height: 1100 });
  await page.goto("/e2e/harness.html?scenario=notebook&ipad");
  const box = (await page.locator('[data-nb-page="p1"]').boundingBox())!;
  return box;
}

test("notebook: a line written stays on its page, drawn there at once", async ({
  page,
}) => {
  const box = await firstPage(page);
  const pts: Pt[] = [];
  for (let i = 0; i <= 30; i++)
    pts.push({ x: box.x + 60 + i * 8, y: box.y + 120 + Math.sin(i / 3) * 20 });
  await draw(page, pts);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  // On the page's canvas (not only the live one).
  const inked = await page.evaluate(() => {
    const c = document.querySelector(
      '[data-nb-page="p1"] canvas',
    ) as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  expect(inked).toBeGreaterThan(100);
  await page.screenshot({ path: "test-results/notebook-line.png" });
});

test("notebook: drawn and held, a circle becomes one", async ({ page }) => {
  const box = await firstPage(page);
  const pts: Pt[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    pts.push({
      x: box.x + 250 + Math.cos(a) * 80 + Math.sin(i) * 2,
      y: box.y + 300 + Math.sin(a) * 70,
    });
  }
  await draw(page, pts, 800);
  const s = await strokes(page);
  expect(s).toHaveLength(1);
  expect(s[0].shape).toBe(true);
});

test("notebook: the eraser takes a line out; undo brings it back", async ({
  page,
}) => {
  const box = await firstPage(page);
  await draw(page, [
    { x: box.x + 60, y: box.y + 200 },
    { x: box.x + 300, y: box.y + 210 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  await page.getByRole("button", { name: "Eraser" }).click();
  await draw(page, [
    { x: box.x + 150, y: box.y + 170 },
    { x: box.x + 152, y: box.y + 240 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(0);
  // Undo is in the notebook's bar (not shown here): as it does.
  await page.evaluate(() =>
    (
      window as unknown as {
        notebooks: { getState: () => { undo: (id: string) => void } };
      }
    ).notebooks
      .getState()
      .undo("nb-e2e"),
  );
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
});

test("notebook: the lasso takes a line, and it's moved", async ({ page }) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await draw(page, [
    { x: box.x + 100, y: box.y + 100 },
    { x: box.x + 200, y: box.y + 110 },
  ]);
  await page.getByRole("button", { name: "Lasso" }).click();
  await draw(page, [
    { x: box.x + 80, y: box.y + 80 },
    { x: box.x + 230, y: box.y + 80 },
    { x: box.x + 230, y: box.y + 140 },
    { x: box.x + 80, y: box.y + 140 },
    { x: box.x + 80, y: box.y + 82 },
  ]);
  const sel = page.locator("[data-nb-ui].border-dashed");
  await expect(sel).toBeVisible();
  await page.screenshot({ path: "test-results/notebook-lasso.png" });
  const before = (await strokes(page))[0].path[0];
  const sb = (await sel.boundingBox())!;
  await draw(page, [
    { x: sb.x + sb.width / 2, y: sb.y + sb.height / 2 },
    { x: sb.x + sb.width / 2 + 100, y: sb.y + sb.height / 2 + 150 },
  ]);
  await expect
    .poll(async () => (await strokes(page))[0].path[0])
    .toBeGreaterThan(before + 50);
});

test("notebook: text tool adds a box that's typed in", async ({ page }) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Text" }).click();
  await page.mouse.click(box.x + 100, box.y + 400);
  await page.keyboard.type("Key idea: priors");
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const texts = await page.evaluate(
    () =>
      (
        window as unknown as {
          notebooks: {
            getState: () => {
              pages: Record<string, { texts: { text: string }[] }>;
            };
          };
        }
      ).notebooks.getState().pages["nb-e2e.p1"].texts,
  );
  expect(texts.map((t) => t.text)).toEqual(["Key idea: priors"]);
  await expect(page.getByText("Key idea: priors")).toBeVisible();
});

test("notebook: the part eraser cuts a line in two", async ({ page }) => {
  const box = await firstPage(page);
  await draw(page, [
    { x: box.x + 60, y: box.y + 200 },
    { x: box.x + 200, y: box.y + 205 },
    { x: box.x + 340, y: box.y + 210 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  await page.getByRole("button", { name: "Eraser" }).click();
  await page.getByRole("button", { name: "Part" }).click();
  await draw(page, [
    { x: box.x + 200, y: box.y + 160 },
    { x: box.x + 202, y: box.y + 250 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(2);
  const cut = (await strokes(page)) as unknown as { cut?: boolean[] }[];
  expect(cut[0].cut).toEqual([false, true]);
  expect(cut[1].cut).toEqual([true, false]);
});

test("Notebooks page: the shelf, a notebook opened across it, and back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/e2e/harness.html?scenario=notebooks&ipad");
  await expect(
    page.getByRole("heading", { name: "Notebooks", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Beside papers")).toBeVisible();
  await expect(page.getByText("2 pages")).toBeVisible();
  await page.screenshot({ path: "test-results/notebooks-shelf.png" });
  await page.getByRole("button", { name: /Thesis ideas/ }).click();
  await expect(page.locator('[data-nb-page="a"]')).toBeVisible();
  await page.screenshot({ path: "test-results/notebooks-open.png" });
  await page.getByRole("button", { name: "Notebooks" }).click();
  await expect(page.getByText("Beside papers")).toBeVisible();
  // A paper's notebook offers its paper.
  await page.getByRole("button", { name: /Attention is all you need/ }).click();
  await expect(page.getByRole("button", { name: "Open paper" })).toBeVisible();
});

test("notebook: writing at the foot of the last page adds the next", async ({
  page,
}) => {
  await firstPage(page);
  const last = page.locator('[data-nb-page="p2"]');
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  const y = box.y + box.height * 0.9;
  await draw(page, [
    { x: box.x + 80, y },
    { x: box.x + 240, y: y + 4 },
  ]);
  await expect(page.locator("[data-nb-page]")).toHaveCount(3);
});

test("notebook: two fingers tapped undo, three redo", async ({ page }) => {
  const box = await firstPage(page);
  await draw(page, [
    { x: box.x + 60, y: box.y + 200 },
    { x: box.x + 300, y: box.y + 210 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  const tapWith = (n: number) =>
    page.evaluate(
      ({ n, x, y }) => {
        const el = document.elementFromPoint(x, y) as Element;
        const touches = Array.from({ length: n }, (_, i) => ({
          identifier: i,
          target: el,
          clientX: x + i * 40,
          clientY: y,
          touchType: "direct",
        }));
        const fire = (type: string, now: object[], changed: object[]) => {
          const ev = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, "touches", { value: now });
          Object.defineProperty(ev, "changedTouches", { value: changed });
          el.dispatchEvent(ev);
        };
        fire("touchstart", touches, touches);
        fire("touchend", [], touches);
      },
      { n, x: box.x + 150, y: box.y + 400 },
    );
  await tapWith(2);
  await expect.poll(async () => (await strokes(page)).length).toBe(0);
  await tapWith(3);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
});

test("notebook: a tap of the pen leaves a dot", async ({ page }) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await page.mouse.click(box.x + 200, box.y + 300);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  const inked = await page.evaluate(() => {
    const c = document.querySelector(
      '[data-nb-page="p1"] canvas',
    ) as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
    return n;
  });
  expect(inked).toBeGreaterThan(12);
});
