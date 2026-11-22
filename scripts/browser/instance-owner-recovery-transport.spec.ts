import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { OwnerRecoveryTransportFactory } from "../../packages/platform/probes/owner-recovery-transport-browser.js";
import type { InstanceOwnerRecoveryTransport } from "../../packages/platform/src/hosted-instance-owner-recovery.js";

declare const window: {
  __EB_OWNER_RECOVERY_TRANSPORT_FACTORY__: OwnerRecoveryTransportFactory;
  resetTransport: InstanceOwnerRecoveryTransport;
  resetLifetime: AbortController;
  resetCaller: AbortController;
  resetPending: Promise<unknown>;
  resetDispatches: number;
  resetLastSignal: AbortSignal | null | undefined;
};
declare const localStorage: Storage;
declare const sessionStorage: Storage;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const connection = {
  id: id(1),
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = "https://reset.example.test",
  endpoint = `https://${connection.projectReference}.supabase.co/functions/v1/instance-owner-recovery`;
const intent = {
  command: "instance-owner-recovery.issue",
  projectReference: connection.projectReference,
  instanceId: id(4),
  requestId: id(3),
  target: {
    userId: id(2),
    userVersion: 1,
    membershipVersion: 2,
    email: "owner@example.test",
  },
  tokenDigest: "ab".repeat(32),
};
const issue = { ...intent, managementToken: "synthetic-transient-proof" },
  read = { ...issue, command: "instance-owner-recovery.read" },
  receipt = {
    command: intent.command,
    projectReference: intent.projectReference,
    instanceId: intent.instanceId,
    requestId: intent.requestId,
    resetId: id(5),
    target: intent.target,
    issuedAt: "2026-11-16T12:00:00.000Z",
    expiresAt: "2026-11-16T12:30:00.000Z",
    scopeRevision: 1,
  };
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/instance-owner-recovery-transport", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/owner-recovery-transport-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-owner-recovery-transport/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-owner-recovery-transport/browser-probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Reset transport fixture</title><script src="/entry.js"></script></html>',
      });
    else if (url === origin + "/entry.js")
      await route.fulfill({ contentType: "text/javascript", body: bundle });
    else await route.abort();
  });
  await page.goto(origin);
  await page.evaluate((selected) => {
    window.resetLifetime = new AbortController();
    window.resetCaller = new AbortController();
    window.resetDispatches = 0;
    window.resetTransport = window.__EB_OWNER_RECOVERY_TRANSPORT_FACTORY__({
      connection: selected,
      lifetime: window.resetLifetime.signal,
      fetch(url, init) {
        window.resetLastSignal = init.signal;
        return fetch(url, init);
      },
    });
  }, connection);
});
async function serve(page: Page, body: unknown, cache = true) {
  const posts: { body: unknown; headers: Record<string, string> }[] = [];
  await page.route(endpoint, async (route) => {
    const request = route.request();
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "apikey, content-type, accept",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      ...(cache ? { "Cache-Control": "no-store" } : {}),
    };
    if (request.method() === "OPTIONS")
      await route.fulfill({ status: 204, headers });
    else {
      posts.push({ body: request.postDataJSON(), headers: request.headers() });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers,
        body: JSON.stringify(body),
      });
    }
  });
  return posts;
}
test("native fetch sends one transient Management proof without session credentials or persistent material", async ({
  page,
}) => {
  const posts = await serve(page, receipt);
  const outcome = await page.evaluate(
    async (request) =>
      window.resetTransport.issue(request, {
        signal: window.resetCaller.signal,
        dispatched() {
          window.resetDispatches += 1;
        },
      }),
    issue,
  );
  expect(outcome).toEqual(receipt);
  expect(posts).toHaveLength(1);
  expect(posts[0]!.body).toEqual(issue);
  expect(posts[0]!.headers.apikey).toBe(connection.publishableKey);
  expect(posts[0]!.headers.authorization).toBeUndefined();
  expect(posts[0]!.headers.cookie).toBeUndefined();
  expect(posts[0]!.headers.referer).toBeUndefined();
  expect(
    await page.evaluate(() => ({
      dispatched: window.resetDispatches,
      cleaned: window.resetLastSignal?.aborted,
      local: localStorage.length,
      session: sessionStorage.length,
    })),
  ).toEqual({ dispatched: 1, cleaned: true, local: 0, session: 0 });
});
test("an exact original read permits absence without issuing a new grant", async ({
  page,
}) => {
  const posts = await serve(page, null);
  expect(
    await page.evaluate(
      async (request) =>
        window.resetTransport.read(request, {
          signal: window.resetCaller.signal,
        }),
      read,
    ),
  ).toBeNull();
  expect(posts.map((entry) => entry.body)).toEqual([read]);
  expect(await page.evaluate(() => window.resetDispatches)).toBe(0);
});
test("native composite cancellation preserves a dispatched issuance as uncertain", async ({
  page,
}) => {
  let pending: Route | undefined;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "OPTIONS")
      await route.fulfill({
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Headers": "apikey, content-type, accept",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
        },
      });
    else pending = route;
  });
  await page.evaluate((request) => {
    window.resetPending = window.resetTransport
      .issue(request, {
        signal: window.resetCaller.signal,
        dispatched() {
          window.resetDispatches += 1;
        },
      })
      .catch((error: unknown) => error);
  }, issue);
  await expect.poll(() => pending !== undefined).toBe(true);
  await page.evaluate(() => window.resetLifetime.abort());
  expect(await page.evaluate(() => window.resetPending)).toMatchObject({
    code: "transport_outcome_unknown",
    requestId: issue.requestId,
  });
  expect(await page.evaluate(() => window.resetLastSignal?.aborted)).toBe(true);
  await pending!.abort();
});
test("a response lacking no-store is uncertain and is never retried automatically", async ({
  page,
}) => {
  const posts = await serve(page, receipt, false);
  const outcome = await page.evaluate(
    async (request) =>
      window.resetTransport
        .issue(request, {
          signal: window.resetCaller.signal,
          dispatched() {
            window.resetDispatches += 1;
          },
        })
        .catch((error: unknown) => error),
    issue,
  );
  expect(outcome).toMatchObject({ code: "transport_outcome_unknown" });
  expect(posts).toHaveLength(1);
});

test("native lookup remains separate from issuance and correlates the selected target", async ({
  page,
}) => {
  const lookup = {
    command: "instance-owner-recovery.lookup",
    projectReference: connection.projectReference,
    requestId: id(6),
    email: intent.target.email,
    managementToken: issue.managementToken,
  };
  const found = {
    command: lookup.command,
    projectReference: connection.projectReference,
    requestId: lookup.requestId,
    instanceId: intent.instanceId,
    email: lookup.email,
    status: "found",
    target: intent.target,
  };
  const posts = await serve(page, found);
  expect(
    await page.evaluate(
      (request) =>
        window.resetTransport.lookup(request, {
          signal: window.resetCaller.signal,
        }),
      lookup,
    ),
  ).toEqual(found);
  expect(posts.map((entry) => entry.body)).toEqual([lookup]);
  expect(await page.evaluate(() => window.resetDispatches)).toBe(0);
});
test("a foreign project is rejected before native credential dispatch", async ({
  page,
}) => {
  const posts = await serve(page, receipt);
  const failure = await page.evaluate(
    (request) =>
      window.resetTransport
        .issue(request, {
          signal: window.resetCaller.signal,
          dispatched() {
            window.resetDispatches += 1;
          },
        })
        .catch((error: unknown) => error),
    { ...issue, projectReference: "b".repeat(20) },
  );
  expect(failure).toMatchObject({ code: "invalid_input" });
  expect(posts).toHaveLength(0);
  expect(await page.evaluate(() => window.resetDispatches)).toBe(0);
});
