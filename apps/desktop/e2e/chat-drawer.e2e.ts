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

test("a long command says what is running, and that it isn't stuck", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/e2e/harness.html?scenario=chat-drawer&running=1");
  const chat = page.getByTestId("ai-chat");
  const status = chat.getByText("Running: Coverage by journal").last();
  await expect(status).toBeVisible();
  await expect(chat.getByText("Thinking…")).toHaveCount(0);
  // Past half a minute: still running, and its output comes at the end.
  await page.clock.fastForward("06:10");
  await expect(chat.getByText(/6m 1\ds/).last()).toBeVisible();
  await expect(chat.getByText(/Still running/)).toBeVisible();
  await expect(chat.getByText(/Its output shows when it ends/)).toBeVisible();
  // The command's row opens while it runs, with the whole command.
  await chat.getByRole("button", { name: /coverage_by_journal/ }).click();
  await expect(
    chat.getByText("No output yet. It shows when the command ends."),
  ).toBeVisible();
  // Folded, one line still says what it's doing, and opens the chat.
  await chat.getByRole("button", { name: /Hide chat/ }).click();
  const folded = chat.getByRole("button", {
    name: /Running: Coverage by journal/,
  });
  await expect(folded).toBeVisible();
  await folded.click();
  await expect(chat.getByRole("button", { name: /Hide chat/ })).toBeVisible();
});
