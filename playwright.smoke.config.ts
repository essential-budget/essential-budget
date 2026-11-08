import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./scripts/browser",
  testMatch: ["mutations.spec.ts", "recovery.spec.ts"],
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45000,
  outputDir: ".local/mutation-smoke-results",
  use: {
    browserName: "chromium",
    headless: true,
    baseURL: "http://127.0.0.1:18476",
    serviceWorkers: "block",
  },
  webServer: {
    command: "bun run --cwd apps/web preview -- --port 18476 --strictPort",
    url: "http://127.0.0.1:18476",
    reuseExistingServer: false,
  },
});
