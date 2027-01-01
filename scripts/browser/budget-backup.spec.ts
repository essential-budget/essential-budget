import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import {
  test,
  origins,
  gateways,
  replacePwaBrowser,
} from "./pwa-app-fixture.js";
import {
  createBudgetBackupFixture,
  backupImage,
} from "./budget-backup-fixture.js";
import { initializeImageTestValidator } from "../../packages/platform/tests/image-validator-fixture.js";
import {
  exportFixturePassphrase,
  recoverPortableExportFixture,
} from "../../packages/platform/probes/portable-export-fixture.js";
import { scanPortableZip } from "../../packages/platform/src/portable-zip-read.js";
import {
  commonEn,
  commonEs,
  errorsEn,
  errorsEs,
} from "../../packages/core/src/catalogs.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { budget, id } from "../tests/mutation-fixture.js";

declare const navigator: {
  serviceWorker: { controller: object | null };
  storage: {
    getDirectory(): Promise<{
      getDirectoryHandle(
        name: string,
      ): Promise<{ keys(): AsyncIterableIterator<string> }>;
    }>;
  };
};
test.use({ syntheticGateway: true, trace: "retain-on-failure" });
let state: Awaited<ReturnType<typeof createBudgetBackupFixture>>;
test.beforeAll(initializeImageTestValidator);
test.beforeEach(async () => {
  state = await createBudgetBackupFixture();
});
test.afterEach(async ({ context }, info) => {
  try {
    if (info.status !== info.expectedStatus)
      console.error("Synthetic backup failure evidence", {
        failures: state?.failures.map(String),
        refusals: state?.refusals,
        requests: state?.requests.map((request) => request.name),
        gateway: gateways.get(context)?.failures,
      });
  } finally {
    await state?.dispose();
  }
});
const modal = (page: Page) => page.locator("ion-modal.show-modal").last();
async function open(page: Page, language: "en" | "es" = "en") {
  await page.getByRole("button", { name: /Synthetic original/ }).click();
  await page
    .getByRole("button", {
      name: language === "en" ? "Budget backups" : "Copias del presupuesto",
      exact: true,
    })
    .click();
  await expect(modal(page)).toBeVisible();
  return modal(page);
}
async function enroll(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  const screen = await open(page, language);
  await expect(screen.getByText(labels.budgetBackupMissingKey)).toBeVisible();
  await expect(
    screen.getByRole("button", {
      name: labels.budgetBackupCreate,
      exact: true,
    }),
  ).toBeDisabled();
  await screen
    .getByRole("button", { name: labels.recoveryTitle, exact: true })
    .click();
  const recovery = modal(page);
  await recovery
    .getByLabel(labels.recoveryPassphrase, { exact: true })
    .fill(exportFixturePassphrase);
  await recovery
    .getByLabel(labels.recoveryConfirm, { exact: true })
    .fill(exportFixturePassphrase);
  await recovery
    .getByRole("checkbox", { name: labels.recoveryIndependent, exact: true })
    .click();
  await recovery
    .getByRole("button", { name: labels.recoveryEnroll, exact: true })
    .click();
  await expect(recovery.getByText(labels.recoveryVerified)).toBeVisible({
    timeout: 20000,
  });
  await recovery
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await page
    .getByRole("button", { name: labels.budgetBackupTitle, exact: true })
    .click();
  await expect(
    modal(page).getByRole("button", {
      name: labels.budgetBackupCreate,
      exact: true,
    }),
  ).toBeEnabled();
  return modal(page);
}
async function createPublished(
  page: Page,
  language: "en" | "es" = "en",
  count = 1,
) {
  const labels = language === "en" ? commonEn : commonEs;
  const screen = modal(page);
  await screen
    .getByRole("button", { name: labels.budgetBackupCreate, exact: true })
    .click();
  await expect
    .poll(() =>
      state.query(
        "SELECT count(*) FROM public.jobs WHERE kind='backup.generate';",
      ),
    )
    .toBe(count);
  if (count === 1)
    await expect(screen.getByText(labels.budgetBackupNone)).toBeVisible();
  const result = await state.publish();
  expect(result.state).toBe("complete");
  const refresh = screen.getByRole("button", {
    name: labels.budgetBackupRefresh,
    exact: true,
  });
  await expect(refresh).toBeEnabled({ timeout: 15000 });
  await refresh.click();
  await expect(screen.getByText(labels.budgetBackupLatest)).toBeVisible();
  await expect(
    screen.getByRole("button", {
      name:
        language === "en" ? /^Download backup from / : /^Descargar copia del /,
    }),
  ).toHaveCount(count);
  return screen;
}
async function stagingNames(page: Page) {
  return page.evaluate(async () => {
    const namespace = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("essential-budget-archive-staging-v1");
    const names: string[] = [];
    for await (const name of namespace.keys()) names.push(name);
    return names;
  });
}
for (const language of ["en", "es"] as const) {
  for (const deleted of [false, true]) {
    test(`${language} owner saves and recovers a ${deleted ? "deleted" : "live"} budget after destroying the source database and browser profile`, async ({
      page,
      context,
      browserName,
    }, testInfo) => {
      // Two disposable databases, key derivation, production publication and recovery.
      test.setTimeout(120000);
      await page.setViewportSize({
        width: language === "en" ? 360 : 1280,
        height: 900,
      });
      await state.connect(page, origins.get(context)!, language);
      await page.waitForFunction(
        () => navigator.serviceWorker.controller !== null,
      );
      expect(
        await state.query(
          `UPDATE public.budgets SET sharing_mode='shared' WHERE id='${budget}' RETURNING to_jsonb(sharing_mode);`,
        ),
      ).toBe("shared");
      await enroll(page, language);
      const labels = language === "en" ? commonEn : commonEs;
      let screen = await createPublished(page, language);
      if (deleted) {
        await screen
          .getByRole("button", { name: labels.close, exact: true })
          .click();
        await state.query(
          `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';SELECT 'null'::jsonb;`,
        );
        await (
          await toolbarControl(page, labels.deleteBudget, labels.moreOptions)
        ).click();
        const confirmation = page.locator(
          "ion-modal.budget-delete-dialog.show-modal",
        );
        await expect(
          confirmation.getByText(labels.budgetDeleteBackups_one),
        ).toBeVisible();
        await confirmation
          .getByRole("button", { name: labels.deleteBudget, exact: true })
          .click();
        await expect(confirmation).toHaveCount(0);
        expect(
          await state.query(
            "SELECT jsonb_build_object('budgets',(SELECT count(*) FROM public.budgets),'accounts',(SELECT count(*) FROM public.accounts),'images',(SELECT count(*) FROM public.file_objects WHERE kind='image'),'generations',(SELECT count(*) FROM public.backup_generations WHERE state='published'));",
          ),
        ).toEqual({ budgets: 0, accounts: 0, images: 1, generations: 1 });
        const closedPage = page;
        context = await replacePwaBrowser(
          context,
          browserName === "webkit" ? "webkit" : "chromium",
        );
        expect(closedPage.isClosed()).toBe(true);
        expect(await context.storageState()).toEqual({
          cookies: [],
          origins: [],
        });
        page = await context.newPage();
        await page.setViewportSize({
          width: language === "en" ? 360 : 1280,
          height: 900,
        });
        const requestStart = state.requests.length;
        await state.connect(page, origins.get(context)!, language, false);
        await page
          .locator("ion-modal.welcome-modal.show-modal")
          .getByRole("button", { name: labels.close, exact: true })
          .click();
        await expect(
          page.locator("ion-modal.welcome-modal.show-modal"),
        ).toHaveCount(0);
        await (
          await toolbarControl(
            page,
            labels.retainedBudgetsTitle,
            labels.moreOptions,
          )
        ).click();
        await modal(page)
          .getByRole("button", {
            name: labels.retainedBudgetOpen.replace(
              "{{name}}",
              "Synthetic original",
            ),
            exact: true,
          })
          .click();
        screen = modal(page);
        await expect(
          screen.getByText(labels.budgetBackupRetainedHelp),
        ).toBeVisible();
        await expect(
          screen.getByRole("button", {
            name: labels.budgetBackupCreate,
            exact: true,
          }),
        ).toHaveCount(0);
        await expect(
          screen.getByRole("button", {
            name: labels.recoveryTitle,
            exact: true,
          }),
        ).toHaveCount(0);
        await expect(screen.getByText(labels.budgetBackupLatest)).toBeVisible();
        expect(
          state.requests
            .slice(requestStart)
            .some((value) => value.name === "fn_recovery_key_read"),
        ).toBe(false);
      }
      await page.screenshot({
        path: testInfo.outputPath("published-budget.png"),
      });
      await screen
        .getByRole("button", {
          name:
            language === "en"
              ? /^Download backup from /
              : /^Descargar copia del /,
        })
        .click();
      const save = screen.getByRole("link", {
        name: labels.personalExportSave,
        exact: true,
      });
      await expect(save).toBeVisible({ timeout: 20000 });
      await expect(screen.locator("input")).toHaveCount(0);
      await page.screenshot({
        path: testInfo.outputPath("verified-budget-download.png"),
      });
      const pending = page.waitForEvent("download");
      await save.click();
      const download = await pending;
      expect(download.suggestedFilename()).toBe("essential-budget-backup.zip");
      const saved = testInfo.outputPath("synthetic-budget-export.zip");
      await download.saveAs(saved);
      expect(await download.failure()).toBeNull();
      await expect(
        screen.getByText(labels.personalExportComplete),
      ).toBeVisible();
      expect(await stagingNames(page)).toEqual([]);
      expect(state.failures).toEqual([]);
      expect(state.refusals).toEqual([]);
      expect(JSON.stringify(state.requests)).not.toContain(
        exportFixturePassphrase,
      );
      expect(
        await page.evaluate(() => JSON.stringify(localStorage)),
      ).not.toContain(exportFixturePassphrase);
      const expected = await state.recoveryExpected();
      expect(expected.manifest.contentVersion).toBe(3);
      await screen
        .getByRole("button", { name: labels.close, exact: true })
        .click();
      const originalPage = page;
      const target =
        language === "es"
          ? browserName === "webkit"
            ? "chromium"
            : "webkit"
          : browserName === "webkit"
            ? "webkit"
            : "chromium";
      context = await replacePwaBrowser(context, target);
      expect(originalPage.isClosed()).toBe(true);
      await state.dispose();
      const cleanState = await context.storageState();
      expect(cleanState).toEqual({ cookies: [], origins: [] });
      await testInfo.attach("replacement-browser-proof", {
        contentType: "application/json",
        body: JSON.stringify({
          source: browserName,
          destination: target,
          originalPageClosed: originalPage.isClosed(),
          cookies: cleanState.cookies.length,
          origins: cleanState.origins.length,
        }),
      });
      page = await context.newPage();
      await page.setViewportSize({
        width: language === "en" ? 360 : 1280,
        height: 900,
      });
      const bytes = new Uint8Array(readFileSync(saved));
      expect(bytes.length).toBeLessThan(4 * 1024 * 1024);
      const entries = new Map<string, Uint8Array>();
      for await (const part of scanPortableZip({
        source: {
          byteLength: bytes.length,
          async read(range) {
            return bytes.slice(range.offset, range.offset + range.length);
          },
        },
        signal: new AbortController().signal,
        async reserveName(name) {
          return !entries.has(name);
        },
      }))
        entries.set(part.entry.name, await part.read());
      const recovered = await recoverPortableExportFixture(entries, expected);
      expect(recovered.images).toBe(1);
      state = await createBudgetBackupFixture(false);
      await state.connect(page, origins.get(context)!, language);
      await page
        .getByRole("button", {
          name: language === "en" ? "Menu" : "Menú",
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: labels.restoreTitle, exact: true })
        .click();
      const restore = modal(page),
        filename = "synthetic-budget-export.zip";
      await restore.locator('input[type="file"]').setInputFiles({
        name: filename,
        mimeType: "application/zip",
        buffer: Buffer.from(bytes),
      });
      await restore
        .getByLabel(
          (language === "en" ? "Passphrase for " : "Frase de ") + filename,
          { exact: true },
        )
        .fill(exportFixturePassphrase);
      await restore
        .getByRole("button", { name: labels.restoreVerify, exact: true })
        .click();
      const confirm = restore.getByRole("button", {
        name: labels.restoreConfirm,
        exact: true,
      });
      await expect(confirm).toBeVisible({ timeout: 30000 });
      await expect(
        restore.locator('input[type="password"], input[type="file"]'),
      ).toHaveCount(0);
      await confirm.click();
      await expect(restore.getByText(labels.restoreComplete)).toBeVisible({
        timeout: 20000,
      });
      expect(
        await state.query(
          "SELECT to_jsonb(balance::text) FROM public.accounts WHERE name='Synthetic exact';",
        ),
      ).toBe("9007199254740991");
      expect(await state.query("SELECT count(*) FROM public.budgets;")).toBe(2);
      expect(
        await state.query(
          `SELECT to_jsonb(sharing_mode) FROM public.budgets WHERE id<>'${budget}';`,
        ),
      ).toBe("shared");
      expect(state.restore.commits()).toBe(1);
      expect(state.stored.size).toBe(0);
      expect(state.captured()).toBeUndefined();
      expect(
        state.requests.some(
          (request) => request.name === "fn_backup_download_metadata",
        ),
      ).toBe(false);
      expect(state.restore.stored.size).toBe(1);
      for (const image of state.restore.stored.values())
        expect(image).toEqual(backupImage);
      expect(state.restore.failures).toEqual([]);
      expect(state.restore.refusals).toEqual([
        {
          name: "fn_restore_stage",
          operation: "discard",
          code: "40001",
          message: "EB_CONFLICT",
        },
      ]);
      expect(
        await state.query(
          "SELECT count(*) FROM eb_private.portable_restore_sessions WHERE state='discarding';",
        ),
      ).toBe(1);
      const cleanup = await state.housekeepRestore();
      expect(cleanup.state).toBe("absent");
      expect(cleanup.removed).toBeGreaterThan(0);
      expect(
        await state.query(
          "SELECT count(*) FROM eb_private.portable_restore_sessions;",
        ),
      ).toBe(0);
      expect(
        await state.query(
          "SELECT count(*) FROM public.jobs WHERE kind='backup.restore' AND state='succeeded';",
        ),
      ).toBe(1);
      expect(JSON.stringify(state.restore.requests)).not.toContain(
        exportFixturePassphrase,
      );
      expect(await stagingNames(page)).toEqual([]);
      expect(gateways.get(context)?.failures).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath("restored-budget.png"),
      });
    });
  }
}
test("backups load beside background reads instead of reporting an unavailable service", async ({
  page,
  context,
}) => {
  const background = state.holdBackgroundReads();
  await state.connect(page, origins.get(context)!, "en");
  await expect.poll(background.held).toBeGreaterThanOrEqual(2);
  const screen = await open(page);
  await expect(
    screen.getByRole("heading", { name: "Saved backups", exact: true }),
  ).toBeVisible();
  await expect(screen.getByRole("alert")).toHaveCount(0);
  expect(state.requests.map((request) => request.name)).not.toContain(
    "fn_backup_list",
  );
  background.release();
  await expect(screen.getByText(commonEn.budgetBackupMissingKey)).toBeVisible();
  await expect(screen.getByRole("alert")).toHaveCount(0);
});
test("lost creation receipt survives reload and replays one job before cancellation", async ({
  page,
  context,
}) => {
  await state.connect(page, origins.get(context)!, "en");
  let screen = await enroll(page);
  state.loseNextCreate();
  await screen
    .getByRole("button", { name: "Create budget backup", exact: true })
    .click();
  await expect(
    screen.getByRole("button", {
      name: "Confirm pending request",
      exact: true,
    }),
  ).toBeEnabled();
  expect(
    await state.query(
      "SELECT count(*) FROM public.jobs WHERE kind='backup.generate';",
    ),
  ).toBe(1);
  await page.reload();
  screen = await open(page);
  await screen
    .getByRole("button", { name: "Confirm pending request", exact: true })
    .click();
  const current = screen.getByRole("region", {
    name: "Current backup request",
    exact: true,
  });
  await expect(
    current.getByText("Waiting to start", { exact: true }),
  ).toBeVisible();
  await screen
    .getByRole("button", { name: "Stop waiting", exact: true })
    .click();
  await current
    .getByRole("button", { name: "Cancel backup work", exact: true })
    .click();
  await expect(
    current.getByText("Backup canceled", { exact: true }),
  ).toBeVisible();
  expect(
    await state.query(
      "SELECT count(*) FROM public.jobs WHERE kind='backup.generate';",
    ),
  ).toBe(1);
  expect(
    await state.query(
      "SELECT count(*) FROM public.jobs WHERE kind='backup.generate' AND state='cancelled';",
    ),
  ).toBe(1);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("essential-budget:backup-request:v1:"),
      ),
    ),
  ).toEqual([]);
  expect(state.failures).toEqual([]);
  expect(gateways.get(context)?.failures).toEqual([]);
});
test("ownership revoked during byte read refuses a save offer and reconciles the open dialog", async ({
  page,
  context,
}) => {
  const realtime = await state.connect(page, origins.get(context)!, "en");
  await enroll(page);
  const screen = await createPublished(page);
  state.revokeDuringDownload();
  await screen.getByRole("button", { name: /^Download backup from / }).click();
  await expect(
    screen.getByText(commonEn.budgetBackupRetryDownload),
  ).toBeVisible({ timeout: 20000 });
  await expect(
    screen.getByRole("link", { name: "Save encrypted export", exact: true }),
  ).toHaveCount(0);
  await expect(screen.getByRole("alert")).toBeVisible();
  expect(await stagingNames(page)).toEqual([]);
  realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Budget backups", exact: true }),
  ).toBeDisabled();
  expect(state.failures).toEqual([]);
  expect(gateways.get(context)?.failures).toEqual([]);
});

for (const language of ["en", "es"] as const) {
  test(`${language} rotation replays an uncertain save and preserves old and new downloaded backups`, async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90000);
    const labels = language === "en" ? commonEn : commonEs;
    const replacement = "synthetic replacement cedar silver lantern";
    await page.setViewportSize({
      width: language === "en" ? 360 : 1280,
      height: 900,
    });
    await state.connect(page, origins.get(context)!, language);
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await enroll(page, language);
    const downloadArchive = async (name: string) => {
      const screen = modal(page);
      await screen
        .getByRole("button", {
          name:
            language === "en"
              ? /^Download backup from /
              : /^Descargar copia del /,
        })
        .first()
        .click();
      const save = screen.getByRole("link", {
        name: labels.personalExportSave,
        exact: true,
      });
      await expect(save).toBeVisible({ timeout: 20000 });
      const pending = page.waitForEvent("download");
      await save.click();
      const downloaded = await pending,
        path = testInfo.outputPath(name);
      await downloaded.saveAs(path);
      expect(await downloaded.failure()).toBeNull();
      await expect(
        screen.getByText(labels.personalExportComplete),
      ).toBeVisible();
      const expected = await state.recoveryExpected();
      await screen
        .getByRole("button", { name: labels.close, exact: true })
        .click();
      const bytes = new Uint8Array(readFileSync(path));
      const entries = new Map<string, Uint8Array>();
      for await (const part of scanPortableZip({
        source: {
          byteLength: bytes.length,
          async read(range) {
            return bytes.slice(range.offset, range.offset + range.length);
          },
        },
        signal: new AbortController().signal,
        async reserveName(name) {
          return !entries.has(name);
        },
      }))
        entries.set(part.entry.name, await part.read());
      return { entries, expected };
    };
    await createPublished(page, language);
    const before = await downloadArchive("before-rotation.zip");
    await page
      .getByRole("button", { name: labels.recoveryTitle, exact: true })
      .click();
    const recovery = modal(page);
    await recovery
      .getByRole("button", { name: labels.recoveryChange, exact: true })
      .click();
    await expect(recovery.getByText(labels.recoveryRotationHelp)).toBeVisible();
    const fillRotation = async (current: string) => {
      await recovery
        .getByLabel(labels.recoveryCurrentPassphrase, { exact: true })
        .fill(current);
      await recovery
        .getByLabel(labels.recoveryNewPassphrase, { exact: true })
        .fill(replacement);
      await recovery
        .getByLabel(labels.recoveryNewConfirm, { exact: true })
        .fill(replacement);
      await recovery
        .getByRole("checkbox", {
          name: labels.recoveryIndependent,
          exact: true,
        })
        .click();
      await recovery
        .getByRole("button", { name: labels.recoveryRotate, exact: true })
        .click();
    };
    await fillRotation("wrong synthetic passphrase");
    await expect(recovery.getByRole("alert")).toBeVisible({ timeout: 20000 });
    expect(
      await state.query("SELECT version FROM eb_private.budget_recovery_keys;"),
    ).toBe(1);
    expect(
      state.requests.filter((value) => value.name === "fn_recovery_key_rotate"),
    ).toHaveLength(0);
    state.loseNextRotation();
    await fillRotation(exportFixturePassphrase);
    await expect(recovery.getByText(labels.recoveryUnconfirmed)).toBeVisible({
      timeout: 20000,
    });
    await expect(recovery.locator("input")).toHaveCount(0);
    expect(
      await state.query("SELECT version FROM eb_private.budget_recovery_keys;"),
    ).toBe(2);
    await recovery
      .getByRole("button", { name: labels.retry, exact: true })
      .click();
    await expect(recovery.getByText(labels.recoveryRotated)).toBeVisible();
    const rotations = state.requests.filter(
      (value) => value.name === "fn_recovery_key_rotate",
    );
    expect(rotations).toHaveLength(2);
    expect(rotations[0]).toEqual(rotations[1]);
    expect(
      await state.query(
        "SELECT count(*) FROM public.mutation_receipts WHERE command='recovery.rotate';",
      ),
    ).toBe(1);
    await page.screenshot({
      path: testInfo.outputPath("rotation-confirmed.png"),
    });
    await recovery
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await page
      .getByRole("button", { name: labels.budgetBackupTitle, exact: true })
      .click();
    await createPublished(page, language, 2);
    const after = await downloadArchive("after-rotation.zip");
    expect(after.expected.manifest.key.recipient).toBe(
      before.expected.manifest.key.recipient,
    );
    expect(after.entries.get("key.age")).not.toEqual(
      before.entries.get("key.age"),
    );
    for (const secret of [exportFixturePassphrase, replacement]) {
      expect(JSON.stringify(state.requests)).not.toContain(secret);
      expect(
        await page.evaluate(() => JSON.stringify(localStorage)),
      ).not.toContain(secret);
    }
    expect(state.failures).toEqual([]);
    expect(state.refusals).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
    expect(await stagingNames(page)).toEqual([]);
    await state.dispose();
    expect(
      (await recoverPortableExportFixture(before.entries, before.expected))
        .images,
    ).toBe(1);
    expect(
      (
        await recoverPortableExportFixture(
          after.entries,
          after.expected,
          replacement,
        )
      ).images,
    ).toBe(1);
    for (const [archive, wrong] of [
      [before, replacement],
      [after, exportFixturePassphrase],
    ] as const) {
      await expect(
        recoverPortableExportFixture(archive.entries, archive.expected, wrong),
      ).rejects.toThrow();
    }
  });
}

for (const language of ["en", "es"] as const) {
  test(`${language} capacity refusals preserve the last backup and allow a verified retry`, async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90000);
    const labels = language === "en" ? commonEn : commonEs;
    const errors = language === "en" ? errorsEn : errorsEs;
    await state.connect(page, origins.get(context)!, language);
    await enroll(page, language);
    const screen = await createPublished(page, language);
    const previous = await state.query(
      "SELECT to_jsonb(generation_id) FROM public.backup_current;",
    );
    const savedObjects = [...state.stored.keys()].sort();
    let jobs = 1;
    for (const capacity of ["full", "unavailable"] as const) {
      state.setCapacity(capacity);
      await screen
        .getByRole("button", { name: labels.budgetBackupCreate, exact: true })
        .click();
      jobs++;
      await expect
        .poll(() =>
          state.query(
            "SELECT count(*) FROM public.jobs WHERE kind='backup.generate';",
          ),
        )
        .toBe(jobs);
      expect((await state.publish()).state).toBe("failed");
      await expect(
        screen.getByText(labels.budgetBackupFailed, { exact: true }),
      ).toBeVisible({ timeout: 15000 });
      await expect(
        screen.getByText(
          errors[
            capacity === "full"
              ? "backup_storage"
              : "backup_capacity_unavailable"
          ],
          { exact: true },
        ),
      ).toBeVisible();
      expect(
        await state.query(
          "SELECT to_jsonb(generation_id) FROM public.backup_current;",
        ),
      ).toEqual(previous);
      expect(
        await state.query(
          "SELECT jsonb_build_array((SELECT count(*) FROM eb_private.backup_snapshots),(SELECT count(*) FROM public.backup_generations));",
        ),
      ).toEqual([1, 1]);
      expect([...state.stored.keys()].sort()).toEqual(savedObjects);
      await expect(
        screen.getByRole("button", {
          name:
            language === "en"
              ? /^Download backup from /
              : /^Descargar copia del /,
        }),
      ).toHaveCount(1);
      await page.screenshot({
        path: testInfo.outputPath(`capacity-${capacity}.png`),
      });
    }
    state.setCapacity("ready");
    await screen
      .getByRole("button", { name: labels.budgetBackupCreate, exact: true })
      .click();
    await expect
      .poll(() =>
        state.query(
          "SELECT count(*) FROM public.jobs WHERE kind='backup.generate';",
        ),
      )
      .toBe(4);
    expect((await state.publish()).state).toBe("complete");
    const refresh = screen.getByRole("button", {
      name: labels.budgetBackupRefresh,
      exact: true,
    });
    await expect(refresh).toBeEnabled({ timeout: 15000 });
    await refresh.click();
    await expect(
      screen.getByRole("button", {
        name:
          language === "en"
            ? /^Download backup from /
            : /^Descargar copia del /,
      }),
    ).toHaveCount(2);
    expect(
      await state.query(
        "SELECT to_jsonb(generation_id) FROM public.backup_current;",
      ),
    ).not.toEqual(previous);
    expect(
      await state.query(
        "SELECT jsonb_build_array((SELECT count(*) FROM public.backup_generations WHERE state='published'),(SELECT count(*) FROM public.jobs WHERE state='failed'));",
      ),
    ).toEqual([2, 2]);
    expect(state.failures).toEqual([]);
    expect(state.refusals).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  });
}
