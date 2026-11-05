import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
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
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { id } from "../tests/mutation-fixture.js";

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
test.use({ syntheticGateway: true });
let state: Awaited<ReturnType<typeof createBudgetBackupFixture>>;
test.beforeAll(initializeImageTestValidator);
test.beforeEach(async () => {
  state = await createBudgetBackupFixture();
});
test.afterEach(async () => {
  await state?.dispose();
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
async function createPublished(page: Page, language: "en" | "es" = "en") {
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
    .toBe(1);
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
  ).toHaveCount(1);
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
  test(`${language} owner creates, saves and restores an actual encrypted budget after source removal`, async ({
    page,
    context,
  }, testInfo) => {
    // Two disposable databases, key derivation, production publication and recovery.
    test.setTimeout(90000);
    await page.setViewportSize({
      width: language === "en" ? 360 : 1280,
      height: 900,
    });
    await state.connect(page, origins.get(context)!, language);
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await enroll(page, language);
    const labels = language === "en" ? commonEn : commonEs;
    const screen = await createPublished(page, language);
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
    await expect(screen.getByText(labels.personalExportComplete)).toBeVisible();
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
    await screen
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await state.dispose();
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
    expect(state.restore.commits()).toBe(1);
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
    await page.screenshot({ path: testInfo.outputPath("restored-budget.png") });
  });
}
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
