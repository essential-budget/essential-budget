import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type {
  OwnerRecoveryBrowserFactory,
  OwnerRecoverySessionFactory,
} from "../../packages/platform/probes/owner-recovery-browser.js";
import type { BrowserInstanceOwnerRecoveryView } from "../../packages/platform/src/browser-instance-owner-recovery-view.js";
import { parseInstanceOwnerRecoveryRequest } from "../../packages/core/src/instance-owner-recovery.js";
import {
  ownerRecoveryId as id,
  ownerRecoveryIntent as intent,
  ownerRecoveryReceipt as receipt,
} from "../../packages/platform/tests/instance-owner-recovery-fixture.js";

declare const window: {
  __EB_OWNER_RECOVERY__: OwnerRecoveryBrowserFactory;
  __EB_OWNER_SESSION__: OwnerRecoverySessionFactory;
  ownerController: ReturnType<OwnerRecoveryBrowserFactory>;
  ownerSession: ReturnType<OwnerRecoverySessionFactory>;
  ownerView: BrowserInstanceOwnerRecoveryView;
  ownerPending: Promise<unknown>;
  ownerStorageBlocked: boolean;
};
declare const localStorage: Storage;
declare const sessionStorage: Storage;
declare const Storage: { prototype: Storage };
declare function addEventListener(
  type: "storage",
  listener: (event: { key: string | null }) => void,
): void;
declare function removeEventListener(
  type: "storage",
  listener: (event: { key: string | null }) => void,
): void;
const connection = {
  id: id(1),
  name: "Synthetic group",
  projectReference: intent.projectReference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const credential = {
    projectReference: connection.projectReference,
    managementToken: "synthetic-transient-proof",
  },
  lookup = {
    ...credential,
    command: "instance-owner-recovery.lookup",
    requestId: id(6),
    email: intent.target.email,
  },
  origin = "https://owner-recovery.example.test",
  endpoint = `https://${connection.projectReference}.supabase.co/functions/v1/instance-owner-recovery`,
  headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "apikey, content-type, accept",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/instance-owner-recovery-browser", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/owner-recovery-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-owner-recovery-browser/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-owner-recovery-browser/browser-probe.js",
    "utf8",
  );
});
async function fixture(page: Page) {
  await page.route("**/*", async (route) => {
    if (route.request().url() === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Owner recovery composition fixture</title><script src="/entry.js"></script></html>',
      });
    else if (route.request().url() === origin + "/entry.js")
      await route.fulfill({ contentType: "text/javascript", body: bundle });
    else await route.abort();
  });
}
test.beforeEach(async ({ page }) => fixture(page));
async function open(page: Page, selected = connection) {
  await page.goto(origin);
  await page.evaluate((connection) => {
    window.ownerSession = window.__EB_OWNER_SESSION__({
      storage: localStorage,
      mutationStorage: localStorage,
      fetch: (url, init) => fetch(url, init),
      storageChanges(listener) {
        const change = (event: { key: string | null }) => listener(event.key);
        addEventListener("storage", change);
        return () => removeEventListener("storage", change);
      },
    });
    window.ownerSession.select(connection);
  }, selected);
  await expect
    .poll(() => page.evaluate(() => window.ownerSession.getSnapshot().status))
    .toBe("signed-out");
  await page.evaluate(() => {
    window.ownerView = window.ownerSession.ownerRecovery();
  });
}
async function serve(
  page: Page,
  handler?: (route: Route, command: string) => Promise<void>,
) {
  const posts: {
    body: ReturnType<typeof parseInstanceOwnerRecoveryRequest>;
    headers: Record<string, string>;
  }[] = [];
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const body = parseInstanceOwnerRecoveryRequest(
      route.request().postDataJSON(),
      connection.projectReference,
    );
    posts.push({ body, headers: route.request().headers() });
    if (handler) await handler(route, body.command);
    else await respond(route);
  });
  return posts;
}
async function respond(route: Route) {
  const request = parseInstanceOwnerRecoveryRequest(
    route.request().postDataJSON(),
    connection.projectReference,
  );
  await route.fulfill({
    status: 200,
    headers,
    contentType: "application/json",
    body: JSON.stringify(
      request.command === "instance-owner-recovery.lookup"
        ? {
            command: request.command,
            projectReference: request.projectReference,
            requestId: request.requestId,
            email: request.email,
            instanceId: intent.instanceId,
            status: "found",
            target: intent.target,
          }
        : { ...receipt, requestId: request.requestId, target: request.target },
    ),
  });
}
async function select(page: Page) {
  await page.evaluate(
    (request) => window.ownerView.ownerLookup.lookup(request),
    lookup,
  );
}
async function issue(page: Page) {
  return page.evaluate(
    async ({ requestId, credential }) => {
      try {
        return await window.ownerView.issue(requestId, credential);
      } catch (error) {
        return error;
      }
    },
    { requestId: intent.requestId, credential },
  );
}

test("signed-out loss survives native reload and reads the exact original with fresh proof", async ({
  page,
}) => {
  const posts = await serve(page, async (route, command) => {
    if (command === "instance-owner-recovery.issue")
      await route.abort("failed");
    else await respond(route);
  });
  await open(page);
  await select(page);
  expect(await issue(page)).toMatchObject({
    code: "transport_outcome_unknown",
  });
  await open(page);
  expect(await page.evaluate(() => window.ownerView.recover())).toMatchObject({
    entries: [{ receipt: null, hasMaterial: false }],
  });
  expect(posts).toHaveLength(2);
  expect(
    await page.evaluate(
      ({ instanceId, requestId, credential }) =>
        window.ownerView.checkOriginal(instanceId, requestId, credential),
      {
        instanceId: intent.instanceId,
        requestId: intent.requestId,
        credential: { ...credential, managementToken: "replacement-proof" },
      },
    ),
  ).toEqual(receipt);
  const original = posts[1]!.body;
  expect(posts[2]!.body).toEqual({
    ...original,
    command: "instance-owner-recovery.read",
    managementToken: "replacement-proof",
  });
  for (const post of posts) {
    expect(post.headers.authorization).toBeUndefined();
    expect(post.headers.apikey).toBe(connection.publishableKey);
  }
  const stored = await page.evaluate(() => ({
    values: Object.values(localStorage),
    session: sessionStorage.length,
  }));
  expect(stored.values).toHaveLength(2);
  expect(stored.session).toBe(0);
  expect(JSON.stringify(stored)).not.toContain(credential.managementToken);
  expect(JSON.stringify(stored)).not.toContain("replacement-proof");
  expect(
    await page.evaluate(
      () => window.ownerView.getSnapshot().entries[0]?.hasMaterial,
    ),
  ).toBe(false);
});

test("Auth changes retire private material while retaining this connection's history", async ({
  page,
}) => {
  const posts = await serve(page);
  await open(page);
  await page.evaluate((connection) => {
    window.ownerSession.dispose();
    window.ownerController = window.__EB_OWNER_RECOVERY__({
      connection,
      storage: localStorage,
      fetch: (url, init) => fetch(url, init),
    });
    window.ownerView = window.ownerController.current();
  }, connection);
  await select(page);
  expect(await issue(page)).toEqual(receipt);
  expect(
    await page.evaluate(
      () => window.ownerView.getSnapshot().entries[0]?.hasMaterial,
    ),
  ).toBe(true);
  for (const identity of [
    { userId: id(8), sessionId: id(9) },
    { userId: id(8), sessionId: id(10) },
    { userId: id(11), sessionId: id(12) },
    null,
  ]) {
    const state = await page.evaluate((identity) => {
      window.ownerController.change(
        identity
          ? { status: "authenticated", identity: { ...identity, email: null } }
          : { status: "signed-out" },
      );
      const prior = window.ownerView.getSnapshot();
      window.ownerView = window.ownerController.current();
      const current = window.ownerView.recover();
      window.ownerController.change(
        identity
          ? { status: "authenticated", identity: { ...identity, email: null } }
          : { status: "signed-out" },
      );
      return {
        prior,
        current,
        stable: window.ownerView === window.ownerController.current(),
      };
    }, identity);
    expect(state).toMatchObject({
      prior: { status: "closed", entries: [] },
      current: { entries: [{ receipt, hasMaterial: false }] },
      stable: true,
    });
  }
  expect(posts).toHaveLength(2);
});

for (const action of ["disconnect", "signOut"] as const) {
  test(`native pending issuance retires on ${action} and cannot repopulate its old view`, async ({
    page,
  }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const posts = await serve(page, async (route, command) => {
      if (command === "instance-owner-recovery.issue") await held;
      await respond(route).catch(() => {});
    });
    try {
      await open(page);
      await select(page);
      await page.evaluate(
        ({ requestId, credential }) => {
          window.ownerPending = window.ownerView
            .issue(requestId, credential)
            .then(
              (value) => value,
              (error: unknown) => error,
            );
        },
        { requestId: intent.requestId, credential },
      );
      await expect.poll(() => posts.length).toBe(2);
      await page.evaluate((action) => window.ownerSession[action](), action);
      expect(await page.evaluate(() => window.ownerPending)).toMatchObject({
        code: "transport_outcome_unknown",
      });
      release();
      expect(
        await page.evaluate(() => window.ownerView.getSnapshot()),
      ).toMatchObject({ status: "closed", entries: [] });
      await open(page);
      expect(
        await page.evaluate(() => window.ownerView.recover()),
      ).toMatchObject({ entries: [{ receipt: null, hasMaterial: false }] });
      expect(posts).toHaveLength(2);
    } finally {
      release();
    }
  });
}

test("a real cross-tab Storage clear retires the selected view", async ({
  page,
  context,
}) => {
  const posts = await serve(page);
  await open(page);
  await select(page);
  expect(await issue(page)).toEqual(receipt);
  const other = await context.newPage();
  await fixture(other);
  await other.goto(origin);
  await other.evaluate(() => localStorage.clear());
  await expect
    .poll(() => page.evaluate(() => window.ownerView.getSnapshot().status))
    .toBe("closed");
  await expect
    .poll(() => page.evaluate(() => window.ownerSession.getSnapshot().status))
    .toBe("signed-out");
  expect(
    await page.evaluate(
      () => window.ownerSession.ownerRecovery().recover().entries,
    ),
  ).toEqual([]);
  expect(posts).toHaveLength(2);
  await other.close();
});

test("native receipt storage failure repairs locally and connection replacement isolates history", async ({
  page,
}) => {
  const posts = await serve(page);
  await open(page);
  await page.evaluate((connection) => {
    window.ownerSession.dispose();
    const set = Storage.prototype.setItem;
    window.ownerStorageBlocked = true;
    Storage.prototype.setItem = function (key, value) {
      if (window.ownerStorageBlocked && value.includes('"issuedAt"'))
        throw new DOMException(
          "Synthetic storage failure",
          "QuotaExceededError",
        );
      set.call(this, key, value);
    };
    window.ownerController = window.__EB_OWNER_RECOVERY__({
      connection,
      storage: localStorage,
      fetch: (url, init) => fetch(url, init),
    });
    window.ownerView = window.ownerController.current();
  }, connection);
  await select(page);
  expect(await issue(page)).toEqual(receipt);
  expect(
    await page.evaluate(() => window.ownerView.getSnapshot()),
  ).toMatchObject({
    recoveryError: true,
    entries: [{ receiptSaved: false, receipt }],
  });
  expect(
    await page.evaluate(({ instanceId, requestId }) => {
      window.ownerStorageBlocked = false;
      return window.ownerView.repairReceipt(instanceId, requestId);
    }, intent),
  ).toEqual(receipt);
  expect(posts).toHaveLength(2);
  await open(page, { ...connection, id: id(20) });
  expect(await page.evaluate(() => window.ownerView.recover().entries)).toEqual(
    [],
  );
  await open(page);
  expect(await page.evaluate(() => window.ownerView.recover())).toMatchObject({
    recoveryError: false,
    entries: [{ receipt, receiptSaved: true, hasMaterial: false }],
  });
  expect(posts).toHaveLength(2);
});
