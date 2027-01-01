import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./scripts/browser",
  testMatch: "archive-delivery.spec.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60000,
  outputDir: ".local/archive-delivery-browser-results",
  use: {
    headless: true,
    trace: "retain-on-failure",
    serviceWorkers: "allow",
    acceptDownloads: true,
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: {
    command: "node scripts/serve-archive-delivery-probe.mjs",
    url: "http://127.0.0.1:18478",
    reuseExistingServer: false,
  },
});
