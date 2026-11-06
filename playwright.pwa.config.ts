import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./scripts/browser",
  testMatch: [
    "pwa-gateway.spec.ts",
    "pwa-runtime.spec.ts",
    "onboarding.spec.ts",
    "budget-forms.spec.ts",
    "budget-grid.spec.ts",
    "budget-toolbar.spec.ts",
    "accounts.spec.ts",
    "categories.spec.ts",
    "account-deletion.spec.ts",
    "archive-maintenance.spec.ts",
    "appearance-values.spec.ts",
    "personal-export.spec.ts",
    "budget-backup.spec.ts",
  ],
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45000,
  outputDir: ".local/pwa-browser-results",
  use: { headless: true, serviceWorkers: "allow" },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
