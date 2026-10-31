import { defineConfig } from "@playwright/test";
import shared from "./playwright.config.js";
import { browserTestOrigins, browserTestPorts } from "./tests/e2e/servers.js";

export default defineConfig({
  ...shared,
  testIgnore: ["**/startup-progress.spec.ts"],
  webServer: [
    {
      command: `vite --host 127.0.0.1 --port ${browserTestPorts.development} --strictPort`,
      url: browserTestOrigins.development,
      reuseExistingServer: false,
    },
    {
      command: `vite preview --host 127.0.0.1 --port ${browserTestPorts.web} --strictPort`,
      url: browserTestOrigins.web,
      reuseExistingServer: false,
    },
  ],
});
