import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budgetCommandSchema } from "../../packages/core/src/budgets.js";
import { budget, id } from "../tests/mutation-fixture.js";
import {
  affected,
  financial,
  resourceSeed,
} from "../tests/budget-deletion-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
test.afterEach(async ({ context }) => {
  try {
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const modal = (page: Page) =>
  page.locator("ion-modal.budget-delete-dialog.show-modal");
async function open(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  resources = "",
) {
  const labels = language === "en" ? commonEn : commonEs;
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${financial}${resources}UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';SELECT 'null'::jsonb;COMMIT;`,
  );
  await state.connect(page, origin);
  await page
    .getByRole("row")
    .filter({ hasText: "Synthetic original" })
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await (
    await toolbarControl(page, labels.deleteBudget, labels.moreOptions)
  ).click();
  return modal(page);
}
for (const language of ["en", "es"] as const) {
  test(`${language} reviews populated records and commits their deletion`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    const screen = await open(page, origins.get(context)!, language);
    await expect(screen.getByText(labels.budgetDeleteNoBackup)).toBeVisible();
    await expect(screen.locator(".budget-delete-counts dd")).toHaveText(
      Object.values(affected).map(String),
    );
    await expect(screen.getByText(labels.budgetDeleteBackupHelp)).toBeVisible();
    await page.screenshot({ path: info.outputPath("populated-review.png") });
    await screen
      .getByRole("button", { name: labels.deleteBudget, exact: true })
      .click();
    await expect(screen).toHaveCount(0);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('budgets',(SELECT count(*) FROM public.budgets),'accounts',(SELECT count(*) FROM public.accounts),'receipts',(SELECT count(*) FROM public.receipts),'retained',(SELECT count(*) FROM eb_private.budget_disposals));`,
      ),
    ).toEqual({ budgets: 0, accounts: 0, receipts: 0, retained: 1 });
    const command = budgetCommandSchema.parse(
      state!.requests.find((value) => value.name === "fn_budget_mutate")
        ?.request,
    );
    expect(command).toMatchObject({
      command: "budget.delete",
      budgetId: budget,
      expectedVersion: 1,
      review: { scopeRevision: 0 },
    });
    await (
      await toolbarControl(
        page,
        labels.retainedBudgetsTitle,
        labels.moreOptions,
      )
    ).click();
    await expect(page.getByText(labels.retainedBudgetsEmpty)).toBeVisible();
  });
}
test("a changed populated review requires explicit rereview before a new destructive intent", async ({
  page,
  context,
}) => {
  const screen = await open(page, origins.get(context)!);
  const submit = screen.getByRole("button", {
    name: commonEn.deleteBudget,
    exact: true,
  });
  await expect(submit).toBeEnabled();
  await state!.query(
    `UPDATE public.scope_revisions SET revision=revision+1 WHERE kind='budget' AND id='${budget}';SELECT 'null'::jsonb;`,
  );
  await submit.click();
  await expect(screen.getByText(commonEn.budgetDeleteChanged)).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(await state!.query("SELECT count(*) FROM public.budgets;")).toBe(1);
  await screen
    .getByRole("button", {
      name: commonEn.budgetDeleteReviewAgain,
      exact: true,
    })
    .click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(screen).toHaveCount(0);
  const commands = state!.requests
    .filter((value) => value.name === "fn_budget_mutate")
    .map((value) => budgetCommandSchema.parse(value.request));
  expect(commands).toHaveLength(2);
  expect(commands[0]!.requestId).not.toBe(commands[1]!.requestId);
  expect(commands[0]).toMatchObject({ review: { scopeRevision: 0 } });
  expect(commands[1]).toMatchObject({ review: { scopeRevision: 1 } });
});
for (const language of ["en", "es"] as const) {
  test(`${language} explains persistent disposal blockers and permits a fresh review after settlement`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    const screen = await open(
      page,
      origins.get(context)!,
      language,
      resourceSeed,
    );
    await expect(
      screen.getByText(labels.budgetDeleteBlockedWork),
    ).toBeVisible();
    await expect(
      screen.getByRole("button", { name: labels.deleteBudget, exact: true }),
    ).toHaveCount(0);
    expect(
      state!.requests.filter((value) => value.name === "fn_budget_mutate"),
    ).toHaveLength(0);
    await state!.query(
      `UPDATE public.jobs SET state='failed',finished_at=CURRENT_TIMESTAMP WHERE id='${id(431)}';SELECT 'null'::jsonb;`,
    );
    await screen
      .getByRole("button", {
        name: labels.budgetDeleteReviewAgain,
        exact: true,
      })
      .click();
    await expect(screen.getByText(labels.budgetDeleteBlockedWork)).toHaveCount(
      0,
    );
    await expect(
      screen.getByRole("button", { name: labels.deleteBudget, exact: true }),
    ).toBeEnabled();
  });
}

test("retained discovery retries, paginates, refreshes and clears rows after authority loss", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  // Discovery metadata only; complete archive/image recovery is tested separately.
  const seed = Array.from({ length: 12 }, (_, index) => {
    const n = index + 1,
      owner = n === 12 ? id(4) : id(1);
    return `INSERT INTO eb_private.budget_disposals(budget_id,owner_user_id,name,currency,version,deleted_at) VALUES('${id(1000 + n)}','${owner}','Synthetic retained ${n}','JPY',1,'2026-11-01T12:00:00Z');
    INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,confirmed_at) VALUES('${id(2000 + n)}','${id(1000 + n)}','archive-part','confirmed','application/octet-stream',repeat('c',64),100,CURRENT_TIMESTAMP);
    INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,state,format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at)
    VALUES('${id(3000 + n)}','${owner}','${id(1000 + n)}','budget','logical','published',1,repeat('a',64),repeat('b',64),'${id(2000 + n)}',repeat('c',64),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);`;
  }).join("\n");
  await state.query(`BEGIN;${seed}SELECT 'null'::jsonb;COMMIT;`);
  await state.connect(page, origins.get(context)!);
  state.loseNext("fn_retained_budgets_read");
  await (
    await toolbarControl(
      page,
      commonEn.retainedBudgetsTitle,
      commonEn.moreOptions,
    )
  ).click();
  const screen = page.locator("ion-modal.retained-budgets-dialog.show-modal");
  await expect(screen.getByRole("alert")).toBeVisible();
  await expect(
    screen.getByRole("button", { name: /^Open backups for / }),
  ).toHaveCount(0);
  await screen
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    screen.getByRole("button", { name: /^Open backups for / }),
  ).toHaveCount(10);
  await expect(
    screen.getByText("Synthetic retained 12", { exact: true }),
  ).toHaveCount(0);
  await screen
    .getByRole("button", { name: commonEn.retainedBudgetsOlder, exact: true })
    .click();
  await expect(
    screen.getByRole("button", { name: /^Open backups for / }),
  ).toHaveCount(1);
  await expect(
    screen.getByText("Synthetic retained 1", { exact: true }),
  ).toBeVisible();
  await expect(
    screen.getByRole("button", {
      name: commonEn.retainedBudgetsOlder,
      exact: true,
    }),
  ).toHaveCount(0);
  await screen
    .getByRole("button", { name: commonEn.budgetBackupRefresh, exact: true })
    .click();
  await expect(
    screen.getByRole("button", { name: /^Open backups for / }),
  ).toHaveCount(10);
  await state.query(
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await screen
    .getByRole("button", { name: commonEn.budgetBackupRefresh, exact: true })
    .click();
  await expect(screen.getByRole("alert")).toBeVisible();
  await expect(
    screen.getByRole("button", { name: /^Open backups for / }),
  ).toHaveCount(0);
});
