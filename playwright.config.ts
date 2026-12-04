import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3412);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Uses the installed Microsoft Edge so no browser download is needed. Set PW_CHANNEL=chromium to use
    // Playwright's bundled Chromium instead (after `npx playwright install chromium`).
    channel: process.env.PW_CHANNEL ?? "msedge",
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run build && node src/server/index.ts",
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      AI_PROVIDER: "fixture",
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DATA_DIR: "./test-results/e2e-data",
      LOG_SILENT: "1",
    },
  },
});
