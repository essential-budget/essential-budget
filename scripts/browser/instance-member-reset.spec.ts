import { expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { MemberResetBrowserProbe } from "../../packages/platform/probes/member-reset-browser.js";
import type { BrowserInstanceMemberReset } from "../../packages/platform/src/browser-instance-member-reset.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import {
  createAdmissionBrowserFixture,
  admissionConnection,
} from "./instance-admission-fixture.js";
import { id } from "../tests/mutation-fixture.js";

declare const window: {
  __EB_MEMBER_RESET_BROWSER__: MemberResetBrowserProbe;
  retainedMemberReset: BrowserInstanceMemberReset;
  failResetStorage: boolean;
};
declare const localStorage: Storage;
declare const Storage: { prototype: Storage };
let state:
  Awaited<ReturnType<typeof createAdmissionBrowserFixture>> | undefined;
let bundle: string, errors: string[];
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
test.beforeAll(() => {
  mkdirSync(".local/instance-member-reset-browser", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/member-reset-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-member-reset-browser/probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-member-reset-browser/probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.failResetStorage = false;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        window.failResetStorage &&
        key.startsWith("essential-budget:instance-member-reset-issue:")
      )
        throw new Error("Synthetic reset storage unavailable");
      set.call(this, key, value);
    };
  });
});
test.afterEach(async ({ context }) => {
  try {
    expect(errors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    await state?.dispose();
    state = undefined;
  }
});
async function open(page: Page, signIn = true) {
  const origin = origins.get(page.context());
  if (!origin) throw new Error("Synthetic browser origin missing");
  await page.route(origin + "/synthetic-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="en"><title>Reset composition fixture</title><script src="/synthetic-reset-entry.js"></script></html>',
    }),
  );
  await page.route(origin + "/synthetic-reset-entry.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: bundle }),
  );
  await page.goto(origin + "/synthetic-reset");
  await page.evaluate(
    (connection) => window.__EB_MEMBER_RESET_BROWSER__.select(connection),
    admissionConnection,
  );
  if (signIn) {
    await expect
      .poll(() =>
        page.evaluate(
          () => window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
        ),
      )
      .toBe("signed-out");
    await page.evaluate(() =>
      window.__EB_MEMBER_RESET_BROWSER__.signIn({
        email: "member1@example.test",
        password: "administrator password",
      }),
    );
  }
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
      ),
    )
    .toBe("ready");
}
async function start(page: Page) {
  state = await createAdmissionBrowserFixture();
  await state.connect(page);
  await open(page);
}
async function selectMember(page: Page) {
  await page.evaluate(async () => {
    const owner =
      window.__EB_MEMBER_RESET_BROWSER__.ready().instanceMemberResets;
    if (!owner) throw new Error("Synthetic reset owner missing");
    window.retainedMemberReset = owner;
    await owner.memberLookup.lookup({ email: " MEMBER2@EXAMPLE.TEST " });
  });
}

test("actual browser storage retains only digest intent and a historical receipt across reload", async ({
  page,
}) => {
  await start(page);
  await selectMember(page);
  const result = await page.evaluate(async (requestId) => {
    const owner = window.retainedMemberReset,
      receipt = await owner.issue(requestId),
      token = owner.issuedMaterial(requestId, receipt.issuedAt).token;
    const records: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith("essential-budget:instance-member-reset-issue:"))
        records.push(localStorage.getItem(key) ?? "");
    }
    return {
      count: records.length,
      private: records.some(
        (raw) =>
          raw.includes(token) ||
          raw.includes('"token"') ||
          raw.includes('"password"'),
      ),
      target: receipt.target.email,
    };
  }, id(4800));
  expect(result).toEqual({
    count: 2,
    private: false,
    target: "member2@example.test",
  });
  await page.reload();
  await page.evaluate(
    (connection) => window.__EB_MEMBER_RESET_BROWSER__.select(connection),
    admissionConnection,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
      ),
    )
    .toBe("ready");
  const recovered = await page.evaluate((requestId) => {
    const owner =
      window.__EB_MEMBER_RESET_BROWSER__.ready().instanceMemberResets!;
    owner.recover();
    return owner
      .getSnapshot()
      .entries.find((entry) => entry.requestId === requestId);
  }, id(4800));
  expect(recovered).toMatchObject({
    status: "observed",
    hasMaterial: false,
    receiptSaved: true,
  });
  expect(
    await state!.query(
      "SELECT count(*)::integer FROM eb_private.instance_member_resets;",
    ),
  ).toBe(1);
});
test("reload recovers a lost committed grant by read without issuing again", async ({
  page,
}) => {
  await start(page);
  await selectMember(page);
  state!.loseNextMemberResetReply();
  const error = await page.evaluate(async (requestId) => {
    try {
      await window.retainedMemberReset.issue(requestId);
      return null;
    } catch (failure) {
      return failure;
    }
  }, id(4800));
  expect(error).toMatchObject({ code: "transport_outcome_unknown" });
  await page.reload();
  await page.evaluate(
    (connection) => window.__EB_MEMBER_RESET_BROWSER__.select(connection),
    admissionConnection,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
      ),
    )
    .toBe("ready");
  const receipt = await page.evaluate(
    (requestId) =>
      window.__EB_MEMBER_RESET_BROWSER__
        .ready()
        .instanceMemberResets!.checkOriginal(requestId),
    id(4800),
  );
  expect(receipt).toMatchObject({
    requestId: id(4800),
    target: { userId: id(2) },
  });
  expect(
    state!.requests.filter((path) =>
      path.endsWith("/fn_instance_member_reset_issue"),
    ),
  ).toHaveLength(1);
  expect(
    state!.requests.filter((path) =>
      path.endsWith("/fn_instance_member_reset_issue_read"),
    ),
  ).toHaveLength(1);
  expect(
    await state!.query(
      "SELECT count(*)::integer FROM eb_private.instance_member_resets;",
    ),
  ).toBe(1);
});
test("another tab signing out retires lookup and raw grant ownership", async ({
  page,
  context,
}) => {
  await start(page);
  await selectMember(page);
  await page.evaluate(
    (requestId) => window.retainedMemberReset.issue(requestId),
    id(4800),
  );
  const second = await context.newPage();
  try {
    await open(second, false);
    await second.evaluate(() => window.__EB_MEMBER_RESET_BROWSER__.signOut());
    await expect
      .poll(() =>
        page.evaluate(
          () => window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
        ),
      )
      .toBe("signed-out");
    expect(
      await page.evaluate(() => ({
        grant: window.retainedMemberReset.getSnapshot(),
        lookup: window.retainedMemberReset.memberLookup.getSnapshot(),
      })),
    ).toMatchObject({
      grant: { status: "closed", entries: [], busy: false },
      lookup: { status: "closed", result: null },
    });
    expect(
      await state!.query(
        "SELECT count(*)::integer FROM eb_private.instance_member_resets;",
      ),
    ).toBe(1);
  } finally {
    await second.close();
  }
});
test("current SQL role loss removes reset administration while preserving ordinary budget access", async ({
  page,
}) => {
  await start(page);
  await selectMember(page);
  await page.evaluate(
    (requestId) => window.retainedMemberReset.issue(requestId),
    id(4800),
  );
  await state!.query(
    `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await page.evaluate(() => window.__EB_MEMBER_RESET_BROWSER__.refresh());
  expect(
    await page.evaluate(() => ({
      status: window.__EB_MEMBER_RESET_BROWSER__.getSnapshot().status,
      reset:
        window.__EB_MEMBER_RESET_BROWSER__.ready().instanceMemberResets !==
        undefined,
      budgets: window.__EB_MEMBER_RESET_BROWSER__.ready().budgets.getSnapshot()
        .rows.length,
      retired: window.retainedMemberReset.getSnapshot().status,
    })),
  ).toEqual({ status: "ready", reset: false, budgets: 1, retired: "closed" });
});
test("unavailable browser intent storage prevents dispatch and permits explicit retry after repair", async ({
  page,
}) => {
  await start(page);
  await selectMember(page);
  const failure = await page.evaluate(async (requestId) => {
    window.failResetStorage = true;
    try {
      await window.retainedMemberReset.issue(requestId);
      return null;
    } catch (error) {
      return error;
    }
  }, id(4800));
  expect(failure).toMatchObject({ code: "retry_later" });
  expect(
    state!.requests.filter((path) =>
      path.endsWith("/fn_instance_member_reset_issue"),
    ),
  ).toHaveLength(0);
  expect(
    await state!.query(
      "SELECT count(*)::integer FROM eb_private.instance_member_resets;",
    ),
  ).toBe(0);
  await page.evaluate(async (requestId) => {
    window.failResetStorage = false;
    await window.retainedMemberReset.issue(requestId);
  }, id(4800));
  expect(
    await state!.query(
      "SELECT count(*)::integer FROM eb_private.instance_member_resets;",
    ),
  ).toBe(1);
});
