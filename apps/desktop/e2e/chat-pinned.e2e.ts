import { expect, test } from "@playwright/test";

test("your last message comes back on the way up, and goes on the way down", async ({
  page,
}) => {
  await page.goto("/e2e/harness.html?scenario=chat");
  const chat = page.getByTestId("chat");
  const pinned = chat.locator('button[title="Go to your message"]');
  const view = chat.locator("div.overflow-y-auto");
  // Reading down to the reply's end: the reply keeps the room.
  await view.evaluate((el) => {
    el.style.scrollBehavior = "auto";
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(100);
  await expect(pinned).toBeHidden();
  // A little way back up, it shows.
  await view.evaluate((el) => {
    el.scrollTop -= 200;
  });
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText("Explain absorptive capacity in detail");
  // Down again, it goes.
  await view.evaluate((el) => {
    el.scrollTop += 100;
  });
  await expect(pinned).toBeHidden();
  // A click goes back to the message itself.
  await view.evaluate((el) => {
    el.scrollTop -= 100;
  });
  await pinned.click();
  await expect(pinned).toBeHidden();
  await expect(
    chat.getByText("Explain absorptive capacity in detail"),
  ).toBeInViewport();
});
