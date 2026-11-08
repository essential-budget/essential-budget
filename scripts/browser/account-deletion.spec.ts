import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { accountCommandSchema } from "../../packages/core/src/accounts.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "../tests/account-deletion-fixture.js";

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
  page.locator("ion-modal.account-delete-dialog.show-modal");
const grid = (page: Page) => page.getByTestId("accounts-data-grid");
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_account_mutate")
    .map((value) => accountCommandSchema.parse(value.request));
async function setup(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${seed}${schedules}${dependencies}${relations}SELECT to_jsonb(true);COMMIT;`,
  );
}
async function open(page: Page, origin: string, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  const realtime = await state!.connect(page, origin);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await (
    await toolbarControl(page, labels.accounts, labels.moreOptions)
  ).click();
  await expect(
    grid(page).getByRole("gridcell", {
      name: "Synthetic original",
      exact: true,
    }),
  ).toBeVisible();
  return realtime;
}
async function deletion(
  page: Page,
  language: "en" | "es" = "en",
  editor = false,
) {
  const labels = language === "en" ? commonEn : commonEs;
  const row = grid(page).getByRole("gridcell", {
    name: "Synthetic original",
    exact: true,
  });
  if (editor) {
    await row.dblclick();
    await page
      .locator("ion-modal.account-form-dialog.show-modal")
      .getByRole("button", { name: labels.deleteAccount, exact: true })
      .click();
  } else {
    await row.click();
    await (
      await toolbarControl(page, labels.deleteAccount, labels.moreOptions)
    ).click();
  }
  await expect(modal(page)).toBeVisible();
}
async function online(page: Page, value: boolean) {
  await page
    .locator("body")
    .evaluate(
      (root, value) =>
        Object.defineProperty(
          root.ownerDocument.defaultView!.navigator,
          "onLine",
          { get: () => value, configurable: true },
        ),
      value,
    );
}
async function removeChoice(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await modal(page).locator("ion-select").click();
  const alert = page.getByRole("alertdialog", {
    name: labels.accountDeleteThoseFlows,
    exact: true,
  });
  await expect(
    alert.getByRole("radio", {
      name: labels.accountDeleteBlockedReplacement.replace(
        "{{name}}",
        "Synthetic transfer peer",
      ),
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    alert.getByRole("radio", {
      name: labels.accountDeleteBlockedReplacement.replace(
        "{{name}}",
        "Synthetic override peer",
      ),
      exact: true,
    }),
  ).toBeDisabled();
  await alert
    .getByRole("radio", { name: labels.accountDeleteRemoveFlows, exact: true })
    .click();
  await alert
    .getByRole("button", { name: labels.welcomeContinue, exact: true })
    .click();
}
for (const language of ["en", "es"] as const)
  for (const moving of [true, false]) {
    test(`${language} ${moving ? "replacement" : "removal"} preserves recorded finances through the retained confirmation`, async ({
      page,
      context,
    }, info) => {
      const labels = language === "en" ? commonEn : commonEs;
      await setup(language);
      await page.setViewportSize({
        width: language === "es" ? 393 : 1024,
        height: 852,
      });
      await open(page, origins.get(context)!, language);
      await deletion(page, language, !moving);
      await expect(modal(page)).toContainText(
        labels.accountDeleteAffected
          .replace("{{flows}}", "5")
          .replace("{{schedules}}", "5")
          .replace("{{changes}}", "3"),
      );
      await expect(modal(page).locator("ion-select")).toContainText(
        labels.accountDeleteMove.replace(
          "{{name}}",
          "Synthetic safe replacement",
        ),
      );
      await expect(modal(page)).toContainText(labels.accountDeleteHistoryKept);
      if (!moving) await removeChoice(page, language);
      await page.screenshot({ path: info.outputPath("confirmation.png") });
      await modal(page)
        .getByRole("button", { name: labels.deleteAccount, exact: true })
        .click();
      await expect(modal(page)).toHaveCount(0);
      await expect(
        grid(page).getByRole("gridcell", {
          name: "Synthetic original",
          exact: true,
        }),
      ).toHaveCount(0);
      expect(
        await state!.query(`SELECT jsonb_build_object(
      'accounts',(SELECT count(*) FROM public.accounts),'flows',(SELECT count(*) FROM public.flows),
      'balance',(SELECT balance FROM public.accounts WHERE id='${id(33)}'),
      'payments',(SELECT count(*) FROM public.transactions),'history',(SELECT count(*) FROM public.history),
      'archived',(SELECT jsonb_build_array(h.status,h.amount,h.account_snapshot->>'id',h.category_snapshot->>'id',t.source,t.receipt_id,t.source_identity) FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(80)}'),
      'source',(SELECT source_account_key FROM public.source_identities WHERE id='${id(220)}'),
      'batch',(SELECT state FROM public.import_batches WHERE id='${id(210)}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='account.delete'));`),
      ).toEqual({
        accounts: 3,
        flows: moving ? 6 : 1,
        balance: moving ? -10 : 0,
        payments: 2,
        history: moving ? 2 : 3,
        archived: moving
          ? null
          : [
              "deleted",
              -10,
              id(30),
              id(40),
              "bank-reconciled",
              id(230),
              id(220),
            ],
        source: "synthetic-original-namespace",
        batch: "cancelled",
        receipts: 1,
      });
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        command: "account.delete",
        replacement: moving ? { accountId: id(33), expectedVersion: 1 } : null,
      });
      await page.reload();
      await expect(
        grid(page).getByRole("gridcell", {
          name: "Synthetic safe replacement",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        grid(page).getByRole("gridcell", {
          name: "Synthetic original",
          exact: true,
        }),
      ).toHaveCount(0);
    });
  }
test("failed analysis stays closed to deletion and retries after reconnecting", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await online(page, false);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.accountDeleteAnalysisHelp);
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.deleteAccount,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await online(page, true);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.deleteAccount,
      exact: true,
    }),
  ).toBeEnabled();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  expect(commands()).toHaveLength(0);
});
test("closing pending analysis ignores its late response", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_account_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.accountDeleteAnalyzing);
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("a changed replacement requires a fresh impact review before another request", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.accountDeleteKeepFlows);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_account_mutate(${json({ command: "account.adjustBalance", requestId: id(999), budgetId: budget, accountId: id(33), expectedVersion: 1, input: { balance: 42 } })});COMMIT;`,
  );
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect(modal(page)).toContainText(commonEn.accountDeleteChanged);
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.deleteAccount,
      exact: true,
    }),
  ).toBeEnabled();
  expect(
    await state!.query(`SELECT to_jsonb(count(*)) FROM public.accounts;`),
  ).toBe(4);
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(2);
  expect(commands()[0]).toMatchObject({
    expectedScopeRevision: 0,
    replacement: { expectedVersion: 1 },
  });
  expect(commands()[1]).toMatchObject({
    expectedScopeRevision: 1,
    replacement: { expectedVersion: 2 },
  });
  expect(commands()[0]?.requestId).not.toBe(commands()[1]?.requestId);
  expect(
    await state!.query(
      `SELECT to_jsonb(balance) FROM public.accounts WHERE id='${id(33)}';`,
    ),
  ).toBe(32);
});
test("an uncertain deletion survives reload and checks the exact original request", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.accountDeleteKeepFlows);
  state!.loseNext("fn_account_mutate");
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect
    .poll(async () =>
      state!.query(
        `SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='account.delete';`,
      ),
    )
    .toBe(1);
  const notice = page
    .locator('.budget-notice[role="status"]')
    .filter({ hasText: commonEn.accountDeleteUnconfirmed });
  await expect(notice).toBeVisible();
  await page.reload();
  await expect(notice).toBeVisible();
  state!.holdNext("fn_account_mutate");
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect.poll(() => state!.waiting()).toBe(true);
  expect(commands()).toHaveLength(2);
  expect(commands()[0]).toEqual(commands()[1]);
  const refresh = await toolbarControl(
    page,
    commonEn.refreshAccounts,
    commonEn.moreOptions,
  );
  await expect(refresh).toBeDisabled();
  state!.release();
  await expect(refresh).toBeEnabled();
  await expect(notice).toHaveCount(0);
  expect(
    await state!.query(
      `SELECT jsonb_build_array((SELECT count(*) FROM public.accounts),(SELECT balance FROM public.accounts WHERE id='${id(33)}'),(SELECT count(*) FROM public.mutation_receipts WHERE command='account.delete'));`,
    ),
  ).toEqual([3, -10, 1]);
});
test("an offline confirmation keeps the choice and submits once after reconnecting", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.accountDeleteKeepFlows);
  await removeChoice(page);
  await online(page, false);
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  expect(commands()).toHaveLength(0);
  await online(page, true);
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({ replacement: null });
});

for (const role of ["view", "edit"] as const) {
  test(`${role} access cannot remove an owner-linked account`, async ({
    page,
    context,
  }) => {
    await setup();
    await state!
      .query(`INSERT INTO public.bank_connections(id,budget_id,owner_user_id) VALUES ('${id(200)}','${budget}','${id(1)}');
      INSERT INTO public.bank_accounts(id,budget_id,connection_id,external_id,name,currency) VALUES ('${id(201)}','${budget}','${id(200)}','synthetic','Synthetic bank','JPY');
      UPDATE public.accounts SET bank_account_id='${id(201)}' WHERE id='${id(30)}';
      UPDATE public.budget_access SET role='${role}' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`);
    await page.setViewportSize({ width: 1024, height: 852 });
    await open(page, origins.get(context)!);
    const row = grid(page).getByRole("gridcell", {
      name: "Synthetic original",
      exact: true,
    });
    await row.click();
    await expect(
      await toolbarControl(page, commonEn.deleteAccount, commonEn.moreOptions),
    ).toBeDisabled();
    await row.dblclick();
    const editor = page.locator("ion-modal.account-form-dialog.show-modal");
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("button", { name: commonEn.deleteAccount, exact: true }),
    ).toHaveCount(0);
    expect(commands()).toHaveLength(0);
  });
}
test("live writer revocation closes the deletion review without a mutation", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.accountDeleteKeepFlows);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(
    await state!.query("SELECT to_jsonb(count(*)) FROM public.accounts;"),
  ).toBe(4);
});
test("sign-out closes a pending deletion analysis and ignores its late result", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_account_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  const primarySubscriptions = realtime.count();
  const second = await context.newPage();
  try {
    await second.goto(origins.get(context)! + "/preferences");
    await expect.poll(realtime.count).toBeGreaterThan(primarySubscriptions);
    await second.evaluate(
      (reference) =>
        localStorage.removeItem(`essential-budget:auth:${reference}`),
      browserConnection.projectReference,
    );
    await expect(modal(page)).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(0);
  } finally {
    await second.close();
  }
});
test("deleting the last account returns to the usable empty account screen", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic original','checking',0);SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page).locator("ion-select")).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: commonEn.deleteAccount, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(grid(page)).toHaveCount(0);
  await expect(
    await toolbarControl(page, commonEn.createAccount, commonEn.moreOptions),
  ).toBeEnabled();
  expect(
    await state.query("SELECT to_jsonb(count(*)) FROM public.accounts;"),
  ).toBe(0);
});
