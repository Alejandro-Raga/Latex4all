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

test("notebook: a scribble over a word scratches it out; on empty paper it stays", async ({
  page,
}) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  // A "word": three little strokes.
  for (let k = 0; k < 3; k++) {
    const x = box.x + 100 + k * 22;
    await draw(page, [
      { x, y: box.y + 200 },
      { x: x + 6, y: box.y + 188 },
      { x: x + 12, y: box.y + 200 },
      { x: x + 18, y: box.y + 188 },
    ]);
  }
  await expect.poll(async () => (await strokes(page)).length).toBe(3);
  const zigzag = (x0: number, y0: number) => {
    const pts: Pt[] = [];
    for (let k = 0; k < 8; k++)
      pts.push({ x: x0 + (k % 2 ? 80 : 0), y: y0 + k * 2 });
    return pts;
  };
  await draw(page, zigzag(box.x + 92, box.y + 186));
  await expect.poll(async () => (await strokes(page)).length).toBe(0);
  // The same scribble on empty paper: ink.
  await draw(page, zigzag(box.x + 100, box.y + 400));
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
});

test("notebook: the app theme's paper takes the theme's background", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1032, height: 1100 });
  await page.goto("/e2e/harness.html?scenario=notebook&ipad&tone=theme");
  await page.waitForSelector('[data-nb-page="p1"]');
  const colors = await page.evaluate(() => {
    const el = document.querySelector('[data-nb-page="p1"]') as HTMLElement;
    const c = document.createElement("canvas").getContext("2d")!;
    c.fillStyle = getComputedStyle(document.documentElement)
      .getPropertyValue("--background")
      .trim();
    c.fillRect(0, 0, 1, 1);
    const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    return [getComputedStyle(el).backgroundColor, `rgb(${r}, ${g}, ${b})`];
  });
  // Both the same color (the page's resolved through a canvas).
  const rgb = (c: string) =>
    c
      .match(/[\d.]+/g)
      ?.slice(0, 3)
      .map(Number) ?? [];
  const [a, b] = colors.map(rgb);
  expect(a.length).toBe(3);
  for (let i = 0; i < 3; i++)
    expect(Math.abs(a[i] - (b[i] ?? -99))).toBeLessThan(3);
});

/** The Pencil, as iPadOS sends it: touch events, and pointer events or not. */
async function pencilTap(
  page: Page,
  at: Pt,
  how: { pointer: "none" | "before" | "after"; to?: Pt },
) {
  await page.evaluate(
    async ({ at, how }) => {
      const el = document.elementFromPoint(at.x, at.y) as Element;
      const to = how.to ?? at;
      const touch = (p: { x: number; y: number }) => ({
        identifier: 3,
        target: el,
        clientX: p.x,
        clientY: p.y,
        force: 0.4,
        touchType: "stylus",
      });
      const fireTouch = (
        type: string,
        p: { x: number; y: number },
        down: boolean,
      ) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "touches", { value: down ? [touch(p)] : [] });
        Object.defineProperty(ev, "changedTouches", { value: [touch(p)] });
        el.dispatchEvent(ev);
      };
      const firePointer = (type: string, p: { x: number; y: number }) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 9,
            pointerType: "pen",
            clientX: p.x,
            clientY: p.y,
            pressure: 0.4,
            buttons: type === "pointerup" ? 0 : 1,
          }),
        );
      if (how.pointer === "before") firePointer("pointerdown", at);
      fireTouch("touchstart", at, true);
      if (how.pointer === "after") firePointer("pointerdown", at);
      if (how.to) {
        await new Promise((r) => setTimeout(r, 40));
        for (let i = 1; i <= 8; i++) {
          const p = {
            x: at.x + ((to.x - at.x) * i) / 8,
            y: at.y + ((to.y - at.y) * i) / 8,
          };
          if (how.pointer !== "none") firePointer("pointermove", p);
          fireTouch("touchmove", p, true);
        }
      }
      if (how.pointer !== "none") firePointer("pointerup", to);
      fireTouch("touchend", to, false);
      await new Promise((r) => setTimeout(r, 50));
    },
    { at, how },
  );
}

test("notebook: a Pencil tap with no pointer events is a dot; strokes get no extra dot", async ({
  page,
}) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await pencilTap(
    page,
    { x: box.x + 150, y: box.y + 150 },
    { pointer: "none" },
  );
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  for (const order of ["before", "after"] as const) {
    await pencilTap(
      page,
      { x: box.x + 100, y: box.y + 300 },
      { pointer: order, to: { x: box.x + 250, y: box.y + 320 } },
    );
  }
  await expect.poll(async () => (await strokes(page)).length).toBe(3);
  const s = await strokes(page);
  expect(s[1].path.length).toBeGreaterThan(4);
  expect(s[2].path.length).toBeGreaterThan(4);
});

test("notebook: a Pencil stroke with no pointer events is drawn from its touches", async ({
  page,
}) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await pencilTap(
    page,
    { x: box.x + 120, y: box.y + 220 },
    { pointer: "none", to: { x: box.x + 220, y: box.y + 260 } },
  );
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  expect((await strokes(page))[0].path.length).toBeGreaterThan(8);
});

test("notebook: a line held to snap, then swung round its start", async ({
  page,
}) => {
  const box = await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const start = { x: box.x + 100, y: box.y + 200 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 150, start.y + 3, { steps: 12 });
  await page.waitForTimeout(800);
  // Snapped: swung down and out, the start kept.
  await page.mouse.move(start.x + 40, start.y + 200, { steps: 10 });
  await page.mouse.up();
  const s = (await strokes(page))[0];
  expect(s.shape).toBe(true);
  const [ex, ey] = s.path.slice(-2);
  const [sx, sy] = s.path.slice(0, 2);
  // The end where the Pencil was let go (page units ≈ screen ÷ scale).
  expect(ey - sy).toBeGreaterThan(ex - sx);
});

test("notebook: the pane resized, the page fills it without moving sideways", async ({
  page,
}) => {
  await firstPage(page);
  for (const w of [380, 700]) {
    await page.evaluate((w) => {
      (document.getElementById("nb-pane") as HTMLElement).style.width =
        `${w}px`;
    }, w);
    // During (before it settles) and after.
    for (const wait of [40, 400]) {
      await page.waitForTimeout(wait);
      const [pane, sheet] = await page.evaluate(() => [
        (document.getElementById("nb-pane") as HTMLElement)
          .getBoundingClientRect()
          .toJSON(),
        (document.querySelector('[data-nb-page="p1"]') as HTMLElement)
          .getBoundingClientRect()
          .toJSON(),
      ]);
      expect(sheet.left - pane.left).toBeGreaterThan(4);
      expect(sheet.left - pane.left).toBeLessThan(40);
      expect(pane.right - sheet.right).toBeGreaterThan(-2);
      expect(pane.right - sheet.right).toBeLessThan(40);
    }
  }
});

test("notebook: your own color stays in its swatch after a set one is picked", async ({
  page,
}) => {
  await firstPage(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  // Your color, from the system's picker.
  await page.evaluate(() => {
    const input = document.querySelector(
      'input[type="color"]',
    ) as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    set?.call(input, "#ff7a00");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // A set one picked: yours kept in its swatch.
  await page.getByRole("button", { name: "Color #2e6fd8" }).click();
  const swatch = () =>
    page.evaluate(
      () =>
        (
          document.querySelector('input[type="color"]')
            ?.previousElementSibling as HTMLElement
        ).style.background,
    );
  expect(await swatch()).toContain("255, 122, 0");
  // One tap brings it back.
  await page.locator('input[type="color"]').click();
  const choice = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("notebook-ink-choice") ?? "{}"),
  );
  expect(choice.color.pen).toBe("#ff7a00");
});

test("notebook on a computer: the mouse writes, ⌘Z and ⌘⇧Z undo and redo, ⌘ with the wheel zooms", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1032, height: 1100 });
  await page.goto("/e2e/harness.html?scenario=notebook");
  const box = (await page.locator('[data-nb-page="p1"]').boundingBox())!;
  await draw(page, [
    { x: box.x + 60, y: box.y + 200 },
    { x: box.x + 200, y: box.y + 230 },
    { x: box.x + 300, y: box.y + 210 },
  ]);
  await expect.poll(async () => (await strokes(page)).length).toBe(1);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await strokes(page)).length).toBe(0);
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(async () => (await strokes(page)).length).toBe(1);

  await page.mouse.move(box.x + 150, box.y + 150);
  await page.keyboard.down("Meta");
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -40);
  await page.keyboard.up("Meta");
  await expect
    .poll(
      async () =>
        (await page.locator('[data-nb-page="p1"]').boundingBox())!.width,
    )
    .toBeGreaterThan(box.width * 1.2);
  // The line is still there, at the new size.
  expect(await strokes(page)).toHaveLength(1);
});
