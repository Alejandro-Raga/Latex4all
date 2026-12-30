import { describe, expect, it } from "vitest";
import { useSettingsStore } from "./settings-store";

const rehydrate = async (saved: object) => {
  localStorage.setItem(
    "latex4all-settings",
    JSON.stringify({ state: saved, version: 0 }),
  );
  await useSettingsStore.persist.rehydrate();
  return useSettingsStore.getState();
};

describe("Vim keys", () => {
  it("are off after updating if they were on from before", async () => {
    expect((await rehydrate({ vimMode: true })).vimMode).toBe(false);
  });

  it("stay on once chosen in Settings", async () => {
    useSettingsStore.getState().setVimMode(true);
    const saved = JSON.parse(
      localStorage.getItem("latex4all-settings") ?? "{}",
    );
    expect((await rehydrate(saved.state)).vimMode).toBe(true);
    useSettingsStore.getState().setVimMode(false);
  });
});

describe("Gradient background", () => {
  const wash = {
    colors: ["#111111", "#222222", "#333333"],
    angle: 90,
    strength: 1.2,
  };

  it("is kept for each theme, and resets to the theme's own", () => {
    const { setGradientWash } = useSettingsStore.getState();
    setGradientWash("nord", wash as never);
    setGradientWash("paper", { ...wash, angle: 10 } as never);
    expect(useSettingsStore.getState().gradientWashByTheme.nord?.angle).toBe(
      90,
    );
    setGradientWash("nord", null);
    const byTheme = useSettingsStore.getState().gradientWashByTheme;
    expect(byTheme.nord).toBeUndefined();
    expect(byTheme.paper?.angle).toBe(10);
    setGradientWash("paper", null);
  });

  it("from before, goes to the theme in use", async () => {
    localStorage.setItem("theme", "dracula");
    const state = await rehydrate({ gradientWash: wash });
    expect(state.gradientWashByTheme).toEqual({ dracula: wash });
    localStorage.removeItem("theme");
  });
});
