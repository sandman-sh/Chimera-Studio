// The core workflow in two browsers, with the deterministic fixture planner (AI_PROVIDER=fixture).
import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { stlBounds, threeMfInfo } from "../helpers.ts";
import { SHOT_DIR, createRoom, expectRevision, joinRoom, loadExampleAndBuild, prompt, storeState } from "./helpers.ts";

const SHOTS = SHOT_DIR;
mkdirSync(SHOTS, { recursive: true });

test("USB hub mount: build, share, blocked wall, cutout, export", async ({ browser }) => {
  // 1-6: Mina creates a room, loads the example, builds the mount and applies it.
  const a = await createRoom(browser, "Mina");
  await expect(a.page.getByRole("heading", { name: "The slab is empty" })).toBeVisible();
  await loadExampleAndBuild(a.page);
  await expect(a.page.getByTestId("fit-status")).toHaveText("Clear");
  await a.page.waitForTimeout(600);
  await a.page.screenshot({ path: `${SHOTS}/01-mount-clear.png` });

  // 7: share the link; Theo joins and sees the same revision, history and people.
  await a.page.getByRole("button", { name: "Share room" }).click();
  const link = await a.page.getByTestId("share-link").inputValue();
  expect(link).toBe(a.url);
  await a.page.keyboard.press("Escape");
  const b = await joinRoom(browser, link, "Theo");
  await expectRevision(b.page, 3);
  await expect(b.page.getByTestId("history").locator("li")).toHaveCount(3);
  await expect(a.page.locator(".people li")).toHaveCount(2);
  await expect(b.page.locator(".people")).toContainText("Mina");

  // 8-9: Theo selects the Right wall and asks to move it inward; the preview is Blocked.
  await b.page.getByTestId("tree-part-Right wall").click();
  await expect(b.page.locator(".selection-chip")).toContainText("Right wall");
  await expect(a.page.locator(".tree-row .peer-dot")).toHaveCount(1); // Mina sees Theo's selection
  await prompt(b.page, "Move this wall inward by 4 mm.");
  await expect(b.page.getByTestId("preview-summary")).toHaveText("Right wall moved 4 mm inward");
  await expect(b.page.getByTestId("preview-card")).toContainText("Blocked");
  await expect(b.page.locator(".tag-preview").first()).toBeVisible();
  await b.page.waitForTimeout(500);
  await b.page.screenshot({ path: `${SHOTS}/02-preview-blocked.png` });
  await b.page.getByTestId("apply-preview").click();
  await expectRevision(b.page, 4);

  // Mina receives r4, labelled with who made it; Fit Lab shows the exact blocked area.
  await expectRevision(a.page, 4);
  await expect(a.page.locator(".banner-teammate")).toContainText("Theo applied r4");
  await expect(a.page.getByTestId("fit-status")).toHaveText("Blocked");
  await expect(a.page.getByTestId("fitlab")).toContainText("3 × 24 × 3 mm");
  await expect(a.page.locator(".tag-collision")).toHaveText(/Right wall blocks Cable space/);
  await a.page.waitForTimeout(500);
  await a.page.screenshot({ path: `${SHOTS}/03-collision.png` });

  // Hiding the Cable space ghost changes only the view, not the check.
  await a.page.getByRole("button", { name: "Hide Cable space" }).click();
  await expect(a.page.locator(".tag-clear")).toHaveCount(0);
  await expect(a.page.getByTestId("fit-status")).toHaveText("Blocked");
  expect(await storeState<string>(a.page, "s.current.fit.status")).toBe("blocked");
  await a.page.getByRole("button", { name: "Show Cable space" }).click();

  // 10: Mina previews the proposed cutout from Fit Lab and applies it; both see r5 and Clear.
  await a.page.getByTestId("fit-blocked").getByRole("button", { name: "Propose cutout" }).click();
  await expect(a.page.getByTestId("preview-summary")).toHaveText("Cut an opening in Right wall to clear Cable space");
  await expect(a.page.getByTestId("preview-card")).toContainText("Clear");
  await a.page.getByTestId("apply-preview").click();
  await expectRevision(a.page, 5);
  await expect(a.page.getByTestId("fit-status")).toHaveText("Clear");
  await expectRevision(b.page, 5);
  await expect(b.page.getByTestId("fit-status")).toHaveText("Clear");
  expect(await storeState<string>(b.page, "s.current.id")).toBe(await storeState<string>(a.page, "s.current.id"));
  await a.page.waitForTimeout(500);
  await a.page.screenshot({ path: `${SHOTS}/04-cutout-clear.png` });

  // Comparison overlays the blocked revision as an outline, with a clear exit.
  await a.page.getByRole("button", { name: "Compare current with r4" }).click();
  await expect(a.page.locator(".banner-compare")).toContainText("Comparing with r4");
  await a.page.waitForTimeout(400);
  await a.page.screenshot({ path: `${SHOTS}/05-compare.png` });
  await a.page.getByRole("button", { name: "Exit comparison" }).first().click();
  await expect(a.page.locator(".banner-compare")).toHaveCount(0);

  // 11: export r5 as STL and 3MF; files are named by room and revision and open at mm scale.
  await b.page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = b.page.getByTestId("export-dialog");
  await expect(dialog).toContainText("millimetres");
  await expect(dialog).toContainText("Not included: reference objects, clearance volumes (USB hub, Cable space)");
  await expect(dialog).toContainText("slicer still handles material, supports, orientation and printer settings");
  await b.page.screenshot({ path: `${SHOTS}/06-export.png` });
  const [stlDl] = await Promise.all([b.page.waitForEvent("download"), b.page.getByTestId("dl-stl").click()]);
  expect(stlDl.suggestedFilename()).toBe("usb-hub-desk-mount-r5.stl");
  const stl = stlBounds(new Uint8Array(readFileSync(await stlDl.path())));
  expect(stl.min).toEqual([-50, -22, 0]);
  expect(stl.max).toEqual([86, 22, 18]);
  const [tmfDl] = await Promise.all([b.page.waitForEvent("download"), b.page.getByTestId("dl-3mf").click()]);
  expect(tmfDl.suggestedFilename()).toBe("usb-hub-desk-mount-r5.3mf");
  const tmf = threeMfInfo(new Uint8Array(readFileSync(await tmfDl.path())));
  expect(tmf.unit).toBe("millimeter");
  expect(tmf.objects).toHaveLength(1);

  // The blocked revision is flagged plainly when chosen for export.
  const r4 = await storeState<string>(b.page, "s.history.find(h => h.number === 4).id");
  await b.page.getByTestId("export-revision").selectOption(r4);
  await expect(b.page.getByTestId("export-blocked")).toContainText("Fit check is blocked in r4");

  await a.ctx.close();
  await b.ctx.close();
});

test("clicking a mesh in the viewport selects its stable part ID", async ({ browser }) => {
  const a = await createRoom(browser, "Mina");
  await loadExampleAndBuild(a.page);
  const wallId = await storeState<string>(a.page, "s.current.scene.parts.find(p => p.name === 'Right wall').id");
  await a.page.getByTestId("tree-part-Right wall").click();
  await a.page.getByRole("button", { name: "Top", exact: true }).click();
  await a.page.waitForTimeout(300);
  await a.page.getByRole("button", { name: "Focus camera on part" }).click();
  await a.page.getByTestId("tree-part-Right wall").click();
  expect(await storeState<string | null>(a.page, "s.selectedPartId")).toBeNull();
  await a.page.waitForTimeout(700);
  const box = (await a.page.locator("canvas").boundingBox())!;
  // The wall is only 4 mm wide; sample a compact cross around the framed centre rather than depending on one pixel.
  for (const [dx, dy] of [[0, 0], [-12, 0], [12, 0], [-24, 0], [24, 0], [0, -12], [0, 12]]) {
    await a.page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
    if ((await storeState<string | null>(a.page, "s.selectedPartId")) === wallId) break;
    await a.page.evaluate(() => (window as unknown as { __chimera: { setState(v: object): void } }).__chimera.setState({ selectedPartId: null }));
  }
  await expect.poll(() => storeState<string | null>(a.page, "s.selectedPartId")).toBe(wallId);
  await expect(a.page.getByTestId("insp-name")).toHaveValue("Right wall");
  await a.ctx.close();
});
