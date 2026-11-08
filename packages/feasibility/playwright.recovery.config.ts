import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 90000,
  use: { baseURL: "http://127.0.0.1:4175", headless: true },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "bun run build:recovery && bun run preview:recovery",
    url: "http://127.0.0.1:4175",
    reuseExistingServer: false,
  },
});
