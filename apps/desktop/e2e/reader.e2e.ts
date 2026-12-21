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
  // Its entry from the paper's references, in a bubble; Add to read there.
  const bubble = page.getByRole("dialog", { name: "Reference" });
  await expect(bubble).toContainText(
    "Comprehensive privacy analysis of deep learning",
  );
  await bubble.getByRole("button", { name: "Add to read" }).click();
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

test("iPad: a word held is selected whole, a citation tapped near shows its reference", async ({
  page,
}) => {
  await page.route(/api\.(crossref|openalex)\.org/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ message: { items: [] }, results: [] }),
    }),
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await open(page, "scenario=reader&pdf=paper-ieee&ipad");
  const lines = page.locator('[data-page-number="1"] .mupdf-text-layer text');
  await expect
    .poll(() => lines.count(), { timeout: 30_000 })
    .toBeGreaterThan(8);
  // Where a letter of a line is printed, on screen.
  const where = (needle: string, plus: number) =>
    page.evaluate(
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
  // A finger held on the middle of "inference" and let go: the whole word.
  const held = await where("inference attacks [4]", 4);
  await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y) as Element;
    const touch = {
      identifier: 1,
      target: el,
      clientX: x,
      clientY: y,
      force: 0,
    };
    const fire = (type: string, on: object[]) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      for (const k of ["touches", "targetTouches"])
        Object.defineProperty(ev, k, { value: on });
      Object.defineProperty(ev, "changedTouches", { value: [touch] });
      el.dispatchEvent(ev);
    };
    fire("touchstart", [touch]);
    (window as any).liftTouch = () => fire("touchend", []);
  }, held);
  await page.waitForTimeout(450);
  await page.evaluate(() => (window as any).liftTouch());
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.getSelection();
        if (!s?.rangeCount) return "";
        const r = s.getRangeAt(0);
        return (r.startContainer as Text).data.slice(
          r.startOffset,
          r.endOffset,
        );
      }),
    )
    .toBe("inference");
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  // A tap a little below "[4]" and to its side: still the citation.
  const cite = await where("inference attacks [4]", 19);
  await page.mouse.click(cite.x + 4, cite.y + 9);
  await page
    .getByRole("dialog", { name: "Reference" })
    .getByRole("button", { name: "Add to read" })
    .click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
    "Comprehensive privacy analysis of deep learning",
  );
  // Its note isn't typed into unasked: no keyboard on the iPad.
  await expect(page.getByPlaceholder(/Their measure of/)).not.toBeFocused();
});

test("iPad: a finger's tap on a citation's link shows the bubble and stays put", async ({
  page,
}) => {
  await page.route(/api\.(crossref|openalex)\.org/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ message: { items: [] }, results: [] }),
    }),
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await open(page, "scenario=reader&pdf=paper-ieee&ipad");
  const lines = page.locator('[data-page-number="1"] .mupdf-text-layer text');
  await expect
    .poll(() => lines.count(), { timeout: 30_000 })
    .toBeGreaterThan(8);
  const scrolled = await page.evaluate(async () => {
    const t = [
      ...document.querySelectorAll(
        '[data-page-number="1"] .mupdf-text-layer text',
      ),
    ].find((x) =>
      (x.textContent ?? "").includes("inference attacks [4]"),
    ) as SVGTextElement;
    const i = (t.textContent ?? "").indexOf("[4]") + 1;
    const [a, b] = (t.dataset.chars ?? "").split(",")[i].split(" ").map(Number);
    const y0 = Number(t.dataset.top) + Number(t.dataset.height) / 2;
    const p = new DOMPoint((a + b) / 2, y0).matrixTransform(
      (t.ownerSVGElement as SVGSVGElement).getScreenCTM() as DOMMatrix,
    );
    const el = document.elementFromPoint(p.x, p.y) as Element;
    const scroller = el.closest(".overflow-auto") as HTMLElement;
    const before = scroller.scrollTop;
    const touch = { identifier: 1, target: el, clientX: p.x, clientY: p.y };
    const fire = (type: string, on: object[]) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "touches", { value: on });
      Object.defineProperty(ev, "targetTouches", { value: on });
      Object.defineProperty(ev, "changedTouches", { value: [touch] });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    fire("touchstart", [touch]);
    const cancelled = fire("touchend", []);
    await new Promise((r) => setTimeout(r, 300));
    return { cancelled, moved: scroller.scrollTop - before };
  });
  expect(scrolled.cancelled).toBe(true);
  expect(scrolled.moved).toBe(0);
  await expect(page.getByRole("dialog", { name: "Reference" })).toContainText(
    "Comprehensive privacy analysis of deep learning",
  );
});

test("Background: the light around the pages, darker or lighter", async ({
  page,
}) => {
  await page.goto("/e2e/harness.html?scenario=reader");
  await page.waitForSelector(".mupdf-text-layer text", { timeout: 20000 });
  const around = () =>
    page.evaluate(
      () =>
        getComputedStyle(
          document.querySelector("[data-local-zoom-shortcuts]") as HTMLElement,
        ).backgroundColor,
    );
  const before = await around();
  await page.getByRole("button", { name: "Page colors" }).click();
  const slider = page.getByRole("slider").nth(2);
  await slider.fill("0.5");
  await expect.poll(around).not.toBe(before);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect.poll(around).toBe(before);
});

test("iPad: the progress line goes where it's touched, without dragging", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  const line = page.getByRole("slider", { name: "Page" });
  await expect(line).toBeVisible({ timeout: 30_000 });
  await expect(line).toHaveAttribute("aria-valuemax", "3");
  const box = await line.boundingBox();
  if (!box) throw new Error("no line");
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/reader-progress.png` });
  }
  // A tap at its end: the last page.
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await expect(line).toHaveAttribute("aria-valuenow", "3");
});

test("iPad, pages turned: two fingers zoom in, one moves about, pinched out it fits", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 1024 });
  await page.goto("/e2e/harness.html?scenario=reader&pdf=paper-ieee&ipad");
  await page
    .getByRole("button", { name: "Page colors" })
    .click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Pages", exact: true }).click();
  await page.keyboard.press("Escape");
  const stage = page.locator(".touch-none.overflow-hidden").first();
  await expect(stage).toBeVisible();
  const zoomOf = () =>
    stage.evaluate(
      (el) => (el.firstElementChild as HTMLElement).style.transform,
    );
  // Fingers as pointers: ids, positions, down / move / up.
  const touch = (type: string, id: number, x: number, y: number) =>
    stage.evaluate(
      (el, [type, id, x, y]) =>
        el.dispatchEvent(
          new PointerEvent(type as string, {
            pointerId: id as number,
            pointerType: "touch",
            clientX: x as number,
            clientY: y as number,
            bubbles: true,
            isPrimary: id === 1,
          }),
        ),
      [type, id, x, y],
    );
  await touch("pointerdown", 1, 600, 500);
  await touch("pointerdown", 2, 700, 500);
  for (let i = 1; i <= 10; i++) {
    await touch("pointermove", 1, 600 - i * 15, 500);
    await touch("pointermove", 2, 700 + i * 15, 500);
  }
  await touch("pointerup", 1, 450, 500);
  await touch("pointerup", 2, 850, 500);
  // 100 px apart to 400: four times as large.
  await expect.poll(zoomOf).toContain("scale(4)");
  // One finger moves it about.
  const before = await zoomOf();
  await touch("pointerdown", 1, 600, 500);
  await touch("pointermove", 1, 640, 520);
  await touch("pointerup", 1, 640, 520);
  expect(await zoomOf()).not.toBe(before);
  // Pinched back out: fitted.
  await touch("pointerdown", 1, 400, 500);
  await touch("pointerdown", 2, 800, 500);
  await touch("pointermove", 1, 590, 500);
  await touch("pointermove", 2, 610, 500);
  await touch("pointerup", 1, 590, 500);
  await touch("pointerup", 2, 610, 500);
  await expect.poll(zoomOf).toBe("");
});
