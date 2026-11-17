import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { hostedFunctionCatalog } from "../../packages/core/src/hosted-function-artifacts.js";
import {
  createProvisioningFunctionStageIntent,
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
  observeProvisioningFunctionStage,
  markProvisioningFunctionPublicationDispatched,
  parseProvisioningFunctionStageRecord,
} from "../../packages/core/src/hosted-provisioning-function-stage.js";
import type { ProvisioningFunctionStageStore } from "../../packages/platform/src/provisioning-function-stage-store.js";
import type { ProvisioningFunctionStageBrowserProbe } from "../../packages/platform/probes/provisioning-function-stage-browser.js";
import type { ProvisioningStoreFault } from "../../packages/platform/probes/provisioning-store-browser.js";
import type { ArchiveIndexFactory } from "../../packages/platform/src/browser-archive-index-ports.js";
declare const indexedDB: ArchiveIndexFactory;
declare const window: {
  __EB_PROVISIONING_FUNCTION_STAGE__: ProvisioningFunctionStageBrowserProbe;
  store: ProvisioningFunctionStageStore;
  owner: AbortController | undefined;
  fault: ProvisioningStoreFault;
};
const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: setup.organizationSlug,
  name: "essential-budget-" + setup.runId,
  region: setup.region,
  createdAt: setup.requestedAt,
};
const intent = createProvisioningFunctionStageIntent({
  deploymentId: "00000000-0000-4000-8000-000000000003",
  requestedAt: setup.requestedAt,
  origin: {
    format: 1,
    originId: "00000000-0000-4000-8000-000000000002",
    createdAt: setup.requestedAt,
    intent: setup,
    project,
  },
  record: { format: 1, intent: setup, dispatched: true, project },
  manifest: {
    format: 1,
    functions: hostedFunctionCatalog.map(({ service }) => ({
      service,
      sha256: "b".repeat(64),
      byteSize: 1,
    })),
  },
  baseline: Object.fromEntries(
    hostedFunctionCatalog.map(({ service }) => [service, null]),
  ),
});
const prepared = prepareProvisioningFunctionStage(intent);
const receipt = {
  service: "images",
  id: "synthetic-images",
  slug: "eb-images",
  version: 1,
  createdAt: null,
  verifyJwt: true,
  entrypointPath: "index.js",
  importMap: false,
  importMapPath: null,
  bundleSha256: "opaque-images",
};
const origin = "https://function-stage.example.test";
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/provisioning-function-stage", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/provisioning-function-stage-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/provisioning-function-stage/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/provisioning-function-stage/browser-probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ context }) => {
  await context.route("**/*", async (route) => {
    if (route.request().url() === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Function staging fixture</title></html>',
      });
    else await route.abort();
  });
});
async function open(page: Page) {
  await page.goto(origin);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async () => {
    const owner = new AbortController();
    window.owner = owner;
    window.fault = {
      mode: "none",
      cancel: () => owner.abort(),
      durabilities: [],
    };
    window.store = await window.__EB_PROVISIONING_FUNCTION_STAGE__.open(
      window.__EB_PROVISIONING_FUNCTION_STAGE__.wrapFactory(
        indexedDB,
        window.fault,
      ),
      owner.signal,
    );
  });
}
async function prepare(page: Page) {
  return page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
}
test("two tabs claim one original upload and reload preserves an unknown outcome", async ({
  context,
  page,
}) => {
  const other = await context.newPage();
  await open(page);
  await open(other);
  await prepare(page);
  const results = await Promise.all(
    [page, other].map((tab) =>
      tab.evaluate(
        (intent) =>
          window.store.claim(intent, "images", new AbortController().signal),
        intent,
      ),
    ),
  );
  expect(results.filter((value) => value !== null)).toHaveLength(1);
  expect(results.filter((value) => value === null)).toHaveLength(1);
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_FUNCTION_STAGE__.raw(indexedDB, id),
      intent.originId,
    ),
  ).toMatchObject({ stages: { images: { dispatched: true, receipt: null } } });
  await open(page);
  expect((await prepare(page)).stages.images).toEqual({
    dispatched: true,
    receipt: null,
  });
  expect(
    await page.evaluate(
      (intent) =>
        window.store.claim(intent, "images", new AbortController().signal),
      intent,
    ),
  ).toBeNull();
  expect(
    await page.evaluate(() =>
      window.fault.durabilities.every((value) => value === "strict"),
    ),
  ).toBe(true);
  await other.close();
});
test("known receipts survive stale preparation, reload and exact replay without replacement", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  await page.evaluate(
    (intent) =>
      window.store.claim(intent, "images", new AbortController().signal),
    intent,
  );
  await page.evaluate(
    ({ intent, receipt }) =>
      window.store.observe(intent, receipt, new AbortController().signal),
    { intent, receipt },
  );
  await open(page);
  expect((await prepare(page)).stages.images.receipt).toEqual(receipt);
  const result = await page.evaluate(
    async ({ intent, receipt }) => {
      const first = await window.store.observe(
        intent,
        receipt,
        new AbortController().signal,
      );
      try {
        await window.store.observe(
          intent,
          { ...receipt, version: 2 },
          new AbortController().signal,
        );
        return { first, error: "none" };
      } catch (error) {
        return {
          first,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    { intent, receipt },
  );
  expect(result.first.stages.images.receipt).toEqual(receipt);
  expect(result.error).toBe("duplicate_request_mismatch");
});
for (const mode of ["abort-write", "fail-write"] as const)
  test(`${mode} cannot return a dispatch permit before its transaction commits`, async ({
    page,
  }) => {
    await open(page);
    await prepare(page);
    const error = await page.evaluate(
      async ({ intent, mode }) => {
        window.fault.mode = mode;
        try {
          await window.store.claim(
            intent,
            "images",
            new AbortController().signal,
          );
          return "none";
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      { intent, mode },
    );
    expect(error).toBe("retry_later");
    await open(page);
    expect(await prepare(page)).toEqual(prepared);
  });
test("lost commit acknowledgment preserves dispatch after cancellation and reload", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const error = await page.evaluate(async (intent) => {
    window.fault.mode = "lose-commit";
    try {
      await window.store.claim(intent, "images", new AbortController().signal);
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(error).toBe("cancelled");
  await open(page);
  expect((await prepare(page)).stages.images).toEqual({
    dispatched: true,
    receipt: null,
  });
  expect(
    await page.evaluate(
      (intent) =>
        window.store.claim(intent, "images", new AbortController().signal),
      intent,
    ),
  ).toBeNull();
});
test("lost receipt acknowledgment recovers the committed original receipt", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  await page.evaluate(
    (intent) =>
      window.store.claim(intent, "images", new AbortController().signal),
    intent,
  );
  const error = await page.evaluate(
    async ({ intent, receipt }) => {
      window.fault.mode = "lose-commit";
      try {
        await window.store.observe(
          intent,
          receipt,
          new AbortController().signal,
        );
        return "none";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    { intent, receipt },
  );
  expect(error).toBe("cancelled");
  await open(page);
  expect((await prepare(page)).stages.images.receipt).toEqual(receipt);
});
test("changed deployment identity or malformed secret-bearing input cannot reset the original", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const errors = await page.evaluate(async (intent) => {
    const result: string[] = [];
    for (const value of [
      { ...intent, deploymentId: "00000000-0000-4000-8000-000000000004" },
      { ...intent, managementToken: "synthetic-private" },
    ]) {
      try {
        await window.store.prepare(value, new AbortController().signal);
        result.push("none");
      } catch (error) {
        result.push(error instanceof Error ? error.message : String(error));
      }
    }
    return result;
  }, intent);
  expect(errors).toEqual(["duplicate_request_mismatch", "invalid_input"]);
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_FUNCTION_STAGE__.raw(indexedDB, id),
      intent.originId,
    ),
  ).toEqual(prepared);
});
test("missing and cancelled ownership never fabricate a claim or receipt", async ({
  page,
}) => {
  await open(page);
  const result = await page.evaluate(
    async ({ intent, receipt }) => {
      const missing = await window.store.read(
          intent.originId,
          new AbortController().signal,
        ),
        errors: string[] = [];
      for (const work of [
        () =>
          window.store.claim(intent, "images", new AbortController().signal),
        () =>
          window.store.observe(intent, receipt, new AbortController().signal),
        () => window.store.read("invalid", new AbortController().signal),
        () =>
          window.store.claim(intent, "unrelated", new AbortController().signal),
      ]) {
        try {
          await work();
          errors.push("none");
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
      await window.store.prepare(intent, new AbortController().signal);
      const cancelled = new AbortController();
      cancelled.abort();
      try {
        await window.store.claim(intent, "images", cancelled.signal);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
      window.store.dispose();
      try {
        await window.store.read(intent.originId, new AbortController().signal);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
      return { missing, errors, aborted: window.store.signal.aborted };
    },
    { intent, receipt },
  );
  expect(result).toEqual({
    missing: null,
    errors: [
      "not_found",
      "not_found",
      "invalid_input",
      "invalid_input",
      "cancelled",
      "cancelled",
    ],
    aborted: true,
  });
});
test("corrupt stored records are refused without erasing their evidence", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const corrupt = { ...prepared, managementToken: "synthetic-private" };
  await page.evaluate(
    ({ id, value }) =>
      window.__EB_PROVISIONING_FUNCTION_STAGE__.raw(indexedDB, id, value),
    { id: intent.originId, value: corrupt },
  );
  const errors = await page.evaluate(async (intent) => {
    const result: string[] = [];
    for (const work of [
      () => window.store.read(intent.originId, new AbortController().signal),
      () => window.store.prepare(intent, new AbortController().signal),
    ]) {
      try {
        await work();
        result.push("none");
      } catch (error) {
        result.push(error instanceof Error ? error.message : String(error));
      }
    }
    return result;
  }, intent);
  expect(errors).toEqual(["invalid_input", "invalid_input"]);
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_FUNCTION_STAGE__.raw(indexedDB, id),
      intent.originId,
    ),
  ).toEqual(corrupt);
});

for (const scope of ["project", "functions"] as const)
  test(`${scope} store opening cannot publish after owner retirement between completion steps`, async ({
    page,
  }) => {
    await page.goto(origin);
    await page.addScriptTag({ content: bundle });
    const result = await page.evaluate(async (scope) => {
      const owner = new AbortController(),
        fault: ProvisioningStoreFault = {
          mode: "cancel-open",
          cancel: () => owner.abort(),
          durabilities: [],
        };
      const probe = window.__EB_PROVISIONING_FUNCTION_STAGE__,
        factory = probe.wrapFactory(indexedDB, fault);
      try {
        const store = await (
          scope === "project" ? probe.openProject : probe.open
        )(factory, owner.signal);
        return { error: "none", aborted: store.signal.aborted };
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
          aborted: owner.signal.aborted,
        };
      }
    }, scope);
    expect(result).toEqual({ error: "cancelled", aborted: true });
  });

async function recover(page: Page, remote: unknown) {
  return page.evaluate(
    (value) => window.store.recover(value, new AbortController().signal),
    remote,
  );
}
const known = observeProvisioningFunctionStage(
  markProvisioningFunctionStageDispatched(prepared, "images"),
  receipt,
);
test("a fresh device recovers remote progress without granting another local dispatch", async ({
  page,
}) => {
  await open(page);
  expect(await recover(page, known)).toEqual(known);
  await open(page);
  expect(await prepare(page)).toEqual(known);
  expect(
    await page.evaluate(
      (intent) =>
        window.store.claim(intent, "images", new AbortController().signal),
      intent,
    ),
  ).toBeNull();
});
test("an untouched candidate yields to the protected remote winner and rejects its old intent", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const winner = prepareProvisioningFunctionStage({
    ...intent,
    deploymentId: "00000000-0000-4000-8000-000000000004",
  });
  expect(await recover(page, winner)).toEqual(winner);
  const error = await page.evaluate(async (intent) => {
    try {
      await window.store.claim(intent, "images", new AbortController().signal);
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(error).toBe("duplicate_request_mismatch");
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.originId,
    ),
  ).toEqual(winner);
});
test("an uncertain dispatched candidate cannot be erased by a different remote winner", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const claimed = await page.evaluate(
    (intent) =>
      window.store.claim(intent, "images", new AbortController().signal),
    intent,
  );
  const winner = prepareProvisioningFunctionStage({
    ...intent,
    deploymentId: "00000000-0000-4000-8000-000000000004",
  });
  const error = await page.evaluate(async (winner) => {
    try {
      await window.store.recover(winner, new AbortController().signal);
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, winner);
  expect(error).toBe("duplicate_request_mismatch");
  expect(await prepare(page)).toEqual(claimed);
});
test("remote receipts merge monotonically and stale snapshots cannot erase them", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  expect(await recover(page, known)).toEqual(known);
  expect(await recover(page, prepared)).toEqual(known);
  await open(page);
  expect(await prepare(page)).toEqual(known);
});
test("concurrent tabs merge independent observations through committed transactions", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await open(page);
  await open(other);
  const second = observeProvisioningFunctionStage(
    markProvisioningFunctionStageDispatched(prepared, "image-cleanup"),
    {
      ...receipt,
      service: "image-cleanup",
      id: "synthetic-image-cleanup",
      slug: "eb-image-cleanup",
      verifyJwt: false,
    },
  );
  await Promise.all([recover(page, known), recover(other, second)]);
  const saved = await prepare(page);
  expect(saved.stages.images).toEqual(known.stages.images);
  expect(saved.stages["image-cleanup"]).toEqual(second.stages["image-cleanup"]);
  await other.close();
});
test("lost recovery acknowledgment preserves the committed remote original on reload", async ({
  page,
}) => {
  await open(page);
  const error = await page.evaluate(async (remote) => {
    window.fault.mode = "lose-commit";
    try {
      await window.store.recover(remote, new AbortController().signal);
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, known);
  expect(error).toBe("cancelled");
  await open(page);
  expect(await prepare(page)).toEqual(known);
});

function publicationRecords() {
  let complete = prepared;
  for (const { service, slug, verifyJwt } of hostedFunctionCatalog)
    complete = observeProvisioningFunctionStage(
      markProvisioningFunctionStageDispatched(complete, service),
      {
        ...receipt,
        service,
        slug,
        verifyJwt,
        id: "synthetic-" + service,
        bundleSha256: "opaque-" + service,
      },
    );
  const claimed = markProvisioningFunctionPublicationDispatched(complete),
    matched = parseProvisioningFunctionStageRecord({
      ...claimed,
      publication: { dispatched: true, matched: true },
    });
  return { complete, claimed, matched };
}
test("publication uncertainty and matched history survive stale browser recovery and reload", async ({
  page,
}) => {
  const { complete, claimed, matched } = publicationRecords();
  await open(page);
  expect(await recover(page, complete)).toEqual(complete);
  expect(await recover(page, claimed)).toEqual(claimed);
  expect(await recover(page, prepared)).toEqual(claimed);
  await open(page);
  expect(await prepare(page)).toEqual(claimed);
  expect(await recover(page, matched)).toEqual(matched);
  expect(await recover(page, claimed)).toEqual(matched);
  await open(page);
  expect(await prepare(page)).toEqual(matched);
});
test("concurrent tabs cannot erase matched publication with older complete receipts", async ({
  page,
  context,
}) => {
  const { complete, matched } = publicationRecords(),
    other = await context.newPage();
  await open(page);
  await open(other);
  await Promise.all([recover(page, matched), recover(other, complete)]);
  expect(await prepare(page)).toEqual(matched);
  expect(await prepare(other)).toEqual(matched);
  await other.close();
});
test("a lost publication recovery acknowledgment retains the committed marker on reload", async ({
  page,
}) => {
  const { claimed } = publicationRecords();
  await open(page);
  const error = await page.evaluate(async (value) => {
    window.fault.mode = "lose-commit";
    try {
      await window.store.recover(value, new AbortController().signal);
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, claimed);
  expect(error).toBe("cancelled");
  await open(page);
  expect(await prepare(page)).toEqual(claimed);
});
test("publication recovery rejects malformed progress without corrupting the committed original", async ({
  page,
}) => {
  await open(page);
  await prepare(page);
  const error = await page.evaluate(async (value) => {
    try {
      await window.store.recover(
        { ...value, publication: { dispatched: true, matched: true } },
        new AbortController().signal,
      );
      return "none";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, prepared);
  expect(error).toBe("invalid_input");
  expect(await prepare(page)).toEqual(prepared);
});
