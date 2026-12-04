// Keyboard use, narrow viewport, failed edits and clarifying questions.
import { expect, test } from "@playwright/test";
import { SHOT_DIR, createRoom, expectRevision, loadExampleAndBuild, prompt, tabTo } from "./helpers.ts";

test("prompt, inspector, sharing and export work from the keyboard", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const { page } = a;

  // Select a part from the scene tree with the keyboard.
  await tabTo(page, page.getByTestId("tree-part-Right wall"));
  await page.keyboard.press("Enter");
  await expect(page.locator(".selection-chip")).toContainText("Right wall");

  // Inspector: type an exact value and press Enter to commit.
  await tabTo(page, page.getByTestId("insp-height"));
  await page.keyboard.press("Control+A");
  await page.keyboard.type("6");
  await page.keyboard.press("Enter");
  await expectRevision(page, 4);

  // Siro launcher and chat: open, type and apply entirely from the keyboard.
  await tabTo(page, page.getByTestId("siro-launcher"));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("siro-overlay")).toHaveClass(/is-open/);
  await tabTo(page, page.getByTestId("prompt-input"));
  await page.keyboard.type("Move this wall inward by 4 mm.");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("preview-card")).toBeVisible();
  await tabTo(page, page.getByTestId("apply-preview"));
  await page.keyboard.press("Enter");
  await expectRevision(page, 5);

  // Share and export dialogs open and close with the keyboard; focus is visible.
  await tabTo(page, page.getByRole("button", { name: "Share room" }));
  const outline = await page.getByRole("button", { name: "Share room" }).evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe("solid");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("share-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("share-dialog")).toHaveCount(0);
  await tabTo(page, page.getByRole("button", { name: "Export", exact: true }));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await tabTo(page, page.getByTestId("dl-stl"));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(dl.suggestedFilename()).toBe("usb-hub-desk-mount-r5.stl");
  await a.ctx.close();
});

test("narrow viewport: drawers for tree and inspector, prompt and view switcher stay reachable", async ({ browser }) => {
  const a = await createRoom(browser, "Mina", { width: 390, height: 844 });
  const { page } = a;
  await page.getByRole("button", { name: "Open USB hub example" }).click();
  await expect(page.getByRole("heading", { name: "The slab is empty" })).toHaveCount(0);
  await prompt(page, "Build a desk mount around this hub and leave the cable end open.");
  await page.getByTestId("apply-preview").click();
  await expect(page.getByTestId("siro-launcher")).toBeInViewport();
  await page.getByTestId("siro-launcher").click();
  await expect(page.getByTestId("prompt-input")).toBeInViewport();
  await page.getByRole("button", { name: "Close Siro chat" }).click();
  await expect(page.getByTestId("siro-overlay")).not.toHaveClass(/is-open/);
  await page.waitForTimeout(250);

  // Tree drawer
  await expect(page.getByTestId("tree-part-Right wall")).not.toBeVisible();
  await page.getByRole("button", { name: "Scene tree" }).click();
  await page.getByTestId("tree-part-Right wall").click();
  await page.getByRole("button", { name: "Close panel" }).click({ position: { x: 370, y: 200 } });
  // Inspector drawer
  await page.getByRole("button", { name: "Inspector and Fit Lab" }).click();
  await expect(page.getByTestId("insp-name")).toHaveValue("Right wall");
  await expect(page.getByTestId("fit-status")).toHaveText("Clear");
  await page.keyboard.press("Escape");
  // Touch-friendly view switching
  await page.getByRole("button", { name: "Top" }).click();
  await expect(page.getByRole("button", { name: "Top" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOT_DIR}/07-narrow.png` });
  await a.ctx.close();
});

test("Siro opens from a floating icon, moves by drag, and maximizes", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  const { page } = a;
  await page.getByTestId("siro-launcher").click();
  const overlay = page.getByTestId("siro-overlay");
  await expect(overlay).toHaveClass(/is-open/);
  await page.waitForTimeout(300);
  const before = (await overlay.boundingBox())!;
  const head = (await page.locator(".siro-window-head").boundingBox())!;
  await page.mouse.move(head.x + 120, head.y + 25);
  await page.mouse.down();
  await page.mouse.move(head.x + 20, head.y + 85, { steps: 8 });
  await page.mouse.up();
  const moved = (await overlay.boundingBox())!;
  expect(moved.x).toBeLessThan(before.x - 60);
  expect(moved.y).toBeGreaterThan(before.y + 30);
  await page.getByRole("button", { name: "Maximize Siro chat window" }).click();
  await expect(overlay).toHaveClass(/is-maximized/);
  const max = (await overlay.boundingBox())!;
  expect(max.x).toBeLessThanOrEqual(16);
  expect(max.y).toBeLessThanOrEqual(16);
  await page.getByRole("button", { name: "Close Siro chat" }).click();
  await expect(page.getByTestId("siro-launcher")).toBeVisible();
  await a.ctx.close();
});

test("an invalid edit keeps the last committed model and download; missing values get a question", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const { page } = a;

  await page.getByTestId("tree-part-Base plate").click();
  await page.getByRole("combobox", { name: "vertical edges style" }).selectOption("round");
  await page.locator(".edge-row").first().locator("input").fill("30");
  await page.getByTestId("insp-apply").click();
  await expect(page.locator(".toast-error")).toContainText("too large");
  await expectRevision(page, 3);

  // The committed revision still exports.
  const res = await page.request.get(await page.evaluate(() => {
    const s = (window as unknown as { __chimera: { getState(): { room: { id: string }; current: { id: string } } } }).__chimera.getState();
    return `/api/rooms/${s.room.id}/revisions/${s.current.id}/export?format=stl`;
  }));
  expect(res.status()).toBe(200);

  // A prompt that needs a target asks instead of guessing.
  await page.getByTestId("tree-part-Base plate").click();
  await prompt(page, "Move this wall inward by 4 mm.");
  await expect(page.getByTestId("clarify")).toContainText("Which part should move?");
  await expect(page.getByTestId("preview-card")).toHaveCount(0);
  await a.ctx.close();
});
