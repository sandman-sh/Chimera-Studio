// Shelf bracket with a required clearance, in two browsers: build, collision, repair, tightened requirement, validation, exports.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { EXAMPLES } from "../../src/shared/example.ts";
import { stlBounds, threeMfInfo } from "../helpers.ts";
import { createRoom, expectRevision, joinRoom, prompt, storeState } from "./helpers.ts";

test("shelf bracket: required clearance from build to repaired, tightened and exported revisions", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await a.page.getByTestId("example-shelf-bracket").click();
  await expect(a.page.getByTestId("tree-ref-Screwdriver path")).toBeVisible();
  await expect(a.page.getByTestId("tree-ref-Shelf board")).toBeVisible();
  await expectRevision(a.page, 2);
  const b = await joinRoom(browser, a.url, "Theo");
  await expectRevision(b.page, 2);

  // A builds the bracket with the example's prompt; the preview states the requirement before Apply.
  await prompt(a.page, EXAMPLES["shelf-bracket"].buildPrompt);
  await expect(a.page.getByTestId("preview-card")).toContainText("Clear");
  await expect(a.page.getByTestId("preview-requirement")).toContainText("Meets every required clearance");
  await a.page.getByTestId("apply-preview").click();
  await expectRevision(a.page, 3);
  await expectRevision(b.page, 3);
  await expect(b.page.getByTestId("fit-status")).toHaveText("Clear");
  await expect(a.page.getByTestId("fit-status")).toHaveText("Clear");

  // Fit Lab states measured against required in words, for the clear pairs too.
  await b.page.getByRole("button", { name: /^Show \d+ clear pairs?$/ }).click();
  const ribClear = b.page.getByTestId("fitlab").locator("li", { hasText: "Support rib" }).getByTestId("fit-measure");
  await expect(ribClear).toContainText("Measured 12 mm");
  await expect(ribClear).toContainText("Required ≥ 1 mm");
  await expect(ribClear).toContainText("Meets requirement");

  // Collision: extend the rib down 15 mm into the screwdriver path.
  await b.page.getByTestId("tree-part-Support rib").click();
  await prompt(b.page, "Extend this part down by 15 mm.");
  await expect(b.page.getByTestId("preview-card")).toContainText("Blocked");
  await expect(b.page.getByTestId("preview-requirement")).toContainText("below required clearance");
  await expect(b.page.getByTestId("preview-requirement")).toContainText("≥ 1 mm required");
  await b.page.getByTestId("apply-preview").click();
  await expectRevision(b.page, 4);
  await expect(b.page.locator(".toast", { hasText: "Applied r4" })).toBeVisible();
  await expectRevision(a.page, 4);
  await expect(a.page.getByTestId("fit-status")).toHaveText("Blocked");
  // The tour panel and canvas stay inside the viewport after the collision Apply, even if something tries to scroll it
  // (the oversized fog once gave the viewport ~60 px of scroll range and shifted both under the scene tree).
  await a.page.getByTestId("viewport").evaluate((el) => el.scrollTo(100, 100));
  const vpBox = (await a.page.getByTestId("viewport").boundingBox())!;
  for (const box of [await a.page.getByTestId("tour").boundingBox(), await a.page.locator(".viewport canvas").boundingBox()]) {
    expect(box!.x).toBeGreaterThanOrEqual(vpBox.x);
    expect(box!.y).toBeGreaterThanOrEqual(vpBox.y);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vpBox.x + vpBox.width + 0.5);
    expect(box!.y + box!.height).toBeLessThanOrEqual(vpBox.y + vpBox.height + 0.5);
  }
  const blocked = a.page.getByTestId("fit-blocked");
  await expect(blocked).toContainText("Support rib");
  await expect(blocked.getByTestId("fit-measure")).toContainText("Required ≥ 1 mm");
  await expect(blocked.getByTestId("fit-measure")).toContainText("Blocked");

  // Repair from Fit Lab: the cutout keeps requirement + 0.5 mm.
  await blocked.getByRole("button", { name: "Propose cutout" }).click();
  await expect(a.page.getByTestId("preview-card")).toContainText("Clear");
  await expect(a.page.getByTestId("preview-requirement")).toContainText("Meets every required clearance");
  await expect(a.page.getByTestId("preview-requirement")).toContainText("at 1.5 mm");
  await a.page.getByTestId("apply-preview").click();
  await expectRevision(a.page, 5);
  await expectRevision(b.page, 5);
  // B's "Applied r4" toast leaves once r5 arrives, well before its own 5 s timer.
  await expect(b.page.locator(".toast", { hasText: "Applied r4" })).toHaveCount(0, { timeout: 1000 });
  await expect(a.page.getByTestId("fit-status")).toHaveText("Clear");
  await expect(b.page.getByTestId("fit-status")).toHaveText("Clear");

  // Raise the requirement to 2 mm in A's inspector: invalid values are refused with a visible message and nothing commits.
  await a.page.getByTestId("tree-ref-Screwdriver path").click();
  const form = a.page.getByRole("form", { name: "Edit Screwdriver path" });
  const field = form.getByTestId("ref-required");
  await expect(field).toHaveValue("1");
  const applyBtn = form.getByRole("button", { name: "Apply changes" });
  for (const bad of ["-1", "51", ""]) {
    await field.fill(bad);
    await expect(form.getByRole("alert")).toContainText("Required clearance must be a number from 0 to 50 mm");
    await expect(applyBtn).toBeDisabled();
    await expect(field).toHaveAttribute("aria-invalid", "true");
  }
  await field.fill("");
  await field.pressSequentially("abc"); // a number input keeps only what parses; the rest stays empty
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(applyBtn).toBeDisabled();
  await field.press("Enter"); // Enter must not commit either
  await expectRevision(a.page, 5);
  await expect(b.page.locator(".rev-pill")).toHaveText("r5");
  expect(await storeState<number>(a.page, "s.history.length")).toBe(5);

  await field.fill("2");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await applyBtn.click();
  await expectRevision(a.page, 6);
  await expectRevision(b.page, 6);
  await expect(b.page.getByTestId("fit-status")).toHaveText("Too close");
  const tight = b.page.getByTestId("fit-too_close").filter({ hasText: "Support rib" });
  await expect(tight.getByTestId("fit-measure")).toContainText("Measured 1.5 mm");
  await expect(tight.getByTestId("fit-measure")).toContainText("Required ≥ 2 mm");
  await expect(tight.getByTestId("fit-measure")).toContainText("Too close");

  // Exports of r6: names carry the revision; STL is mm, 3MF declares millimetres; the shelf board and path are not exported.
  const rev = await storeState<number>(a.page, "s.current.number");
  expect(rev).toBe(6);
  await a.page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(a.page.getByTestId("export-dialog")).toBeVisible();
  const [stlDl] = await Promise.all([a.page.waitForEvent("download"), a.page.getByTestId("dl-stl").click()]);
  expect(stlDl.suggestedFilename()).toBe(`shelf-bracket-r${rev}.stl`);
  const stl = stlBounds(new Uint8Array(readFileSync(await stlDl.path())));
  expect(stl.max[2]).toBeLessThanOrEqual(100);
  const [tmfDl] = await Promise.all([a.page.waitForEvent("download"), a.page.getByTestId("dl-3mf").click()]);
  expect(tmfDl.suggestedFilename()).toBe(`shelf-bracket-r${rev}.3mf`);
  const tmf = threeMfInfo(new Uint8Array(readFileSync(await tmfDl.path())));
  expect(tmf.unit).toBe("millimeter");
  expect(tmf.objects).toHaveLength(1);
  expect(tmf.triangles).toBe(stl.triangles);

  await a.ctx.close();
  await b.ctx.close();
});
