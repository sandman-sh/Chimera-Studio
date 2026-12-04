import { type Browser, type Locator, type Page, expect } from "@playwright/test";

export async function createRoom(browser: Browser, name: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByTestId("display-name").fill(name);
  await page.getByTestId("create-room").click();
  await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]+$/);
  await expectLive(page);
  return { ctx, page, url: page.url() };
}

export async function joinRoom(browser: Browser, url: string, name: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.getByTestId("display-name").fill(name);
  await page.getByTestId("join-room").click();
  await expectLive(page);
  return { ctx, page };
}

export async function expectLive(page: Page) {
  await expect(page.getByTestId("connection")).toHaveText("Live");
}

export async function expectRevision(page: Page, n: number) {
  await expect(page.locator(".rev-pill")).toHaveText(`r${n}`);
}

export async function prompt(page: Page, text: string) {
  if (!(await page.getByTestId("siro-overlay").getAttribute("class"))?.includes("is-open")) {
    await page.getByTestId("siro-launcher").click();
    await expect(page.getByTestId("siro-overlay")).toHaveClass(/is-open/);
  }
  await page.getByTestId("prompt-input").fill(text);
  await page.getByTestId("prompt-send").click();
}

export async function loadExampleAndBuild(page: Page) {
  await page.getByRole("button", { name: "Open USB hub example" }).click();
  await expect(page.getByTestId("tree-ref-Cable space")).toBeVisible();
  await expectRevision(page, 2);
  await prompt(page, "Build a desk mount around this hub and leave the cable end open.");
  await expect(page.locator(".siro-chat")).toContainText("I shaped a preview");
  await expect(page.getByTestId("preview-summary")).toContainText("Desk mount around USB hub");
  await page.getByTestId("apply-preview").click();
  await expectRevision(page, 3);
}

/** Press Tab until `target` has focus (keyboard-only navigation). */
export async function tabTo(page: Page, target: Locator, max = 250) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("could not reach target with Tab");
}

export function storeState<T>(page: Page, pick: string): Promise<T> {
  return page.evaluate((expr) => {
    const s = (window as unknown as { __chimera: { getState(): Record<string, unknown> } }).__chimera.getState();
    return new Function("s", `return ${expr}`)(s);
  }, pick) as Promise<T>;
}

/** Screenshots go to test-results/ by default. Set UPDATE_SCREENSHOTS=1 to refresh the tracked docs/screenshots/. */
export const SHOT_DIR = process.env.UPDATE_SCREENSHOTS === "1" ? "docs/screenshots" : "test-results/screenshots";
