import { describe, expect, it, vi } from "vitest";

// Two windows of the app: two copies of the module, one channel between.
async function window_() {
  vi.resetModules();
  return import("./window-projects");
}

describe("one project, one window", () => {
  it("answers at once when this is the only window", async () => {
    const only = await window_();
    const t = performance.now();
    expect(await only.openElsewhere("/Users/me/Thesis")).toBe(false);
    expect(performance.now() - t).toBeLessThan(50);
  });

  it("finds a project open in another window, whatever the path's form", async () => {
    const first = await window_();
    const second = await window_();
    // They've met.
    await new Promise((r) => setTimeout(r, 30));
    first.setProjectHere("C:\\Users\\Me\\Thesis");
    expect(await second.openElsewhere("c:/users/me/Thesis/")).toBe(true);
    expect(await second.openElsewhere("C:\\Users\\Me\\Other")).toBe(false);
    first.setProjectHere(null);
    expect(await second.openElsewhere("C:\\Users\\Me\\Thesis")).toBe(false);
  });
});
