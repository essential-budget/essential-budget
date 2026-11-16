import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import type { MemberResetJournalBrowserProbe } from "../../packages/platform/probes/member-reset-journal-browser.js";
import type { InstanceMemberResetJournal } from "../../packages/platform/src/instance-member-reset-journal.js";
import {
  resetRecoveryScope as scope,
  resetRecoveryIntent as intent,
  resetOriginal as original,
  resetAbsent as absent,
  resetCommitted as committed,
  resetRecoveryId as id,
} from "../../packages/platform/tests/instance-member-reset-recovery-fixture.js";

declare const window: {
  __EB_MEMBER_RESET_JOURNAL__: MemberResetJournalBrowserProbe;
  resetJournal: InstanceMemberResetJournal;
  resetStorageBlocked: boolean;
};
declare const localStorage: Storage;
declare const Storage: { prototype: Storage };
const origin = "https://journal.example.test";
let bundle: string;
test.use({ trace: "retain-on-failure", screenshot: "only-on-failure" });
test.beforeAll(() => {
  mkdirSync(".local/instance-member-reset-journal", { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/member-reset-journal-browser.ts",
      "--target=browser",
      "--format=iife",
      "--outfile=.local/instance-member-reset-journal/browser-probe.js",
    ],
    { stdio: "pipe" },
  );
  bundle = readFileSync(
    ".local/instance-member-reset-journal/browser-probe.js",
    "utf8",
  );
});
test.beforeEach(async ({ context }) => {
  await context.route("**/*", async (route) => {
    if (route.request().url() === origin + "/")
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Reset original storage fixture</title></html>',
      });
    else await route.abort();
  });
});
async function open(page: Page) {
  await page.goto(origin);
  await page.addScriptTag({ content: bundle });
  await page.evaluate((scope) => {
    window.resetJournal = window.__EB_MEMBER_RESET_JOURNAL__.create(
      localStorage,
      scope,
    );
  }, scope);
}
test("native Storage preserves the exact original and terminal outcome after reload", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    ({ intent, committed }) => {
      window.resetJournal.put(intent);
      window.resetJournal.observe(intent, committed);
    },
    { intent, committed },
  );
  await open(page);
  expect(await page.evaluate(() => window.resetJournal.read())).toEqual([
    { ...original, outcome: committed },
  ]);
  const stored = await page.evaluate(() => {
    const values: string[] = [];
    for (let index = 0; index < localStorage.length; index++)
      values.push(localStorage.getItem(localStorage.key(index)!)!);
    return values;
  });
  expect(stored).toHaveLength(2);
  for (const raw of stored) {
    expect(raw).not.toContain('"token"');
    expect(raw).not.toContain('"password"');
  }
});
test("another tab's stale absent observation cannot replace a committed original", async ({
  context,
  page,
}) => {
  const second = await context.newPage();
  await open(page);
  await open(second);
  await page.evaluate((intent) => window.resetJournal.put(intent), intent);
  expect(await second.evaluate(() => window.resetJournal.read())).toEqual([
    original,
  ]);
  await page.evaluate(
    ({ intent, committed }) => window.resetJournal.observe(intent, committed),
    { intent, committed },
  );
  await second.evaluate(
    ({ intent, absent }) => window.resetJournal.observe(intent, absent),
    { intent, absent },
  );
  for (const tab of [page, second])
    expect(await tab.evaluate(() => window.resetJournal.read())).toEqual([
      { ...original, outcome: committed },
    ]);
  expect(await second.evaluate(() => localStorage.length)).toBe(3);
  await second.close();
});
test("selected account scope stays separate and corrupt records retain their evidence", async ({
  page,
}) => {
  await open(page);
  await page.evaluate((intent) => window.resetJournal.put(intent), intent);
  const other = { ...scope, userId: id(8) };
  expect(
    await page.evaluate(
      (scope) =>
        window.__EB_MEMBER_RESET_JOURNAL__.create(localStorage, scope).read(),
      other,
    ),
  ).toEqual([]);
  const failure = await page.evaluate(() => {
    const key = localStorage.key(0)!;
    localStorage.setItem(key, '{"password":"synthetic private material"}');
    try {
      window.resetJournal.read();
      return null;
    } catch (error) {
      return error;
    }
  });
  expect(failure).toMatchObject({ code: "invalid_input" });
  expect(await page.evaluate(() => localStorage.length)).toBe(1);
});
test("a storage failure writes no original and an explicit later retry succeeds", async ({
  page,
}) => {
  await open(page);
  await page.evaluate((scope) => {
    const set = Storage.prototype.setItem;
    window.resetStorageBlocked = true;
    Storage.prototype.setItem = function (key, value) {
      if (window.resetStorageBlocked)
        throw new DOMException(
          "synthetic private diagnostics",
          "QuotaExceededError",
        );
      set.call(this, key, value);
    };
    window.resetJournal = window.__EB_MEMBER_RESET_JOURNAL__.create(
      localStorage,
      scope,
    );
  }, scope);
  expect(
    await page.evaluate((intent) => {
      try {
        window.resetJournal.put(intent);
        return null;
      } catch (error) {
        return error;
      }
    }, intent),
  ).toEqual({ code: "retry_later", parameters: {}, retryable: true });
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await page.evaluate((intent) => {
    window.resetStorageBlocked = false;
    window.resetJournal.put(intent);
  }, intent);
  expect(await page.evaluate(() => window.resetJournal.read())).toEqual([
    original,
  ]);
});
