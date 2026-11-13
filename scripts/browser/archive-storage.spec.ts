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
  type BrowserContext,
} from "@playwright/test";
interface FixtureDirectory {
  getDirectoryHandle(name: string): Promise<FixtureDirectory>;
  removeEntry(name: string, options: { recursive: true }): Promise<void>;
}
declare const navigator: {
  storage: { getDirectory(): Promise<FixtureDirectory> };
};
const origins = new WeakMap<BrowserContext, string>();
const fixtureOrigin = "http://127.0.0.1:18477";
const test = base.extend({
  context: async ({ browserName }, use) => {
    const profile = await mkdtemp(join(tmpdir(), "eb-archive-storage-"));
    const origin = `http://${randomUUID()}.localhost:18477`;
    try {
      const context = await (
        browserName === "webkit" ? webkit : chromium
      ).launchPersistentContext(profile, {
        headless: true,
        baseURL: origin,
        serviceWorkers: "block",
      });
      origins.set(context, origin);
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
  const origin = origins.get(context);
  if (!origin) throw new Error("Missing isolated fixture origin");
  await context.route("**/*", async (route) => {
    const requested = new URL(route.request().url());
    if (requested.origin === origin && requested.protocol === "blob:")
      await route.continue();
    else if (requested.origin === origin)
      await route.fulfill({
        response: await route.fetch({
          url: fixtureOrigin + requested.pathname + requested.search,
        }),
      });
    else {
      requests.push(route.request().url());
      await route.abort();
    }
  });
  await page.goto("/");
  await page.waitForFunction(() => "archiveStorageProbe" in globalThis);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for (const name of [
      "essential-budget-archive-staging-v1",
      "eb-archive-storage-fixture",
    ]) {
      try {
        await root.getDirectoryHandle(name);
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError")
          continue;
        throw error;
      }
      throw new Error("Fixture origin is not empty");
    }
  });
});
test.afterEach(async ({ page }) => {
  expect(external.get(page)).toEqual([]);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    // These names belong only to this unique synthetic fixture origin. This
    // teardown also removes deliberately preserved foreign test contents.
    for (const name of [
      "essential-budget-archive-staging-v1",
      "eb-archive-storage-fixture",
    ]) {
      try {
        await root.removeEntry(name, { recursive: true });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError"))
          throw error;
      }
      try {
        await root.getDirectoryHandle(name);
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError")
          continue;
        throw error;
      }
      throw new Error("Owned fixture namespace remains");
    }
  });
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
test("report archive stages encrypted bytes and verifies full native readback", async ({
  page,
}) => {
  expect(await run(page, "report-archive-roundtrip")).toEqual({
    state: "ok",
    plaintextBytes: 16777217,
    exact: true,
    protectedIdentity: true,
    invalidated: true,
    cleanup: true,
  });
});
for (const operation of [
  "report-archive-cancel",
  "report-archive-stage-quota",
  "report-archive-zip-quota",
  "report-archive-readback-tamper",
])
  test(operation + " discards the owned native archive", async ({ page }) => {
    expect(await run(page, operation)).toEqual({
      state: "ok",
      refused: true,
      cleanup: true,
    });
  });

test("report streaming encrypts exact large documents in a disposable Worker", async ({
  page,
}) => {
  expect(await run(page, "report-stream-roundtrip")).toEqual({
    state: "ok",
    sizes: [1, 65536, 65537, 4194305, 16777217],
    maxWrite: 65536,
    exact: true,
    tamperingRejected: true,
  });
});
test("report streaming cancels reads and writes with bounded read-ahead", async ({
  page,
}) => {
  const result = await run(page, "report-stream-cancel");
  expect(result).toMatchObject({ state: "ok", boundaries: 2, cleared: true });
  expect(result).toHaveProperty("maxReadAhead", expect.any(Number));
});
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
    "personal-export-owner",
    {
      entries: 12,
      pages: 1,
      parts: 9,
      images: 1,
      heldReleased: true,
      cleanup: true,
    },
  ],
  [
    "personal-export-many",
    {
      entries: 261,
      pages: 2,
      parts: 257,
      images: 0,
      heldReleased: true,
      cleanup: true,
    },
  ],
  ["personal-export-cancel", { refused: true, cleanup: true }],
  ["personal-export-spool-quota", { refused: true, cleanup: true }],
  ["personal-export-archive-quota", { refused: true, cleanup: true }],
] as const)
  test(
    operation + " composes a verified owned personal archive",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

for (const [operation, expected] of [
  ["spool-roundtrip", { batches: 2, parts: 257, cleanup: true }],
  ["spool-tamper", { refused: true, cleanup: true }],
  ["spool-quota", { refused: true, cleanup: true }],
  ["spool-cancel", { refused: true, cleanup: true }],
] as const)
  test(
    operation + " keeps temporary descriptors encrypted in owned storage",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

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

test("job-roundtrip owns the archive, disk spool and exclusive readback", async ({
  page,
}) => {
  expect(await run(page, "job-roundtrip")).toEqual({
    state: "ok",
    entries: 3,
    archiveBytes: expect.any(Number),
    cleanup: true,
    readerOwnership: true,
  });
});
for (const [operation, expected] of [
  ["job-reservation", { invalidated: true, cleanup: true }],
  ["job-paths", { foreignPathsPreserved: true, emptyRemoved: true }],
  ["job-collision", { directoryPreserved: true, metadataPreserved: true }],
  ["job-partial", { partialRemoved: true, missingRemoved: true }],
  ["job-orphan", { orphanRemoved: true, unprovenPreserved: true }],
  ["job-foreign", { foreignPreserved: true, cleanup: true }],
  [
    "job-ownership",
    { replacementPreserved: true, staleRefused: true, cleanup: true },
  ],
  ["job-cleanup-pages", { bounded: true, cleanup: true }],
  ["job-cancel", { invalidated: true, cleanup: true }],
  ["job-version", { invalidated: true, preserved: true }],
  ["job-lock-loss", { ownershipInvalidated: true }],
] as const)
  test(operation + " preserves actual native ownership", async ({ page }) => {
    expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
  });
for (const operation of [
  "job-hold",
  "job-late-create",
  "job-late-file",
  "job-late-close",
  "job-late-acquire",
  "job-late-write",
  "job-late-flush",
  "job-late-remove",
  "sweep-late-remove",
  "writer-late-acquire",
  "report-archive-late-close",
  "report-archive-late-close-tamper",
]) {
  test(
    operation +
      " retains its lock until Worker termination and fresh reclamation",
    async ({ page }) => {
      const runId = randomUUID();
      try {
        expect(
          await page.evaluate(
            (input) =>
              (
                globalThis as unknown as { archiveStorageProbe: Probe }
              ).archiveStorageProbe.hold(input),
            { operation, runId },
          ),
        ).toEqual(
          operation === "job-hold"
            ? { state: "held" }
            : { state: "held", pending: true, actualEffect: true },
        );
        expect(await run(page, "job-reclaim", runId)).toEqual({
          state: "busy",
          absent: false,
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
        .poll(() => run(page, "job-reclaim", runId), { timeout: 10000 })
        .toEqual({ state: "complete", absent: true });
    },
  );
}

for (const [operation, expected] of [
  ["sweep-pages", { completed: 66, cleanup: true }],
  [
    "sweep-foreign",
    { livePreserved: true, foreignPreserved: true, orphanRemoved: true },
  ],
  ["sweep-pending", { bounded: true, cleanup: true }],
  ["sweep-cancel", { cancelled: true, cleanup: true }],
] as const)
  test(
    operation + " streams bounded native job discovery",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

for (const [operation, expected] of [
  [
    "writer-many",
    { entries: 2600, directoryCopies: 2, cleanupSteps: 11, cleanup: true },
  ],
  ["writer-roundtrip", { entries: 3, bounded: true, cleanup: true }],
  ["writer-duplicate", { duplicateRefused: true, cleanup: true }],
  ...[
    "empty",
    "invalid",
    "cancel",
    "quota-archive",
    "quota-directory",
    "quota-receipts",
    "replace-receipts",
    "tamper-content",
    "tamper-receipts",
    "replace-archive",
    "replace-directory",
  ].map(
    (kind) => ["writer-" + kind, { refused: true, cleanup: true }] as const,
  ),
] as const)
  test(
    operation + " assembles only provisional owned archives",
    async ({ page }) => {
      if (operation === "writer-many") test.setTimeout(140000);
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

for (const [operation, expected] of [
  [
    "export-owner",
    {
      entries: 8,
      pages: 1,
      parts: 5,
      images: 1,
      heldReleased: true,
      cleanup: true,
    },
  ],
  ["export-owner-cancel", { cancelled: true, cleanup: true }],
  [
    "export-roundtrip",
    { entries: 8, pages: 1, parts: 5, images: 1, cleanup: true },
  ],
  [
    "export-many",
    { entries: 261, pages: 2, parts: 257, images: 1, cleanup: true },
  ],
  ["export-collision", { collisionRefused: true, cleanup: true }],
  ["export-cancel", { cancelled: true, cleanup: true }],
] as const)
  test(
    operation + " binds complete encrypted export to actual owned storage",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

for (const [kind, code] of [
  ["roundtrip", "verified"],
  ["partial", "verified"],
  ["unknown", "verified"],
  ["zero", "recovery_failed"],
  ["headroom", "recovery_storage"],
  ["tamper-archive", "recovery_failed"],
  ["tamper-receipts", "recovery_failed"],
  ["grow-archive", "recovery_failed"],
  ["grow-receipts", "recovery_failed"],
  ["quota-archive", "recovery_storage"],
  ["quota-receipts", "recovery_storage"],
  ["cancel-copy", "cancelled"],
  ["cancel-verify", "cancelled"],
  ["read-timeout", "retry_later"],
] as const)
  test(`selection-${kind} stages exact immutable bytes before recovery validation`, async ({
    page,
  }) => {
    const result = await run(page, "selection-" + kind);
    expect(result).toMatchObject({ state: "ok", code, cleanup: true });
    if (code === "verified") {
      expect(result).toMatchObject({
        reads: 2,
        maximumRead: 262144,
        progress: [
          { phase: "copying", bytes: 0, total: 262147 },
          { phase: "copying", bytes: 262144, total: 262147 },
          { phase: "copying", bytes: 262147, total: 262147 },
          { phase: "verifying", bytes: 0, total: 262147 },
          { phase: "verifying", bytes: 262144, total: 262147 },
          { phase: "verifying", bytes: 262147, total: 262147 },
        ],
      });
      if (kind === "partial") expect(result).toMatchObject({ writes: 9 });
    } else if (kind === "headroom")
      expect(result).toMatchObject({ reads: 0, writes: 0 });
    else if (kind === "cancel-copy") expect(result).toMatchObject({ reads: 1 });
    else if (
      kind.startsWith("tamper-") ||
      kind.startsWith("grow-") ||
      kind.startsWith("quota-")
    )
      expect(result).toMatchObject({ injected: true });
  });

for (const [operation, expected] of [
  [
    "index-image-reservations",
    {
      separateNamespace: true,
      concurrentWinners: 1,
      rollback: true,
      cleanup: true,
      foreignPreserved: true,
    },
  ],
  [
    "index-entry-basic",
    { entriesBound: true, immutable: true, reuseRefused: true },
  ],
  ["index-entry-concurrency", { reservationWinners: 1, consumptionWinners: 1 }],
  [
    "index-entry-rollback",
    { addRollback: true, consumeRollback: true, quotaRetry: true },
  ],
  ["index-entry-deadline", { commitObserved: true, consumedPreserved: true }],
  ["index-entry-corrupt", { corruptRefused: true, cleanup: true }],
  ["index-entry-cleanup", { batches: [256, 1], foreignPreserved: true }],
] as const)
  test(
    operation + " uses committed scoped entry consumption",
    async ({ page }) => {
      expect(await run(page, operation)).toEqual({ state: "ok", ...expected });
    },
  );

for (const [kind, code, recovered, indexed] of [
  ["roundtrip", "verified", 3, 0],
  ["many", "verified", 261, 0],
  ["missing", "recovery_invalid", 0, 0],
  ["duplicate", "recovery_invalid", 0, 0],
  ["trailing", "recovery_invalid", 0, 0],
  ["crc", "recovery_invalid", 0, 0],
  ["reuse", "recovery_invalid", 0, 0],
  ["cancel-scan", "cancelled", 0, 2],
  ["cancel-read", "cancelled", 0, 0],
  ["request-cancel", "cancelled", 0, 0],
  ["concurrency", "verified", 3, 0],
] as const)
  test(`catalog-${kind} fully scans and consumes only exact owned indexed entries`, async ({
    page,
  }) => {
    expect(await run(page, "catalog-" + kind)).toEqual({
      state: "ok",
      code,
      recovered,
      indexed,
      cleanup: true,
    });
  });

for (const operation of [
  "personal-worker-roundtrip",
  "personal-worker-many",
  "personal-worker-cancel",
  "personal-worker-signout",
]) {
  test(
    operation + " owns a disposable production export Worker through delivery",
    async ({ page }) => {
      const cancelled =
        operation === "personal-worker-cancel" ||
        operation === "personal-worker-signout";
      expect(await run(page, operation)).toEqual({
        state: "ok",
        recovered: !cancelled,
        cancelled,
        release: true,
        terminated: true,
        cleanup: true,
      });
    },
  );
}

for (const operation of [
  "budget-worker-roundtrip",
  "budget-worker-many",
  "budget-worker-cancel",
  "budget-worker-signout",
]) {
  test(
    operation + " owns a disposable production export Worker through delivery",
    async ({ page }) => {
      const cancelled =
        operation === "budget-worker-cancel" ||
        operation === "budget-worker-signout";
      expect(await run(page, operation)).toEqual({
        state: "ok",
        recovered: !cancelled,
        cancelled,
        release: true,
        terminated: true,
        cleanup: true,
      });
    },
  );
}
