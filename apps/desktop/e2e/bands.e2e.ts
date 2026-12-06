import { THEME_IDS } from "../src/lib/app-themes";
import { expect, test } from "./fixtures";

// The bars down the editor's column (the window's top bar, the header row,
// the formatting ribbon) must each read apart from the next, in every theme,
// with the Gradient background or without (from reports: they "blend").
// Colors are measured on screen, where the wash and tints have been drawn.

/** How far apart two colors look: OKLab distance, ×100 (2 is just seen). */
function apart(a: number[], b: number[]) {
  const lab = (rgb: number[]) => {
    const [r, g, b2] = rgb.map((c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(
      0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b2,
    );
    const m = Math.cbrt(
      0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b2,
    );
    const s = Math.cbrt(
      0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b2,
    );
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [p, q] = [lab(a), lab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

for (const background of ["plain", "gradient"]) {
  test(`the top bar, header and ribbon stand apart (${background})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1300, height: 300 });
    const low: string[] = [];
    for (const theme of THEME_IDS) {
      await page.goto(`/e2e/harness.html?scenario=workspace&theme=${theme}`);
      await page.waitForSelector(".tool-row");
      await page.evaluate((b) => {
        document.documentElement.dataset.background = b;
      }, background);
      await page.waitForTimeout(300);
      // A strip across the editor's column in each band: [x0, x1, y].
      const strips = await page.evaluate(() => {
        const box = (sel: string) =>
          (document.querySelector(sel) as Element).getBoundingClientRect();
        const bar = box(".app-titlebar");
        const tool = box(".tool-row");
        const [a, b] = [tool.left + 2, tool.right - 2];
        return {
          bar: [a, b, bar.top + bar.height / 2],
          header: [a, b, (bar.bottom + tool.top) / 2],
          tool: [a, b, tool.top + 3],
        };
      });
      const png = (await page.screenshot()).toString("base64");
      // Each strip's median color, so icons and text don't count.
      const c = await page.evaluate(
        async ({ png, strips }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${png}`;
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = img.width;
          canvas.height = img.height;
          const g = canvas.getContext("2d") as CanvasRenderingContext2D;
          g.drawImage(img, 0, 0);
          const k = img.width / window.innerWidth;
          const out: Record<string, number[]> = {};
          for (const [name, [x0, x1, y]] of Object.entries(strips)) {
            const d = g.getImageData(
              Math.floor(x0 * k),
              Math.floor(y * k),
              Math.floor((x1 - x0) * k),
              1,
            ).data;
            out[name] = [0, 1, 2].map((o) => {
              const v: number[] = [];
              for (let i = o; i < d.length; i += 4) v.push(d[i]);
              v.sort((p, q) => p - q);
              return v[v.length >> 1];
            });
          }
          return out;
        },
        { png, strips },
      );
      const barHeader = apart(c.bar, c.header);
      const headerTool = apart(c.header, c.tool);
      if (barHeader < 4.5 || headerTool < 3)
        low.push(
          `${theme}: bar|header ${barHeader.toFixed(1)}, header|ribbon ${headerTool.toFixed(1)}`,
        );
    }
    expect(low).toEqual([]);
  });
}
