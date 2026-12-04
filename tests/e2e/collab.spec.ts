// Concurrency and connection handling across two browsers.
import { expect, test } from "@playwright/test";
import { createRoom, expectRevision, joinRoom, loadExampleAndBuild, prompt, storeState } from "./helpers.ts";

test("a stale preview cannot overwrite a teammate's newer revision; regenerate rebuilds it", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const b = await joinRoom(browser, a.url, "Theo");
  await expectRevision(b.page, 3);

  // Mina prepares a preview on r3.
  await a.page.getByTestId("tree-part-Right wall").click();
  await prompt(a.page, "Move this wall inward by 4 mm.");
  await expect(a.page.getByTestId("preview-card")).toBeVisible();

  // Theo commits r4 first through the inspector.
  await b.page.getByTestId("tree-part-Front wall").click();
  await b.page.getByTestId("insp-height").fill("16");
  await b.page.getByTestId("insp-apply").click();
  await expectRevision(b.page, 4);

  // Mina's preview is marked stale and cannot be applied.
  await expectRevision(a.page, 4);
  await expect(a.page.getByTestId("stale-notice")).toContainText("Theo committed r4");
  await expect(a.page.getByTestId("apply-preview")).toHaveCount(0);
  await a.page.getByTestId("regenerate").click();
  await expect(a.page.getByTestId("stale-notice")).toHaveCount(0);
  await a.page.getByTestId("apply-preview").click();
  await expectRevision(a.page, 5);

  // Both changes survive.
  const scene = await storeState<{ parts: { name: string; position: { x: number }; shape: { size: { height: number } } }[] }>(b.page, "s.current.scene");
  await expectRevision(b.page, 5);
  const front = scene.parts.find((p) => p.name === "Front wall")!;
  expect(front.shape.size.height).toBe(16);
  await a.ctx.close();
  await b.ctx.close();
});

test("a dropped connection blocks edits, then reloads the newest revision; refresh keeps it", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const b = await joinRoom(browser, a.url, "Theo");

  await a.ctx.setOffline(true);
  await expect(a.page.getByTestId("connection")).not.toHaveText("Live");
  await expect(a.page.getByTestId("prompt-send")).toBeDisabled();

  // Theo edits while Mina is offline.
  await b.page.getByTestId("tree-part-Right wall").click();
  await prompt(b.page, "Move this wall inward by 4 mm.");
  await b.page.getByTestId("apply-preview").click();
  await expectRevision(b.page, 4);

  await a.ctx.setOffline(false);
  await expect(a.page.getByTestId("connection")).toHaveText("Live", { timeout: 20_000 });
  await expectRevision(a.page, 4);
  await expect(a.page.getByTestId("fit-status")).toHaveText("Blocked");

  await b.page.reload();
  await b.page.getByTestId("join-room").click();
  await expectRevision(b.page, 4);
  await a.ctx.close();
  await b.ctx.close();
});

test("undo is shared: both people land on the same restored revision", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const b = await joinRoom(browser, a.url, "Theo");
  await b.page.getByTestId("tree-part-Right wall").click();
  await prompt(b.page, "Move this wall inward by 4 mm.");
  await b.page.getByTestId("apply-preview").click();
  await expectRevision(a.page, 4);
  await a.page.getByTestId("undo").click();
  await expectRevision(a.page, 5);
  await expectRevision(b.page, 5);
  await expect(b.page.getByTestId("fit-status")).toHaveText("Clear");
  await expect(b.page.getByTestId("history").locator("li").first()).toContainText("Undid r4");
  await a.ctx.close();
  await b.ctx.close();
});
