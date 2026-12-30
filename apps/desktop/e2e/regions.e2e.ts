import { APP_THEMES } from "../src/lib/app-themes";
import { expect, open, test } from "./fixtures";

// The window's columns and areas must each read apart from the ones beside
// them, in every theme, with the Gradient background or without, textures
// on: the rails from the sidebars, the sidebars from the page and from their
// own header rows, the rail on the right from the panel it sits by (from a
// review: some "merged into empty areas"), and each rail's selected button
// from the rail. Measured on screen, a patch of
// each area clear of text, as its median color.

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

/** Neighbours that must stand apart, and by how much at least. */
const PAIRS: [string, string, number][] = [
  ["rail", "sidebar", 1.8],
  ["sidebar", "editor", 1.8],
  ["sidebarHeader", "sidebar", 1.6],
  ["dock", "dockRail", 1.8],
  ["editor", "tools", 1.8],
  // The selected button on each rail (from a report: on the light themes
  // its highlight was the rail's own color).
  ["railActive", "rail", 4],
  ["dockActive", "dockRail", 4],
];

for (const background of ["flat", "gradient"]) {
  test(`columns and areas stand apart (${background})`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1300, height: 820 });
    const low: string[] = [];
    for (const theme of APP_THEMES) {
      await open(page, `scenario=workspace&theme=${theme.id}`);
      await page.waitForSelector(".tool-row");
      await page.evaluate((b) => {
        document.documentElement.dataset.background = b;
      }, background);
      await page.waitForTimeout(300);
      const points = await page.evaluate(() => {
        const box = (sel: string) =>
          (document.querySelector(sel) as Element).getBoundingClientRect();
        const sidebars = [...document.querySelectorAll(".bg-sidebar")]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 100);
        const left = sidebars.find((r) => r.left < 300) as DOMRect;
        const dock = sidebars.find((r) => r.left > 800) as DOMRect;
        const editor = box(".cm-editor");
        const tools = box(".tool-row");
        const bar = box(".app-titlebar");
        const rail = box(".app-rail");
        const dockRail = box(".dock-rail");
        const railActive = box(".app-rail [aria-current=page]");
        const dockActive = box(".dock-rail [aria-pressed=true]");
        const h = window.innerHeight;
        const header = (bar.bottom + tools.top) / 2 + 12;
        return {
          rail: [rail.left + rail.width / 2, h * 0.5],
          sidebar: [left.left + left.width / 2, h * 0.42],
          sidebarHeader: [left.left + left.width * 0.85, header],
          editor: [
            editor.left + editor.width * 0.6,
            editor.top + editor.height * 0.75,
          ],
          tools: [tools.left + 200, tools.top + 4],
          dock: [dock.left + dock.width / 2, h * 0.6],
          dockRail: [dockRail.left + dockRail.width / 2, h * 0.6],
          // Clear of the icon, inside the rounded corner.
          railActive: [railActive.left + 10, railActive.top + 6],
          dockActive: [dockActive.left + 10, dockActive.top + 6],
        };
      });
      const png = (await page.screenshot()).toString("base64");
      const c: Record<string, number[]> = await page.evaluate(
        async ({ png, points }) => {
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
          for (const [name, [x, y]] of Object.entries(points)) {
            const d = g.getImageData(
              Math.floor((x - 6) * k),
              Math.floor((y - 3) * k),
              Math.floor(12 * k),
              Math.floor(6 * k),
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
        { png, points },
      );
      for (const [a, b, least] of PAIRS) {
        const d = apart(c[a], c[b]);
        if (d < least) low.push(`${theme.id}: ${a}|${b} ${d.toFixed(1)}`);
      }
    }
    expect(low).toEqual([]);
  });
}
