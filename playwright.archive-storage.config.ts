import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./scripts/browser",
  testMatch: "archive-storage.spec.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45000,
  outputDir: ".local/archive-storage-browser-results",
  use: {
    headless: true,
    trace: "retain-on-failure",
    baseURL: "http://127.0.0.1:18477",
    serviceWorkers: "block",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: {
    command: "node scripts/serve-archive-storage-probe.mjs",
    url: "http://127.0.0.1:18477",
    reuseExistingServer: false,
  },
});
