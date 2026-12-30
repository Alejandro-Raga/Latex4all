/**
 * The app icon, drawn here and rendered to every file that needs it:
 *
 *   pnpm tsx scripts/app-icons.ts
 *
 * The icon: a page (a big rounded square) with a pen nib cut out of it, and
 * a small square at its top right, like a power: x to the n. One drawing,
 * five colors (Settings → Appearance → App icon); burgundy is the default
 * and the one the bundles carry.
 *
 * Writes:
 *   src-tauri/icons/Icon.icon/        layered icon for macOS 26 (Dark, Tinted
 *                                     and Clear styles), and compiled from it:
 *   src-tauri/icons/macos/Assets.car  what the bundle carries (tauri.conf.json
 *                                     copies it in; Info.plist names it). Made
 *                                     here, not in CI: the runners' Xcode 26
 *                                     actool crashes on macOS 15.
 *   src-tauri/icons/source/<color>-mac.png   1024, macOS grid (shadow, margin)
 *   src-tauri/icons/source/<color>-full.png  1024, edge to edge, rounded
 *   src-tauri/icons/source/<color>-ios.png   1024, square and opaque
 *   src-tauri/icons/app/<color>.png          256, mac grid: the Dock while running
 *   src-tauri/icons/app/<color>-full.png     256, edge to edge: windows elsewhere
 *   public/app-icon/<color>.png              192, the in-app logo
 * Then `tauri icon` makes icns/ico/png sets from burgundy-full.png and
 * burgundy-mac.png (see the end of this file).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webkit } from "@playwright/test";

export const APP_ICON_COLORS = {
  burgundy: {
    ground: ["#9a2238", "#5e1121"],
    page: "#f7efe6",
    power: "#ecc57d",
  },
  oxford: { ground: ["#25467f", "#13284d"], page: "#f6f1e4", power: "#e0b445" },
  green: { ground: ["#21644c", "#113a2b"], page: "#f4efe2", power: "#e8b84a" },
  orange: { ground: ["#ff7d1f", "#e05700"], page: "#fffaf3", power: "#2a1a0e" },
  ivory: { ground: ["#f7f1e3", "#e2d8c2"], page: "#1f3263", power: "#c8442a" },
} as const;
type Color = keyof typeof APP_ICON_COLORS;

// On a 1024 canvas, edge to edge (the system rounds the corners).
const PAGE = { x: 167, y: 374, s: 480, r: 112 };
const POWER = { x: 677, y: 170, s: 180, r: 48 };
const NIB_AT = [PAGE.x + PAGE.s / 2, PAGE.y + PAGE.s / 2];
const NIB_SCALE = 1.23;

/** The page, with the nib cut out of it (even-odd: the slit and the
 *  breather hole stay part of the page). */
function pagePath() {
  const { x, y, s, r } = PAGE;
  const k = NIB_SCALE;
  const [cx, cy] = NIB_AT;
  const p = (px: number, py: number) => `${cx + px * k} ${cy + py * k}`;
  const square = `M${x + r} ${y} H${x + s - r} A${r} ${r} 0 0 1 ${x + s} ${y + r} V${y + s - r} A${r} ${r} 0 0 1 ${x + s - r} ${y + s} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + s - r} V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`;
  // The nib: shoulders flat, sides curving in to the point.
  const nib = `M${p(-72, -112)} H${cx + 72 * k} V${cy - 22 * k} C${p(72, 24)} ${p(46, 62)} ${p(0, 118)} C${p(-46, 62)} ${p(-72, 24)} ${p(-72, -22)} Z`;
  // The slit and the breather hole: page again, inside the nib.
  const hole = 17 * k;
  const breather = `M${cx - hole} ${cy - 14 * k} A${hole} ${hole} 0 1 0 ${cx + hole} ${cy - 14 * k} A${hole} ${hole} 0 1 0 ${cx - hole} ${cy - 14 * k} Z`;
  const slit = `M${p(-5, 3)} H${cx + 5 * k} V${cy + 112 * k} L${p(0, 118)} L${p(-5, 112)} Z`;
  return `${square} ${nib} ${breather} ${slit}`;
}

function powerRect(fill: string) {
  const { x, y, s, r } = POWER;
  return `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${r}" fill="${fill}"/>`;
}

const layer = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${body}</svg>`;

/** The whole icon, flat. `frame`: how the square sits on the canvas. */
function flat(color: Color, frame: "mac" | "full" | "ios") {
  const c = APP_ICON_COLORS[color];
  const art = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.ground[0]}"/><stop offset="1" stop-color="${c.ground[1]}"/></linearGradient>
    <filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000" flood-opacity="0.28"/></filter></defs>`;
  const body = `<path d="${pagePath()}" fill="${c.page}" fill-rule="evenodd"/>${powerRect(c.power)}`;
  if (frame === "ios")
    return layer(
      `${art}<rect width="1024" height="1024" fill="url(#g)"/>${body}`,
    );
  // macOS's grid: an 824 square in the middle, with a soft shadow; elsewhere
  // nearly edge to edge.
  const [size, radius] = frame === "mac" ? [824, 185] : [960, 215];
  const at = (1024 - size) / 2;
  const k = size / 1024;
  return layer(`${art}<g ${frame === "mac" ? 'filter="url(#s)"' : ""}>
    <rect x="${at}" y="${at}" width="${size}" height="${size}" rx="${radius}" fill="url(#g)"/></g>
    <g transform="translate(${at} ${at}) scale(${k})">${body}</g>`);
}

/** The layered icon for macOS 26: a fill, the page, the power. */
function iconComposer(dir: string) {
  const c = APP_ICON_COLORS.burgundy;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "Assets"), { recursive: true });
  writeFileSync(
    join(dir, "Assets", "page.svg"),
    layer(`<path d="${pagePath()}" fill="${c.page}" fill-rule="evenodd"/>`),
  );
  writeFileSync(join(dir, "Assets", "power.svg"), layer(powerRect(c.power)));
  const srgb = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return `extended-srgb:${[n >> 16, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(5)).join(",")},1.00000`;
  };
  // The page nearly opaque, so it reads as paper rather than tinted glass.
  const group = (name: string, translucency: number) => ({
    layers: [{ "image-name": `${name}.svg`, name }],
    shadow: { kind: "neutral", opacity: 0.5 },
    translucency: { enabled: true, value: translucency },
  });
  writeFileSync(
    join(dir, "icon.json"),
    `${JSON.stringify(
      {
        fill: { "automatic-gradient": srgb(c.ground[0]) },
        groups: [group("power", 0.4), group("page", 0.1)],
        "supported-platforms": { circles: ["watchOS"], squares: "shared" },
      },
      null,
      2,
    )}\n`,
  );
}

/** Icon.icon → Assets.car, with Xcode 26's actool (as Xcode would). */
function compileAssets(icon: string, out: string) {
  const tmp = join(tmpdir(), `l4a-actool-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  // actool names the icon after the file: Icon.icon → "Icon".
  execFileSync(
    "xcrun",
    [
      "actool",
      icon,
      "--compile",
      tmp,
      "--output-format",
      "human-readable-text",
      "--warnings",
      "--output-partial-info-plist",
      join(tmp, "info.plist"),
      "--app-icon",
      "Icon",
      "--include-all-app-icons",
      "--enable-on-demand-resources",
      "NO",
      "--development-region",
      "en",
      "--target-device",
      "mac",
      "--minimum-deployment-target",
      "11.0",
      "--platform",
      "macosx",
    ],
    { stdio: "ignore" },
  );
  mkdirSync(out, { recursive: true });
  execFileSync("cp", [join(tmp, "Assets.car"), join(out, "Assets.car")]);
  rmSync(tmp, { recursive: true, force: true });
}

async function main() {
  const root = join(import.meta.dirname, "..");
  const icons = join(root, "src-tauri", "icons");
  for (const d of ["source", "app"])
    mkdirSync(join(icons, d), { recursive: true });
  mkdirSync(join(root, "public", "app-icon"), { recursive: true });
  iconComposer(join(icons, "Icon.icon"));
  compileAssets(join(icons, "Icon.icon"), join(icons, "macos"));

  const browser = await webkit.launch();
  const page = await browser.newPage({
    viewport: { width: 1024, height: 1024 },
  });
  const render = async (svg: string, out: string, px = 1024) => {
    await page.setViewportSize({ width: px, height: px });
    await page.setContent(
      `<html><body style="margin:0;background:transparent"><img style="display:block;width:${px}px;height:${px}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"></body></html>`,
    );
    await page.waitForLoadState("load");
    await page.screenshot({ path: out, omitBackground: true });
  };
  for (const color of Object.keys(APP_ICON_COLORS) as Color[]) {
    for (const frame of ["mac", "full", "ios"] as const)
      await render(
        flat(color, frame),
        join(icons, "source", `${color}-${frame}.png`),
      );
    await render(flat(color, "mac"), join(icons, "app", `${color}.png`), 256);
    await render(
      flat(color, "full"),
      join(icons, "app", `${color}-full.png`),
      256,
    );
    await render(
      flat(color, "full"),
      join(root, "public", "app-icon", `${color}.png`),
      192,
    );
  }
  await browser.close();

  // The bundles' sets: icns from the mac grid, the rest edge to edge.
  const tmp = join(tmpdir(), `l4a-icons-${process.pid}`);
  const tauri = (src: string, out: string) =>
    execFileSync("npx", ["tauri", "icon", src, "-o", out], {
      cwd: root,
      stdio: "ignore",
    });
  tauri(join(icons, "source", "burgundy-full.png"), join(tmp, "full"));
  tauri(join(icons, "source", "burgundy-mac.png"), join(tmp, "mac"));
  tauri(join(icons, "source", "burgundy-ios.png"), join(tmp, "ios"));
  const copy = (from: string, to: string) => execFileSync("cp", [from, to]);
  for (const f of [
    "32x32.png",
    "128x128.png",
    "128x128@2x.png",
    "icon.ico",
    "icon.png",
  ])
    copy(join(tmp, "full", f), join(icons, f));
  copy(join(tmp, "mac", "icon.icns"), join(icons, "icon.icns"));
  execFileSync(
    "sips",
    [
      "-z",
      "256",
      "256",
      join(icons, "source", "burgundy-full.png"),
      "--out",
      join(icons, "256x256.png"),
    ],
    { stdio: "ignore" },
  );
  copy(
    join(root, "public", "app-icon", "burgundy.png"),
    join(root, "public", "icon-192.png"),
  );
  // The iPad's icon set, in the Xcode project tauri generated.
  const ios = join(
    icons,
    "..",
    "gen",
    "apple",
    "Assets.xcassets",
    "AppIcon.appiconset",
  );
  execFileSync("sh", ["-c", `cp "${join(tmp, "ios", "ios")}"/*.png "${ios}"/`]);
  rmSync(tmp, { recursive: true, force: true });
  console.log("Icons written.");
}

await main();
