// Audit regressions: focus after inspector commits, range validation, long text, dialog focus, missing rooms.
import { expect, test } from "@playwright/test";
import { createRoom, expectLive, expectRevision, loadExampleAndBuild, prompt } from "./helpers.ts";
test("inspector: Enter commits and keeps focus on the field; retyping the same value or an out-of-range one is not an edit", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  const { page } = a;
  await loadExampleAndBuild(page);
  await page.getByTestId("tree-part-Right wall").click();
  const height = page.getByTestId("insp-height");
  const was = await height.inputValue();
  // "6.0" style retyping is the same number: nothing to apply.
  await height.fill(`${was}.0`);
  await expect(page.getByTestId("insp-apply")).toBeDisabled();
  // Out of range: Apply stays off and the message gives the allowed ranges.
  await height.fill("0.05");
  await expect(page.getByTestId("insp-apply")).toBeDisabled();
  await expect(page.getByRole("alert").filter({ hasText: "within range" })).toBeVisible();
  await height.fill("1e9");
  await expect(page.getByTestId("insp-apply")).toBeDisabled();
  // A real edit commits on Enter and focus stays in the same field with the new value.
  await height.fill("6");
  await height.press("Enter");
  await expectRevision(page, 4);
  await expect(height).toBeFocused();
  await expect(height).toHaveValue("6");
  // Same for the name field, which commits through form submit.
  const name = page.getByTestId("insp-name");
  await name.fill("Side wall");
  await name.press("Enter");
  await expectRevision(page, 5);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Side wall");
  await a.ctx.close();
});
test("long names and prompts do not break the layout at 380 px, and long turns do not poison later prompts", async ({ browser }) => {
  const a = await createRoom(browser, "Mina", { width: 380, height: 800 });
  const { page } = a;
  const noOverflow = async (label: string) => {
    const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    expect(w.sw, label).toBeLessThanOrEqual(w.cw);
  };
  const room = page.locator(".room-name input");
  await room.fill("R".repeat(60));
  await room.press("Enter");
  await noOverflow("long room name");
  await page.getByRole("button", { name: "Open USB hub example" }).click();
  await expectRevision(page, 2);
  // 700 characters without spaces is a valid prompt (limit 1200) but longer than the 600-character history limit.
  await prompt(page, "x".repeat(700));
  await expect(page.locator(".siro-chat .chat-stream")).toContainText("x".repeat(50));
  await expect(page.getByTestId("prompt-send")).toBeDisabled(); // draft is empty again
  await noOverflow("long prompt in chat");
  // The next prompt still reaches the planner (previously: 400 bad_request from the oversized history turn).
  await prompt(page, "Build a desk mount around this hub and leave the cable end open.");
  await expect(page.getByTestId("preview-summary")).toContainText("Desk mount around USB hub");
  await noOverflow("preview open");
  await a.ctx.close();
});
test("share and export dialogs return focus to the button that opened them", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  const { page } = a;
  const share = page.getByRole("button", { name: "Share room" });
  await share.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("share-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("share-dialog")).toHaveCount(0);
  await expect(share).toBeFocused();
  const exp = page.getByRole("button", { name: "Export", exact: true });
  await exp.focus();
  await page.keyboard.press("Enter");
  // An empty room has nothing to export and says so; no download buttons.
  await expect(page.getByTestId("export-dialog")).toContainText("no parts to export");
  await expect(page.getByTestId("dl-stl")).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(exp).toBeFocused();
  await a.ctx.close();
});
test("missing rooms: a well-formed but unknown id says so; a malformed link opens the landing page", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/r/AAAAAAAAAAAAAAAA");
  await expect(page.getByRole("heading", { name: "Room not found" })).toBeVisible();
  await page.goto("/r/short");
  await expect(page.getByTestId("create-room")).toBeVisible();
  await ctx.close();
});
test("joining an existing room by link shows the same revision and prompts the name", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(a.url);
  await expect(page.getByRole("heading", { name: /Join/ })).toBeVisible();
  await page.getByTestId("display-name").fill("Theo");
  await page.getByTestId("join-room").click();
  await expectLive(page);
  await expectRevision(page, 3);
  await ctx.close();
  await a.ctx.close();
});
