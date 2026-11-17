import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { ProvisioningProjectStore } from "../../packages/platform/src/provisioning-project-store.js";
import type { ProvisioningProjectCoordinator } from "../../packages/platform/src/provisioning-project-coordinator.js";
import type {
  ProvisioningStoreBrowserProbe,
  ProvisioningStoreFault,
} from "../../packages/platform/probes/provisioning-store-browser.js";
import type { ArchiveIndexFactory } from "../../packages/platform/src/browser-archive-index-ports.js";
declare const indexedDB: ArchiveIndexFactory;
declare const window: {
  __EB_PROVISIONING_STORE__: ProvisioningStoreBrowserProbe;
  store: ProvisioningProjectStore;
  owner: AbortController | undefined;
  fault: ProvisioningStoreFault;
  coordinator: ProvisioningProjectCoordinator;
};
const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-organization",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const identity = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: intent.organizationSlug,
  region: intent.region,
  name: "essential-budget-" + intent.runId,
  createdAt: "2026-11-16T12:01:00.000Z",
};
const prepared = { format: 1, intent, dispatched: false, project: null },
  dispatched = { ...prepared, dispatched: true },
  observed = { ...dispatched, project: identity };
const origin = "https://provisioning.example.test";
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/provisioning-project-store", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/provisioning-store-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/provisioning-project-store/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/provisioning-project-store/browser-probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ context }) => {
  await context.route("**/*", async (route) => {
    if (route.request().url() === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Provisioning storage fixture</title></html>',
      });
    else await route.abort();
  });
});
async function open(page: Page) {
  await page.goto(origin);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async () => {
    window.owner?.abort();
    const owner = new AbortController();
    window.owner = owner;
    window.fault = {
      mode: "none",
      cancel: () => owner.abort(),
      durabilities: [],
    };
    window.store = await window.__EB_PROVISIONING_STORE__.open(
      window.__EB_PROVISIONING_STORE__.wrapFactory(indexedDB, window.fault),
      owner.signal,
    );
    window.coordinator = window.__EB_PROVISIONING_STORE__.coordinate(
      {},
      {
        store: window.store,
        fetch: globalThis.fetch.bind(globalThis),
        random: globalThis.crypto,
      },
      owner.signal,
    );
  });
}

for (const loseResponse of [false, true])
  test(`coordinated competing tabs send one POST and reload the original (lost response: ${loseResponse})`, async ({
    context,
    page,
  }) => {
    let posts = 0;
    const wire = {
      ref: identity.reference,
      organization_slug: intent.organizationSlug,
      name: identity.name,
      region: intent.region,
      created_at: identity.createdAt,
      status: "COMING_UP",
    };
    await context.route("https://api.supabase.com/**", async (route) => {
      const request = route.request(),
        url = request.url();
      const headers = {
        "access-control-allow-origin": origin,
        "access-control-allow-headers":
          "authorization,content-type,cache-control",
        "access-control-allow-methods": "GET,POST,OPTIONS",
      };
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers });
        return;
      }
      let json: unknown;
      if (request.method() === "POST") {
        posts++;
        // Independent read in another connection must already see committed dispatch.
        expect(
          await page.evaluate(
            (runId) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, runId),
            intent.runId,
          ),
        ).toMatchObject({ dispatched: true });
        expect(request.postDataJSON()).toMatchObject({
          name: identity.name,
          organization_slug: intent.organizationSlug,
          db_pass: expect.stringMatching(/^[a-f0-9]{64}$/),
          db_sql: expect.stringContaining("CREATE SCHEMA eb_setup;"),
        });
        if (loseResponse) {
          await route.abort();
          return;
        }
        json = wire;
      } else if (url.endsWith("/organizations/" + intent.organizationSlug))
        json = {
          id: "synthetic-id",
          name: "Synthetic organization",
          plan: "free",
        };
      else if (url.includes("available-regions"))
        json = {
          all: {
            specific: [
              {
                code: intent.region,
                name: "East US",
                type: "specific",
                provider: "AWS",
              },
            ],
          },
        };
      else if (url.includes("/projects?"))
        json = {
          projects: [{ ...wire, is_branch: false }],
          pagination: { offset: 0, limit: 100, count: 1 },
        };
      else if (url.includes("/health?"))
        json = ["auth", "db", "rest", "storage", "realtime"].map((name) => ({
          name,
          status: "ACTIVE_HEALTHY",
        }));
      else json = wire;
      await route.fulfill({
        status: request.method() === "POST" ? 201 : 200,
        headers,
        json,
      });
    });
    const other = await context.newPage();
    await open(page);
    await open(other);
    const results = await Promise.all(
      [page, other].map((tab) =>
        tab.evaluate(async (intent) => {
          const credential = { managementToken: "sbp_fc_synthetic_only" },
            signal = new AbortController().signal;
          const review = await window.coordinator.review(
            intent,
            credential,
            signal,
          );
          try {
            return {
              record: await window.coordinator.create(
                { review, acceptOrganizationPlan: true },
                credential,
                signal,
              ),
            };
          } catch (error) {
            return {
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }, intent),
      ),
    );
    expect(results.filter((value) => value.record !== undefined)).toHaveLength(
      loseResponse ? 0 : 1,
    );
    expect(
      results.filter((value) => value.error === "retry_later"),
    ).toHaveLength(loseResponse ? 1 : 0);
    expect(
      results.filter((value) => value.error === "duplicate_request_mismatch"),
    ).toHaveLength(1);
    expect(posts).toBe(1);
    expect(
      await page.evaluate(
        (runId) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, runId),
        intent.runId,
      ),
    ).toEqual(loseResponse ? dispatched : observed);
    await open(page);
    expect(
      await page.evaluate(
        (intent) =>
          window.coordinator.reconcile(
            intent,
            { managementToken: "sbp_fc_synthetic_only" },
            new AbortController().signal,
          ),
        intent,
      ),
    ).toMatchObject({
      status: "observed",
      record: observed,
      health: { ready: true },
    });
    expect(
      await page.evaluate(
        (runId) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, runId),
        intent.runId,
      ),
    ).toEqual(observed);
    expect(posts).toBe(1);
    await other.close();
  });
test("committed public progress survives reload and stale preparation preserves the original", async ({
  page,
}) => {
  await open(page);
  expect(
    await page.evaluate(
      (intent) => window.store.prepare(intent, new AbortController().signal),
      intent,
    ),
  ).toEqual(prepared);
  expect(
    await page.evaluate(
      (intent) => window.store.claim(intent, new AbortController().signal),
      intent,
    ),
  ).toEqual(dispatched);
  expect(
    await page.evaluate(
      ({ intent, identity }) =>
        window.store.observe(intent, identity, new AbortController().signal),
      { intent, identity },
    ),
  ).toEqual(observed);
  await open(page);
  expect(
    await page.evaluate(
      (intent) => window.store.prepare(intent, new AbortController().signal),
      intent,
    ),
  ).toEqual(observed);
  expect(
    await page.evaluate(
      (intent) => window.store.claim(intent, new AbortController().signal),
      intent,
    ),
  ).toBeNull();
  expect(
    await page.evaluate(() => window.store.list(new AbortController().signal)),
  ).toEqual([observed]);
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, id),
      intent.runId,
    ),
  ).toEqual(observed);
  expect(
    await page.evaluate(() =>
      window.fault.durabilities.every((value) => value === "strict"),
    ),
  ).toBe(true);
});
test("simultaneous tabs grant exactly one claim after a transaction commits", async ({
  context,
  page,
}) => {
  const other = await context.newPage();
  await open(page);
  await open(other);
  await page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
  const claims = await Promise.all(
    [page, other].map((tab) =>
      tab.evaluate(
        (intent) => window.store.claim(intent, new AbortController().signal),
        intent,
      ),
    ),
  );
  expect(claims.filter((value) => value !== null)).toEqual([dispatched]);
  expect(claims.filter((value) => value === null)).toHaveLength(1);
  for (const tab of [page, other])
    expect(
      await tab.evaluate(
        (id) => window.store.read(id, new AbortController().signal),
        intent.runId,
      ),
    ).toEqual(dispatched);
  await other.close();
});
test("aborting after write success does not grant an uncommitted claim", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
  const failure = await page.evaluate(async (intent) => {
    window.fault.mode = "abort-write";
    try {
      await window.store.claim(intent, new AbortController().signal);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(failure).toBe("retry_later");
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, id),
      intent.runId,
    ),
  ).toEqual(prepared);
  await page.evaluate(() => {
    window.fault.mode = "none";
  });
  expect(
    await page.evaluate(
      (intent) => window.store.claim(intent, new AbortController().signal),
      intent,
    ),
  ).toEqual(dispatched);
});
test("a lost commit acknowledgment preserves the dispatch marker and prevents a second claim", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
  const failure = await page.evaluate(async (intent) => {
    window.fault.mode = "lose-commit";
    try {
      await window.store.claim(intent, new AbortController().signal);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(failure).toBe("cancelled");
  await open(page);
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.runId,
    ),
  ).toEqual(dispatched);
  expect(
    await page.evaluate(
      (intent) => window.store.claim(intent, new AbortController().signal),
      intent,
    ),
  ).toBeNull();
});
test("refused writes preserve previous progress and expose no native diagnostic", async ({
  page,
}) => {
  await open(page);
  const failure = await page.evaluate(async (intent) => {
    window.fault.mode = "fail-write";
    try {
      await window.store.prepare(intent, new AbortController().signal);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(failure).toBe("retry_later");
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.runId,
    ),
  ).toBeNull();
  await page.evaluate(() => {
    window.fault.mode = "none";
  });
  expect(
    await page.evaluate(
      (intent) => window.store.prepare(intent, new AbortController().signal),
      intent,
    ),
  ).toEqual(prepared);
});
test("corrupt records remain intact and cannot be replaced by a fresh intent", async ({
  page,
}) => {
  await open(page);
  const corrupt = {
    ...prepared,
    managementToken: "synthetic-private-material",
  };
  await page.evaluate(
    ({ id, corrupt }) =>
      window.__EB_PROVISIONING_STORE__.raw(indexedDB, id, corrupt),
    { id: intent.runId, corrupt },
  );
  const failures = await page.evaluate(async (intent) => {
    const values: string[] = [];
    for (const work of [
      () => window.store.read(intent.runId, new AbortController().signal),
      () => window.store.list(new AbortController().signal),
      () => window.store.prepare(intent, new AbortController().signal),
    ]) {
      try {
        await work();
        values.push("accepted");
      } catch (error) {
        values.push(error instanceof Error ? error.message : String(error));
      }
    }
    return values;
  }, intent);
  expect(failures).toEqual(["invalid_input", "invalid_input", "invalid_input"]);
  expect(
    await page.evaluate(
      (id) => window.__EB_PROVISIONING_STORE__.raw(indexedDB, id),
      intent.runId,
    ),
  ).toEqual(corrupt);
});
test("unclaimed observations and conflicting intent cannot alter persisted progress", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
  const failures = await page.evaluate(
    async ({ intent, identity }) => {
      const values: string[] = [];
      for (const work of [
        () =>
          window.store.observe(intent, identity, new AbortController().signal),
        () =>
          window.store.claim(
            { ...intent, groupName: "Changed" },
            new AbortController().signal,
          ),
      ]) {
        try {
          await work();
          values.push("accepted");
        } catch (error) {
          values.push(error instanceof Error ? error.message : String(error));
        }
      }
      return values;
    },
    { intent, identity },
  );
  expect(failures).toEqual(["invalid_input", "duplicate_request_mismatch"]);
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.runId,
    ),
  ).toEqual(prepared);
});
test("owner retirement closes the store while committed progress remains recoverable", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    (intent) => window.store.prepare(intent, new AbortController().signal),
    intent,
  );
  const failure = await page.evaluate(async (intent) => {
    window.owner!.abort();
    try {
      await window.store.claim(intent, new AbortController().signal);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, intent);
  expect(failure).toBe("cancelled");
  await open(page);
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.runId,
    ),
  ).toEqual(prepared);
});

test("missing intent and null observations cannot claim creation", async ({
  page,
}) => {
  await open(page);
  expect(
    await page.evaluate(() => window.store.list(new AbortController().signal)),
  ).toEqual([]);
  const failures = await page.evaluate(
    async ({ intent, identity }) => {
      const values: string[] = [];
      for (const work of [
        () => window.store.claim(intent, new AbortController().signal),
        () =>
          window.store.observe(intent, identity, new AbortController().signal),
        () => window.store.observe(intent, null, new AbortController().signal),
      ]) {
        try {
          await work();
          values.push("accepted");
        } catch (error) {
          values.push(error instanceof Error ? error.message : String(error));
        }
      }
      return values;
    },
    { intent, identity },
  );
  expect(failures).toEqual(["not_found", "not_found", "invalid_input"]);
  expect(
    await page.evaluate(() => window.store.list(new AbortController().signal)),
  ).toEqual([]);
});

test("captures intent before a caller changes its input and refuses a conflicting observed project", async ({
  page,
}) => {
  await open(page);
  expect(
    await page.evaluate(async (intent) => {
      const mutable = { ...intent };
      const pending = window.store.prepare(
        mutable,
        new AbortController().signal,
      );
      mutable.groupName = "Changed after dispatch";
      return pending;
    }, intent),
  ).toEqual(prepared);
  await page.evaluate(
    (intent) => window.store.claim(intent, new AbortController().signal),
    intent,
  );
  await page.evaluate(
    ({ intent, identity }) =>
      window.store.observe(intent, identity, new AbortController().signal),
    { intent, identity },
  );
  const failure = await page.evaluate(
    async ({ intent, identity }) => {
      try {
        await window.store.observe(
          intent,
          { ...identity, reference: "b".repeat(20) },
          new AbortController().signal,
        );
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    { intent, identity },
  );
  expect(failure).toBe("duplicate_request_mismatch");
  expect(
    await page.evaluate(
      (id) => window.store.read(id, new AbortController().signal),
      intent.runId,
    ),
  ).toEqual(observed);
});
