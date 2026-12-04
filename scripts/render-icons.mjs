// Renders public/favicon.svg to PNG fallbacks (32 px favicon, 180 px Apple touch icon) with the installed Edge.
// Run: node scripts/render-icons.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const svg = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "msedge" });
for (const [size, out] of [[32, "favicon-32.png"], [180, "apple-touch-icon.png"]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.locator("svg").screenshot({ path: fileURLToPath(new URL(`../public/${out}`, import.meta.url)), omitBackground: true });
  await page.close();
  console.log("wrote", out);
}
await browser.close();
