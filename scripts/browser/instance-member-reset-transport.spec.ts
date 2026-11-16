import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { MemberResetTransportFactory } from "../../packages/platform/probes/member-reset-transport-browser.js";
import type { InstanceMemberResetTransport } from "../../packages/platform/src/hosted-instance-member-reset.js";

declare const window: {
  __EB_MEMBER_RESET_TRANSPORT_FACTORY__: MemberResetTransportFactory;
  resetTransport: InstanceMemberResetTransport;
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
  endpoint = `https://${connection.projectReference}.supabase.co/functions/v1/instance-member-reset`;
const redeem = {
  command: "instance-member-reset.redeem",
  resetId: id(2),
  requestId: id(3),
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const recover = {
  command: "instance-member-reset.recover",
  resetId: id(2),
  requestId: id(3),
  token: redeem.token,
};
const absent = {
  command: "instance-member-reset.result",
  resetId: id(2),
  requestId: id(3),
  instanceId: id(4),
  state: "absent",
};
const committed = {
  ...absent,
  state: "committed",
  attemptedAt: "2026-11-16T12:00:00.000Z",
  committedAt: "2026-11-16T12:00:01.000Z",
};
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/instance-member-reset-transport", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/member-reset-transport-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-member-reset-transport/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-member-reset-transport/browser-probe.js",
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
    window.resetTransport = window.__EB_MEMBER_RESET_TRANSPORT_FACTORY__({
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
test("native fetch sends one transient reset without session credentials or persistent material", async ({
  page,
}) => {
  const posts = await serve(page, committed);
  const outcome = await page.evaluate(
    async (request) =>
      window.resetTransport.redeem(request, {
        signal: window.resetCaller.signal,
        dispatched() {
          window.resetDispatches += 1;
        },
      }),
    redeem,
  );
  expect(outcome).toEqual(committed);
  expect(posts).toHaveLength(1);
  expect(posts[0]!.body).toEqual(redeem);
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
test("recovery sends no password and an absent original does not cause redemption", async ({
  page,
}) => {
  const posts = await serve(page, absent);
  expect(
    await page.evaluate(
      async (request) =>
        window.resetTransport.recover(request, {
          signal: window.resetCaller.signal,
        }),
      recover,
    ),
  ).toEqual(absent);
  expect(posts.map((entry) => entry.body)).toEqual([recover]);
  expect(await page.evaluate(() => window.resetDispatches)).toBe(0);
});
test("native composite cancellation preserves a dispatched reset as uncertain", async ({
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
      .redeem(request, {
        signal: window.resetCaller.signal,
        dispatched() {
          window.resetDispatches += 1;
        },
      })
      .catch((error: unknown) => error);
  }, redeem);
  await expect.poll(() => pending !== undefined).toBe(true);
  await page.evaluate(() => window.resetLifetime.abort());
  expect(await page.evaluate(() => window.resetPending)).toMatchObject({
    code: "transport_outcome_unknown",
    requestId: redeem.requestId,
  });
  expect(await page.evaluate(() => window.resetLastSignal?.aborted)).toBe(true);
  await pending!.abort();
});
test("a response lacking no-store is uncertain and is never retried automatically", async ({
  page,
}) => {
  const posts = await serve(page, committed, false);
  const outcome = await page.evaluate(
    async (request) =>
      window.resetTransport
        .redeem(request, {
          signal: window.resetCaller.signal,
          dispatched() {
            window.resetDispatches += 1;
          },
        })
        .catch((error: unknown) => error),
    redeem,
  );
  expect(outcome).toMatchObject({ code: "transport_outcome_unknown" });
  expect(posts).toHaveLength(1);
});
