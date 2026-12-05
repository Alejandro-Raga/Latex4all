import { expect, test } from "@playwright/test";

test("your last message stays in sight while you read the reply", async ({
  page,
}) => {
  await page.goto("/e2e/harness.html?scenario=chat");
  const chat = page.getByTestId("chat");
  const pinned = chat.locator('button[title="Go to your message"]');
  // At the bottom, the reply's end: the message itself is out of sight.
  await chat.locator("div.overflow-y-auto").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText("Explain absorptive capacity in detail");
  // A click goes back to it, and the pinned copy goes away.
  await pinned.click();
  await expect(pinned).toBeHidden();
  await expect(
    chat.getByText("Explain absorptive capacity in detail"),
  ).toBeInViewport();
});
