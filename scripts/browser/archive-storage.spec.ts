import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  expect,
  test as base,
  chromium,
  webkit,
  type Page,
} from "@playwright/test";
const test = base.extend({
  context: async ({ browserName }, use) => {
    const profile = await mkdtemp(join(tmpdir(), "eb-archive-storage-"));
    try {
      const context = await (
        browserName === "webkit" ? webkit : chromium
      ).launchPersistentContext(profile, {
        headless: true,
        baseURL: "http://127.0.0.1:18477",
        serviceWorkers: "block",
      });
      try {
        await use(context);
      } finally {
        await context.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  },
});
interface Probe {
  run(input: { operation: string; runId: string }): Promise<unknown>;
  hold(input: { operation: string; runId: string }): Promise<unknown>;
  terminate(runId: string): void;
}
const external = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, context }) => {
  const requests: string[] = [];
  external.set(page, requests);
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === "http://127.0.0.1:18477")
      await route.continue();
    else {
      requests.push(route.request().url());
      await route.abort();
    }
  });
  await page.goto("/");
  await page.waitForFunction(() => "archiveStorageProbe" in globalThis);
});
test.afterEach(async ({ page }) => {
  expect(external.get(page)).toEqual([]);
});
function run(page: Page, operation: string, runId = randomUUID()) {
  return page.evaluate(
    (input) =>
      (
        globalThis as unknown as { archiveStorageProbe: Probe }
      ).archiveStorageProbe.run(input),
    { operation, runId },
  );
}
test("writes and fully reads an actual OPFS archive", async ({ page }) => {
  expect(await run(page, "roundtrip")).toMatchObject({
    state: "ok",
    entries: 3,
    archiveBytes: expect.any(Number),
    capacity: expect.stringMatching(/^(available|unknown)$/),
    cleanup: true,
  });
});
test("checks every positive partial native write", async ({ page }) => {
  expect(await run(page, "partial")).toEqual({
    state: "ok",
    bytes: 47,
    writes: 4,
    cleanup: true,
  });
});
test("refuses zero progress and inconsistent actual sizes", async ({
  page,
}) => {
  expect(await run(page, "zero")).toEqual({
    state: "ok",
    code: "recovery_failed",
    partialBytes: 13,
    cleanup: true,
  });
  expect(await run(page, "size")).toEqual({
    state: "ok",
    code: "recovery_failed",
    partialBytes: 47,
    cleanup: true,
  });
});
test("reports a storage quota failure and cleans the owned file", async ({
  page,
}) => {
  expect(await run(page, "quota")).toEqual({
    state: "ok",
    code: "recovery_storage",
    partialBytes: 0,
    cleanup: true,
  });
});
test("owner cancellation closes the actual access handle", async ({ page }) => {
  expect(await run(page, "abort")).toEqual({
    state: "ok",
    closed: true,
    code: "cancelled",
    cleanup: true,
  });
});
test("a captured File never silently reads later replacement bytes", async ({
  page,
}) => {
  expect(await run(page, "snapshot")).toEqual({
    state: "ok",
    snapshot: "original",
    replacementRefused: true,
    staleCode: "cancelled",
    cleanup: true,
  });
});
test("a live worker excludes cleanup and termination permits reclamation", async ({
  page,
}) => {
  const runId = randomUUID();
  expect(
    await page.evaluate(
      (runId) =>
        (
          globalThis as unknown as { archiveStorageProbe: Probe }
        ).archiveStorageProbe.hold({ operation: "hold", runId }),
      runId,
    ),
  ).toEqual({ state: "held" });
  try {
    expect(await run(page, "reclaim", runId)).toEqual({
      state: "busy",
      present: true,
    });
  } finally {
    await page.evaluate(
      (runId) =>
        (
          globalThis as unknown as { archiveStorageProbe: Probe }
        ).archiveStorageProbe.terminate(runId),
      runId,
    );
  }
  await expect
    .poll(() => run(page, "reclaim", runId), { timeout: 10000 })
    .toEqual({ state: "ok", absent: true });
});

for (const [operation, expected] of [
  [
    "index-basic",
    { duplicatesRefused: true, ownerPreserved: true, invalidRefused: true },
  ],
  [
    "index-rollback",
    { successBeforeAbort: true, rollback: true, quotaRetry: true },
  ],
  ["index-concurrency", { winners: 1 }],
  [
    "index-deadline",
    {
      commitObserved: true,
      deadlineRefused: true,
      committedDataPreserved: true,
    },
  ],
  [
    "index-cleanup",
    {
      batches: [256, 1],
      ownedAbsent: true,
      foreignPreserved: true,
      emptyRemoved: true,
    },
  ],
  ["index-pagination", { pages: [64, 1], unique: 65 }],
  ["index-lifetime", { cancelled: true, durable: true }],
  [
    "index-version",
    {
      versionChangeClosed: true,
      laterVersionRefused: true,
      cancelledOpenClosed: true,
    },
  ],
  ["index-blocked", { blockedRefused: true, lateUpgradeAborted: true }],
] as const)
  test(
    operation + " uses committed actual IndexedDB state",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );
