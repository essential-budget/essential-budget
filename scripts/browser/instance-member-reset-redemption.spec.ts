import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { MemberResetRedemptionBrowserFactory } from "../../packages/platform/probes/member-reset-redemption-browser.js";
import type { InstanceMemberResetSession } from "../../packages/platform/src/instance-member-reset-session.js";
import {
  resetRecoveryId as id,
  resetCommitted as committed,
} from "../../packages/platform/tests/instance-member-reset-recovery-fixture.js";

declare const window: {
  __EB_MEMBER_RESET_REDEMPTION__: MemberResetRedemptionBrowserFactory;
  resetController: ReturnType<MemberResetRedemptionBrowserFactory>;
  resetOwner: InstanceMemberResetSession;
  resetPending: Promise<unknown>;
  resetStorageBlocked: boolean;
};
declare const localStorage: Storage;
declare const sessionStorage: Storage;
declare const Storage: { prototype: Storage };
const connection = {
  id: id(1),
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = "https://redemption.example.test",
  endpoint = `https://${connection.projectReference}.supabase.co/functions/v1/instance-member-reset`;
const request = {
  command: "instance-member-reset.redeem",
  requestId: committed.requestId,
  resetId: committed.resetId,
  token: "ab".repeat(32),
  password: "  synthetic chosen password  ",
};
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "apikey, content-type, accept",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/instance-member-reset-redemption", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/member-reset-redemption-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-member-reset-redemption/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-member-reset-redemption/browser-probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    if (route.request().url() === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Reset recovery composition fixture</title><script src="/entry.js"></script></html>',
      });
    else if (route.request().url() === origin + "/entry.js")
      await route.fulfill({ contentType: "text/javascript", body: bundle });
    else await route.abort();
  });
});
async function open(page: Page, selected = connection) {
  await page.goto(origin);
  await page.evaluate((connection) => {
    window.resetController = window.__EB_MEMBER_RESET_REDEMPTION__({
      connection,
      storage: localStorage,
      fetch: (url, init) => fetch(url, init),
    });
    window.resetOwner = window.resetController.current();
  }, selected);
}
async function serve(page: Page, handler: (route: Route) => Promise<void>) {
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "OPTIONS")
      await route.fulfill({ status: 204, headers });
    else await handler(route);
  });
}
async function respond(route: Route) {
  await route.fulfill({
    status: 200,
    headers,
    contentType: "application/json",
    body: JSON.stringify(committed),
  });
}
test("lost native fetch reply survives reload and permits only an explicit original read", async ({
  page,
}) => {
  const posts: unknown[] = [];
  await serve(page, async (route) => {
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) await route.abort("failed");
    else await respond(route);
  });
  await open(page);
  expect(
    await page.evaluate(async (request) => {
      try {
        return await window.resetOwner.redeem(request);
      } catch (error) {
        return error;
      }
    }, request),
  ).toMatchObject({ code: "transport_outcome_unknown" });
  await open(page);
  expect(await page.evaluate(() => window.resetOwner.recover())).toMatchObject({
    entries: [{ outcome: null }],
  });
  expect(
    await page.evaluate(async (request) => {
      try {
        return await window.resetOwner.redeem(request);
      } catch (error) {
        return error;
      }
    }, request),
  ).toMatchObject({ code: "transport_outcome_unknown" });
  expect(posts).toHaveLength(1);
  expect(
    await page.evaluate(
      async (request) =>
        window.resetOwner.checkOriginal(request.requestId, request.token),
      request,
    ),
  ).toEqual(committed);
  expect(posts).toEqual([
    request,
    {
      command: "instance-member-reset.recover",
      requestId: request.requestId,
      resetId: request.resetId,
      token: request.token,
    },
  ]);
  const stored = await page.evaluate(() => {
    const values: string[] = [];
    for (let index = 0; index < localStorage.length; index++)
      values.push(localStorage.getItem(localStorage.key(index)!)!);
    return { values, session: sessionStorage.length };
  });
  expect(stored.values).toHaveLength(2);
  expect(stored.session).toBe(0);
  expect(JSON.stringify(stored)).not.toContain(request.token);
  expect(JSON.stringify(stored)).not.toContain(request.password);
});
test("native account transitions retire old views and preserve separate signed-out history", async ({
  page,
}) => {
  let posts = 0;
  await serve(page, async (route) => {
    posts++;
    await respond(route);
  });
  await open(page);
  await page.evaluate(
    async (request) => window.resetOwner.redeem(request),
    request,
  );
  const transition = await page.evaluate(
    ({ userId, sessionId }) => {
      window.resetController.change({
        status: "authenticated",
        identity: { userId, sessionId, email: null },
      });
      const old = window.resetOwner.getSnapshot();
      window.resetOwner = window.resetController.current();
      const account = window.resetOwner.recover();
      window.resetController.change({
        status: "authenticated",
        identity: { userId, sessionId, email: null },
      });
      return {
        old,
        account,
        stable: window.resetOwner === window.resetController.current(),
      };
    },
    { userId: id(8), sessionId: id(9) },
  );
  expect(transition).toMatchObject({
    old: { status: "closed", entries: [] },
    account: { entries: [] },
    stable: true,
  });
  const restored = await page.evaluate(() => {
    window.resetController.change({ status: "signed-out" });
    window.resetOwner = window.resetController.current();
    return window.resetOwner.recover();
  });
  expect(restored.entries[0]?.outcome).toEqual(committed);
  expect(posts).toBe(1);
});
test("native fetch cancellation after identity replacement cannot repopulate the old view", async ({
  page,
}) => {
  let seen = false,
    release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await serve(page, async (route) => {
    seen = true;
    await held;
    await respond(route).catch(() => {});
  });
  try {
    await open(page);
    await page.evaluate((request) => {
      window.resetPending = window.resetOwner.redeem(request).then(
        (outcome) => outcome,
        (error: unknown) => error,
      );
    }, request);
    await expect.poll(() => seen).toBe(true);
    await page.evaluate(
      ({ userId, sessionId }) =>
        window.resetController.change({
          status: "authenticated",
          identity: { userId, sessionId, email: null },
        }),
      { userId: id(8), sessionId: id(9) },
    );
    expect(await page.evaluate(() => window.resetPending)).toMatchObject({
      code: "transport_outcome_unknown",
    });
    release();
    expect(
      await page.evaluate(() => window.resetOwner.getSnapshot()),
    ).toMatchObject({ status: "closed", entries: [] });
    expect(
      await page.evaluate(() => {
        window.resetController.change({ status: "signed-out" });
        return window.resetController.current().recover();
      }),
    ).toMatchObject({ entries: [{ outcome: null }] });
  } finally {
    release();
  }
});
test("a native outcome storage failure retains the result for explicit storage-only repair", async ({
  page,
}) => {
  let posts = 0;
  await serve(page, async (route) => {
    posts++;
    await respond(route);
  });
  await open(page);
  await page.evaluate((connection) => {
    window.resetController.dispose();
    const set = Storage.prototype.setItem;
    window.resetStorageBlocked = true;
    Storage.prototype.setItem = function (key, value) {
      if (window.resetStorageBlocked && value.includes('"state":"committed"'))
        throw new DOMException(
          "Synthetic storage failure",
          "QuotaExceededError",
        );
      set.call(this, key, value);
    };
    window.resetController = window.__EB_MEMBER_RESET_REDEMPTION__({
      connection,
      storage: localStorage,
      fetch: (url, init) => fetch(url, init),
    });
    window.resetOwner = window.resetController.current();
  }, connection);
  expect(
    await page.evaluate(
      async (request) => window.resetOwner.redeem(request),
      request,
    ),
  ).toEqual(committed);
  expect(
    await page.evaluate(() => window.resetOwner.getSnapshot()),
  ).toMatchObject({
    recoveryError: true,
    entries: [{ outcome: committed, outcomeSaved: false }],
  });
  expect(
    await page.evaluate(async (requestId) => {
      window.resetStorageBlocked = false;
      return window.resetOwner.repairOutcome(requestId);
    }, request.requestId),
  ).toEqual(committed);
  expect(posts).toBe(1);
  await open(page);
  expect(await page.evaluate(() => window.resetOwner.recover())).toMatchObject({
    recoveryError: false,
    entries: [{ outcome: committed, outcomeSaved: true }],
  });
});
test("connection replacement exposes only its own durable originals", async ({
  page,
}) => {
  let posts = 0;
  await serve(page, async (route) => {
    posts++;
    await respond(route);
  });
  await open(page);
  await page.evaluate(
    async (request) => window.resetOwner.redeem(request),
    request,
  );
  await open(page, { ...connection, id: id(20) });
  expect(
    await page.evaluate(() => window.resetOwner.recover().entries),
  ).toEqual([]);
  await open(page);
  expect(
    await page.evaluate(() => window.resetOwner.recover().entries[0]?.outcome),
  ).toEqual(committed);
  expect(posts).toBe(1);
});
