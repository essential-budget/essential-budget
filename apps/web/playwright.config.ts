import { defineConfig } from "@playwright/test";
import { browserTestOrigins, browserTestPorts } from "./tests/e2e/servers.js";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  retries: 0,
  use: { browserName: "chromium", headless: true },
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
    {
      command: `vite preview --outDir ../desktop/dist --host 127.0.0.1 --port ${browserTestPorts.desktop} --strictPort`,
      url: browserTestOrigins.desktop,
      reuseExistingServer: false,
    },
  ],
});
