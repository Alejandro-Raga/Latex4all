import { expect, test } from "@playwright/test";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test("the folded chat opens again, however it was folded", async ({ page }) => {
  await page.goto("/e2e/harness.html?scenario=chat-drawer");
  const chat = page.getByTestId("ai-chat");
  const show = chat.getByRole("button", { name: /Show chat/ });
  const hide = chat.getByRole("button", { name: /Hide chat/ });
  const box = chat.locator("textarea");

  // With the cursor in the box and a draft typed, Hide still leaves a way back.
  await box.fill("a draft");
  await hide.click();
  await expect(show).toBeVisible();
  await show.click();
  await expect(hide).toBeVisible();

  // Esc in the box folds it; the way back is there.
  await box.focus();
  await page.keyboard.press("Escape");
  await expect(hide).toBeHidden();
  await expect(show).toBeVisible();

  // ⌘J / Ctrl+J opens it, and folds it again.
  await page.keyboard.press(`${MOD}+j`);
  await expect(hide).toBeVisible();
  await page.keyboard.press(`${MOD}+j`);
  await expect(show).toBeVisible();
  await show.click();

  // Open, the chats switch and the history opens.
  await chat.getByText("Short one").click();
  await expect(chat.getByText("Hello")).toBeVisible();
  await chat.getByRole("button", { name: "Chats" }).click();
  await expect(chat.getByPlaceholder(/Search chats/)).toBeVisible();
});

test("a long message pins as one line of what you wrote", async ({ page }) => {
  await page.goto("/e2e/harness.html?scenario=chat-drawer");
  const chat = page.getByTestId("ai-chat");
  const pinned = chat.locator('button[title="Go to your message"]');
  const view = chat.locator("div.overflow-y-auto").first();
  await view.evaluate((el) => {
    el.style.scrollBehavior = "auto";
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(100);
  await view.evaluate((el) => {
    el.scrollTop -= 200;
  });
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText("Line 1 of a long message");
  await expect(pinned).not.toContainText("[Selected text");
  // One line tall, however long the message.
  expect((await pinned.boundingBox())!.height).toBeLessThan(40);
});
