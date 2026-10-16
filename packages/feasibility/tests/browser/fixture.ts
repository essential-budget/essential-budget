import { test as base } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Exercise disk-backed OPFS in an isolated ordinary browser profile.
export const test = base.extend({
  context: async ({ playwright, browserName, baseURL }, use) => {
    if (!baseURL) throw new Error("Recovery fixture origin is required");
    const directory = await mkdtemp(join(tmpdir(), "eb-browser-profile-"));
    try {
      const context = await playwright[browserName].launchPersistentContext(
        directory,
        {
          baseURL,
          headless: true,
          acceptDownloads: true,
        },
      );
      try {
        await use(context);
      } finally {
        await context.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
});
