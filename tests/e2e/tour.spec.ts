// The guided demo on the second example, with the offline planner clearly labelled as such.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { threeMfInfo } from "../helpers.ts";
import { createRoom, expectRevision } from "./helpers.ts";

test("landing explains the job and labels the offline planner honestly", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("For makers designing a 3D-printed part that has to fit around a real object")).toBeVisible();
  await expect(page.getByTestId("server-mode")).toContainText("Offline demo");
  await expect(page.getByTestId("server-mode")).toContainText("real geometry, scripted prompts");
});

test("guided demo: dev board cradle from example to 3MF download", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  const { page } = a;
  await page.getByTestId("example-dev-board").click();
  await expect(page.getByTestId("tree-ref-USB-C plug space")).toBeVisible();
  await expect(page.getByTestId("tree-ref-Antenna keep-out")).toBeVisible();
  await expect(page.locator(".room-name input")).toHaveValue("Dev board cradle");
  const tour = page.getByTestId("tour");
  await expect(tour).toContainText("1/6");

  // Step 2: the tour fills Siro's prompt; the user still sends it and applies the preview.
  await page.getByTestId("tour-build").click();
  await expect(page.getByTestId("siro-overlay")).toHaveClass(/is-open/);
  await expect(page.getByTestId("ai-mode")).toHaveText("Offline demo");
  await expect(page.getByTestId("prompt-input")).toHaveValue(/cradle around this board/);
  await page.getByTestId("prompt-send").click();
  await expect(page.getByTestId("preview-card")).toContainText("Clear");
  await page.getByTestId("apply-preview").click();
  await expectRevision(page, 3);

  // Step 3 and 4: inspect Fit Lab, then create a real collision without calling the AI.
  await page.getByTestId("tour-fit").click();
  await expect(tour).toContainText("Front wall is 1 mm from USB-C plug space");
  await page.getByTestId("tour-collide-direct").click();
  await expect(page.getByTestId("preview-summary")).toHaveText("Front wall moved 4 mm into USB-C plug space");
  await expect(page.getByTestId("preview-card")).toContainText("Blocked");
  await page.getByTestId("apply-preview").click();
  await expectRevision(page, 4);
  await expect(page.getByTestId("fit-status")).toHaveText("Blocked");
  await expect(page.getByTestId("fitlab")).toContainText("Front wall fills a 14 × 3 × 3.5 mm region (147 mm³)");
  await expect(page.locator(".tag-collision")).toContainText("Front wall blocks USB-C plug space");

  // Step 5: the tour's cutout uses the same Fit Lab operation; the repaired revision is Clear.
  await page.getByTestId("tour-repair").click();
  await expect(page.getByTestId("preview-card")).toContainText("Clear");
  await page.getByTestId("apply-preview").click();
  await expectRevision(page, 5);
  await expect(page.getByTestId("fit-status")).toHaveText("Clear");

  // Step 6: export 3MF; the file declares millimetres and holds one merged body.
  await page.getByTestId("tour-export").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("dl-3mf").click()]);
  expect(dl.suggestedFilename()).toBe("dev-board-cradle-r5.3mf");
  const info = threeMfInfo(new Uint8Array(readFileSync(await dl.path())));
  expect(info.unit).toBe("millimeter");
  expect(info.objects).toHaveLength(1);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(tour).toContainText("6/6");
  await expect(tour).toContainText("That is the whole loop");
  await a.ctx.close();
});

test("reduced motion removes decorative movement but keeps status text and icons", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.locator(".bat").first()).toBeHidden();
  const mascot = await page.locator(".mascot-body").evaluate((el) => getComputedStyle(el).animationName);
  expect(mascot).toBe("none");
  await page.getByTestId("display-name").fill("Mina");
  await page.getByTestId("create-room").click();
  await page.getByTestId("example-usb-hub").click();
  await page.getByTestId("tour-build").click();
  await page.getByTestId("prompt-send").click();
  await page.getByTestId("apply-preview").click();
  // Status is a word plus an icon, not colour alone.
  const badge = page.getByTestId("fit-status").locator(".status");
  await expect(badge).toHaveText("Clear");
  await expect(badge.locator("svg")).toHaveCount(1);
  await ctx.close();
});
