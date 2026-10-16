import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/android",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180000,
  globalTimeout: 480000,
  reporter: "line",
  outputDir: "./test-results/android-recovery",
  use: { trace: "off", screenshot: "off", video: "off" },
});
