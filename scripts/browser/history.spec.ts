import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { resolutionCommandSchema } from "../../packages/core/src/resolutions.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

declare const window: Pick<EventTarget, "dispatchEvent">;

test.use({
  syntheticGateway: true,
  timezoneId: "America/New_York",
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-11-08T12:00:00.000Z"));
});
test.afterEach(async ({ context }) => {
  try {
    expect(errors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const detail = (page: Page) =>
  page.locator("ion-modal.history-detail-dialog.show-modal");
const undo = (page: Page) =>
  page.locator("ion-modal.history-undo-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const grid = (page: Page) => page.getByTestId("history-data-grid");
const row = (page: Page, name: string) =>
  grid(page)
    .locator(".ag-row")
    .filter({ has: page.locator('[col-id="name"]', { hasText: name }) });
const commands = () =>
  state!.requests
    .filter((entry) => entry.name === "fn_resolution_mutate")
    .map((entry) => resolutionCommandSchema.parse(entry.request));
async function searchBox(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .locator("ion-header")
    .getByRole("button", { name: labels.search, exact: true })
    .click();
  return page.getByRole("searchbox", { name: labels.searchBar, exact: true });
}
async function setup(page: Page, origin: string, language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    UPDATE public.user_settings SET timezone='America/New_York' WHERE user_id='${id(1)}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
    ('${id(30)}','${budget}','Checking','checking',10000,1),('${id(31)}','${budget}','Savings','savings',5000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order,icon_name) VALUES
    ('${id(40)}','${budget}','Food','expense',1,'ShoppingCart'),('${id(41)}','${budget}','Salary','income',2,NULL),('${id(42)}','${budget}','Move money','transfer',3,NULL);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name,description,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(40)}',NULL,'Groceries','Recorded grocery notes',1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}',NULL,'Rent',NULL,2),
    ('${id(52)}','${budget}','${id(30)}','${id(40)}',NULL,'Cancelled meal',NULL,3),
    ('${id(53)}','${budget}','${id(30)}','${id(42)}','${id(31)}','Savings transfer',NULL,4);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',1250,'one-time','2026-11-08'),
    ('${id(61)}','${budget}','${id(51)}',2000,'one-time','2026-11-09'),
    ('${id(62)}','${budget}','${id(52)}',1000,'one-time','2026-11-10'),
    ('${id(63)}','${budget}','${id(53)}',500,'one-time','2026-11-11');
    INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES
    ('${id(300)}','${budget}','${id(50)}','${id(60)}','${id(60)}',1,'2026-11-08',500,'Recorded payment','manual','applied'),
    ('${id(301)}','${budget}','${id(52)}','${id(62)}','${id(62)}',1,'2026-11-10',250,'Cancelled payment','manual','applied');
    BEGIN;${claims()}
    SELECT public.fn_resolution_mutate(jsonb_build_object('command',c.command,
      'requestId',gen_random_uuid(),'budgetId','${budget}','flowId',c.flow_id,'scheduleId',c.schedule_id,'position',1,'expectedFlowVersion',1)
      || CASE WHEN c.command='occurrence.resolve' THEN jsonb_build_object('paidDate',NULL) ELSE '{}'::jsonb END)
      FROM (VALUES ('${id(50)}','${id(60)}','occurrence.resolve'),('${id(51)}','${id(61)}','occurrence.resolve'),
        ('${id(52)}','${id(62)}','occurrence.skip'),('${id(53)}','${id(63)}','occurrence.resolve')) AS c(flow_id,schedule_id,command);
    COMMIT;
    UPDATE public.history SET created_at='2026-11-08T04:30:00Z';
    SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/history`,
  );
  await expect(row(page, "Groceries")).toBeVisible();
  return realtime;
}
for (const [name, flowId, transactionId] of [
  ["Groceries", id(50), id(300)],
  ["Cancelled meal", id(52), id(301)],
] as const) {
  test(`undo ${name} restores its actual payment identity and keeps both balances`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    const before = await balances();
    await open(page, name, "undo");
    await expect(undo(page)).toContainText(commonEn.historyUndoPayments);
    await expect(undo(page).getByRole("switch")).toHaveCount(0);
    await undo(page)
      .getByRole("button", { name: commonEn.historyUndo, exact: true })
      .click();
    await expect(undo(page)).toHaveCount(0);
    await expect(row(page, name)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "occurrence.unresolve",
      flowId,
      reverseBalance: false,
    });
    expect(await balances()).toEqual(before);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('id',id,'flowId',flow_id,'historyId',history_id,'liveScheduleId',live_schedule_id,'balanceState',balance_state) FROM public.transactions WHERE id='${transactionId}';`,
      ),
    ).toEqual({
      id: transactionId,
      flowId,
      historyId: null,
      liveScheduleId: flowId === id(50) ? id(60) : id(62),
      balanceState: "applied",
    });
  });
}
for (const reverseBalance of [true, false]) {
  test(`empty transfer undo applies its choice ${reverseBalance} to both accounts`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    const before = z.array(z.number()).parse(await balances());
    await open(page, "Savings transfer", "undo");
    const toggle = undo(page).getByRole("switch", {
      name: commonEn.historyReverseBalance,
      exact: true,
    });
    await expect(toggle).toBeChecked();
    if (!reverseBalance) await toggle.click();
    await undo(page)
      .getByRole("button", { name: commonEn.historyUndo, exact: true })
      .click();
    await expect(undo(page)).toHaveCount(0);
    await expect(row(page, "Savings transfer")).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({ flowId: id(53), reverseBalance });
    expect(await balances()).toEqual([
      before[0]! + (reverseBalance ? 500 : 0),
      before[1]! - (reverseBalance ? 500 : 0),
    ]);
  });
}
for (const recovery of ["dialog", "selection", "reload"] as const) {
  test(`lost undo reply keeps the exact event and false reversal through ${recovery} recovery`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    const before = await balances();
    await open(page, "Rent", "undo");
    await undo(page)
      .getByRole("switch", {
        name: commonEn.historyReverseBalance,
        exact: true,
      })
      .click();
    state!.loseNext("fn_resolution_mutate");
    await undo(page)
      .getByRole("button", { name: commonEn.historyUndo, exact: true })
      .click();
    await expect(undo(page).getByRole("status")).toContainText(
      commonEn.occurrenceUnconfirmed,
    );
    const original = commands()[0];
    expect(commands()).toHaveLength(1);
    expect(original).toMatchObject({ flowId: id(51), reverseBalance: false });
    if (recovery === "dialog") {
      await expect(undo(page).getByRole("switch")).toBeDisabled();
      await expect(undo(page).getByRole("switch")).not.toBeChecked();
      await context.setOffline(true);
      await undo(page)
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
      await expect(undo(page).getByRole("status")).toContainText(
        commonEn.occurrenceUnconfirmed,
      );
      expect(commands()).toHaveLength(1);
      await context.setOffline(false);
      await undo(page)
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
    } else {
      if (recovery === "reload") await page.reload();
      else {
        await undo(page)
          .getByRole("button", { name: commonEn.cancel, exact: true })
          .click();
        await detail(page)
          .getByRole("button", { name: commonEn.close, exact: true })
          .click();
        await row(page, "Groceries").locator('[col-id="name"]').click();
      }
      const notice = page
        .getByRole("status")
        .filter({ hasText: commonEn.occurrenceUnconfirmed });
      await expect(notice).toBeVisible();
      await notice
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
      await expect(notice).toHaveCount(0);
    }
    await expect(undo(page)).toHaveCount(0);
    await expect(row(page, "Rent")).toHaveCount(0);
    await expect.poll(commands).toEqual([original, original]);
    expect(await balances()).toEqual(before);
    expect(
      await state!.query(
        `SELECT to_jsonb(count(*)) FROM public.history WHERE flow_id='${id(51)}';`,
      ),
    ).toBe(0);
  });
}
test("each competing flow write requires a new explicit undo review with its actual archived payments", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const before = await balances();
  await open(page, "Groceries", "undo");
  const currentVersion = z
    .number()
    .parse(
      await state!.query(
        `SELECT to_jsonb(version) FROM public.flows WHERE id='${id(50)}';`,
      ),
    );
  const update = (request: number, version: number, name: string) =>
    state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(request), budgetId: budget, flowId: id(50), expectedVersion: version, patch: { name } })});COMMIT;`,
    );
  await update(450, currentVersion, "Current groceries");
  await undo(page)
    .getByRole("button", { name: commonEn.historyUndo, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Current groceries");
  await expect(conflict(page)).toContainText("Recorded payment");
  await expect(conflict(page)).toContainText("$5.00");
  await expect(conflict(page)).toContainText(commonEn.historyUndoPayments);
  expect(commands()).toHaveLength(1);
  await update(451, currentVersion + 1, "Latest groceries");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Latest groceries");
  expect(commands()).toHaveLength(2);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toHaveCount(0);
  await expect(detail(page)).toHaveCount(0);
  expect(commands().map((command) => command.expectedFlowVersion)).toEqual([
    currentVersion,
    currentVersion + 1,
    currentVersion + 2,
  ]);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(await balances()).toEqual(before);
});
test("a reader can inspect history after edit authority is revoked but cannot undo", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page, "Rent", "undo");
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(undo(page)).toHaveCount(0);
  await expect(detail(page)).toBeVisible();
  await expect(
    detail(page).getByRole("button", {
      name: commonEn.historyUndo,
      exact: true,
    }),
  ).toBeDisabled();
  await detail(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await row(page, "Groceries").locator('[col-id="name"]').click();
  await expect(
    await toolbarControl(page, commonEn.historyUndo, commonEn.moreOptions),
  ).toBeDisabled();
  await (
    await toolbarControl(page, commonEn.historyView, commonEn.moreOptions)
  ).click();
  await expect(detail(page)).toContainText("Recorded payment");
  expect(commands()).toEqual([]);
});
async function open(
  page: Page,
  name: string,
  action: "view" | "undo",
  language: "en" | "es" = "en",
) {
  const labels = language === "en" ? commonEn : commonEs;
  await row(page, name).locator('[col-id="name"]').click();
  await (
    await toolbarControl(
      page,
      action === "view" ? labels.historyView : labels.historyUndo,
      labels.moreOptions,
    )
  ).click();
  await expect(action === "view" ? detail(page) : undo(page)).toBeVisible();
}
async function balances() {
  return state!.query(
    "SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts;",
  );
}
for (const language of ["en", "es"] as const) {
  const labels = language === "en" ? commonEn : commonEs;
  test(`${language} recorded detail keeps original labels, actual payments and local action date after live edits`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const realtime = await setup(page, origins.get(context)!, language);
    const versions = z
      .object({ account: z.number(), category: z.number(), flow: z.number() })
      .parse(
        await state!.query(
          `SELECT jsonb_build_object('account',(SELECT version FROM public.accounts WHERE id='${id(30)}'),
        'category',(SELECT version FROM public.categories WHERE id='${id(40)}'),'flow',(SELECT version FROM public.flows WHERE id='${id(50)}'));`,
        ),
      );
    const committed = z.object({ scopeRevision: z.number() }).parse(
      await state!.query(`BEGIN;${claims()}
      SELECT public.fn_account_mutate(${json({ command: "account.update", requestId: id(400), budgetId: budget, accountId: id(30), expectedVersion: versions.account, patch: { name: "Current checking" } })});
      SELECT public.fn_category_mutate(${json({ command: "category.update", requestId: id(401), budgetId: budget, categoryId: id(40), expectedVersion: versions.category, patch: { name: "Current food" } })});
      SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(402), budgetId: budget, flowId: id(50), expectedVersion: versions.flow, patch: { name: "Current groceries" } })});
      COMMIT;`),
    );
    realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "budget", id: budget },
      reason: "queue-overflow",
    });
    await expect
      .poll(
        () =>
          state!.requests.filter(
            (entry) =>
              entry.name === "fn_history_search_read" &&
              z
                .object({ expectedScopeRevision: z.number().nullable() })
                .parse(entry.request).expectedScopeRevision ===
                committed.scopeRevision,
          ).length,
      )
      .toBeGreaterThan(0);
    await expect(row(page, "Groceries")).toContainText("Checking");
    await open(page, "Groceries", "view", language);
    await expect(detail(page).locator("[data-history-payment]")).toHaveCount(1);
    await expect(detail(page)).toContainText(labels.historyActualAmount);
    await expect(detail(page)).toContainText(labels.historyBudgetedAmount);
    await expect(detail(page)).toContainText("Recorded grocery notes");
    await expect(detail(page)).toContainText(
      language === "en" ? "11/7/26" : "7/11/26",
    );
    await expect(detail(page)).not.toContainText("Current checking");
    await expect(detail(page).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    await detail(page).locator('ion-segment-button[value="flow"]').click();
    await expect(detail(page)).toContainText(labels.historyCurrentFlowHelp);
    await expect(detail(page)).toContainText("Current groceries");
    await expect(detail(page)).toContainText("Current checking");
    await detail(page).locator('ion-segment-button[value="event"]').click();
    await expect(detail(page)).toContainText("Recorded payment");
    expect(commands()).toEqual([]);
    await page.screenshot({
      path: test.info().outputPath(`history-detail-${language}.png`),
      fullPage: true,
    });
  });
  test(`${language} status choice survives reload, empty selection and column reset`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, language);
    await (
      await toolbarControl(page, labels.historyFilter, labels.moreOptions)
    ).click();
    const filter = page.locator("ion-modal.history-filter-dialog.show-modal");
    await filter
      .getByRole("checkbox", { name: labels.historyResolved, exact: true })
      .click();
    await filter
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(row(page, "Groceries")).toHaveCount(0);
    await expect(row(page, "Cancelled meal")).toBeVisible();
    await page.reload();
    await expect(row(page, "Cancelled meal")).toBeVisible();
    await expect(row(page, "Rent")).toHaveCount(0);
    await (
      await toolbarControl(page, labels.gridSettings, labels.moreOptions)
    ).click();
    const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
    await settings.getByText(labels.gridReset, { exact: true }).click();
    await settings
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(row(page, "Rent")).toHaveCount(0);
    await (
      await toolbarControl(page, labels.historyFilter, labels.moreOptions)
    ).click();
    await filter
      .getByRole("checkbox", { name: labels.historyDeleted, exact: true })
      .click();
    await filter
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(page.getByTestId("history-empty")).toContainText(
      labels.historyNoStatuses,
    );
    await page.reload();
    await expect(page.getByTestId("history-empty")).toContainText(
      labels.historyNoStatuses,
    );
  });
}
for (const reverseBalance of [true, false]) {
  test(`empty resolution undo preserves the explicit reversal choice ${reverseBalance}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    const before = z.array(z.number()).parse(await balances());
    await open(page, "Rent", "undo");
    const toggle = undo(page).getByRole("switch", {
      name: commonEn.historyReverseBalance,
      exact: true,
    });
    await expect(toggle).toBeChecked();
    if (!reverseBalance) await toggle.click();
    await undo(page)
      .getByRole("button", { name: commonEn.historyUndo, exact: true })
      .click();
    await expect(undo(page)).toHaveCount(0);
    await expect(detail(page)).toHaveCount(0);
    await expect(row(page, "Rent")).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "occurrence.unresolve",
      reverseBalance,
      flowId: id(51),
    });
    expect(await balances()).toEqual([
      before[0]! + (reverseBalance ? 2000 : 0),
      before[1],
    ]);
  });
}

for (const failure of ["protected", "missing-parent"] as const) {
  test(`${failure} history stays inspectable and refuses undo without dispatch`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    if (failure === "protected") {
      await state!.query(
        `INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position,paid_from_account_id) VALUES ('${id(500)}','${budget}','USD','${id(60)}','${id(60)}',1,'${id(30)}');UPDATE public.transactions SET source='receipt',receipt_id='${id(500)}' WHERE id='${id(300)}';SELECT to_jsonb(true);`,
      );
    } else {
      const impact = z
        .object({
          scopeRevision: z.number(),
          flow: z.object({ version: z.number() }),
        })
        .parse(
          await state!.query(
            `BEGIN;${claims()}SELECT public.fn_flow_deletion_read(${json({ budgetId: budget, flowId: id(50) })});COMMIT;`,
          ),
        );
      await state!.query(
        `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.delete", requestId: id(510), budgetId: budget, flowId: id(50), expectedVersion: impact.flow.version, expectedScopeRevision: impact.scopeRevision, replacement: null })});COMMIT;`,
      );
      await page.reload();
      await expect(row(page, "Groceries")).toBeVisible();
    }
    const before = await balances();
    await open(page, "Groceries", "view");
    await expect(detail(page)).toContainText("Recorded payment");
    await expect(detail(page).getByRole("alert")).toContainText(
      failure === "protected"
        ? commonEn.historyUndoProtectedPayment
        : commonEn.historyUndoMissingParent,
    );
    await expect(
      detail(page).getByRole("button", {
        name: commonEn.historyUndo,
        exact: true,
      }),
    ).toBeDisabled();
    if (failure === "missing-parent") {
      await detail(page).locator('ion-segment-button[value="flow"]').click();
      await expect(detail(page)).toContainText(commonEn.historyMissingFlow);
    }
    expect(commands()).toEqual([]);
    expect(await balances()).toEqual(before);
  });
}

test("canceling a held archived read cannot replace the next event inspection", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  state!.holdNext("fn_history_transactions_read");
  await open(page, "Groceries", "view");
  await expect.poll(() => state!.waiting()).toBe(true);
  await detail(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(detail(page)).toHaveCount(0);
  await open(page, "Rent", "view");
  await expect(
    detail(page).getByRole("button", {
      name: commonEn.historyUndo,
      exact: true,
    }),
  ).toBeEnabled();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(detail(page)).toContainText("Rent");
  await expect(detail(page)).not.toContainText("Recorded payment");
  expect(commands()).toEqual([]);
});

test("a failed archive can retry and a dismissed explicit refresh cannot reopen its event", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  state!.loseNext("fn_history_transactions_read");
  await open(page, "Groceries", "view");
  await expect(detail(page).getByRole("alert")).toBeVisible();
  await detail(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(detail(page)).toContainText("Recorded payment");
  await detail(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  state!.loseNext("fn_history_transactions_read");
  await open(page, "Rent", "view");
  await expect(detail(page).getByRole("alert")).toBeVisible();
  state!.holdNext("fn_budget_occurrences_read");
  await detail(page)
    .getByRole("button", { name: commonEn.historyRefresh, exact: true })
    .click();
  await expect.poll(() => state!.waiting()).toBe(true);
  await detail(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(detail(page)).toHaveCount(0);
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(row(page, "Rent")).toBeVisible();
  await open(page, "Cancelled meal", "view");
  await expect(detail(page)).toContainText("Cancelled payment");
  await expect(detail(page)).not.toContainText("Rent");
});

test("a retired search reply cannot replace the current query", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const search = await searchBox(page);
  state!.holdNext("fn_history_search_read");
  await search.fill("Groceries");
  await expect.poll(() => state!.waiting()).toBe(true);
  await search.fill("Rent");
  await expect(row(page, "Rent")).toBeVisible();
  await expect(row(page, "Groceries")).toHaveCount(0);
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(row(page, "Rent")).toBeVisible();
  await expect(row(page, "Groceries")).toHaveCount(0);
  expect(commands()).toEqual([]);
});

for (const language of ["en", "es"] as const) {
  test(`${language} indexed search interprets money, local dates and text operators`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, language);
    const search = await searchBox(page, language);
    for (const query of [
      language === "en" ? "-20.00" : "-20,00",
      "Rent OR absent",
      '"Rent" -Groceries',
    ]) {
      await search.fill(query);
      await expect(row(page, "Rent")).toBeVisible();
      await expect(row(page, "Groceries")).toHaveCount(0);
    }
    await search.fill(language === "en" ? "11/07/2026" : "07/11/2026");
    await expect(row(page, "Groceries")).toBeVisible();
    await expect(row(page, "Cancelled meal")).toBeVisible();
    await search.fill("unmatched historical query");
    await expect(page.getByTestId("history-empty")).toContainText(
      (language === "en" ? commonEn : commonEs).historyNoResults,
    );
    await search.fill("");
    await expect(row(page, "Rent")).toBeVisible();
  });
}

test("all indexed pages are reachable and retain actual history identities", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await state!
    .query(`INSERT INTO public.history(id,budget_id,flow_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,created_at,updated_at)
    SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,budget_id,NULL,
      ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,1,status,due_date,pay_on_date,'Archived purchase '||n,amount,account_snapshot,category_snapshot,
      jsonb_set(schedule_snapshot,'{id}',to_jsonb('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))),created_at,updated_at
    FROM public.history CROSS JOIN generate_series(1000,1103) n WHERE flow_id='${id(51)}';SELECT to_jsonb(true);`);
  await page.reload();
  await expect(grid(page).getByRole("grid")).toHaveAttribute(
    "aria-rowcount",
    "109",
  );
  expect(
    state!.requests.filter((r) => r.name === "fn_history_search_read").length,
  ).toBeGreaterThanOrEqual(3);
  const search = await searchBox(page);
  await search.fill('"Archived purchase 1103"');
  await expect(row(page, "Archived purchase 1103")).toHaveAttribute(
    "row-id",
    id(1103),
  );
  await open(page, "Archived purchase 1103", "view");
  await expect(detail(page)).toContainText(commonEn.historyUndoMissingParent);
  expect(commands()).toEqual([]);
});

test("failed status storage rolls back and retry persists alongside column visibility", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page, origins.get(context)!);
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let fail = true;
    prototype.setItem = function (key, value) {
      if (fail && key.startsWith("preferences:v1:")) {
        fail = false;
        throw new Error("Synthetic preferences unavailable");
      }
      return original.call(this, key, value);
    };
  });
  await (
    await toolbarControl(page, commonEn.historyFilter, commonEn.moreOptions)
  ).click();
  const filter = page.locator("ion-modal.history-filter-dialog.show-modal");
  const resolved = filter.getByRole("checkbox", {
    name: commonEn.historyResolved,
    exact: true,
  });
  await resolved.click();
  await expect(filter.getByRole("alert")).toBeVisible();
  await expect(resolved).toBeChecked();
  await filter
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(filter.getByRole("alert")).toHaveCount(0);
  await expect(resolved).not.toBeChecked();
  await filter
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await (
    await toolbarControl(page, commonEn.gridSettings, commonEn.moreOptions)
  ).click();
  const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await settings
    .getByRole("checkbox", { name: commonEn.gridAccount, exact: true })
    .click();
  await settings
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    grid(page).getByRole("columnheader", {
      name: commonEn.gridAccount,
      exact: true,
    }),
  ).toHaveCount(0);
  await page.reload();
  await expect(row(page, "Cancelled meal")).toBeVisible();
  await expect(row(page, "Groceries")).toHaveCount(0);
  await expect(
    grid(page).getByRole("columnheader", {
      name: commonEn.gridAccount,
      exact: true,
    }),
  ).toHaveCount(0);
});

test("failed durable undo storage refuses transport and keeps the selected balance choice", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const before = await balances();
  await open(page, "Rent", "undo");
  await undo(page)
    .getByRole("switch", { name: commonEn.historyReverseBalance, exact: true })
    .click();
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let fail = true;
    prototype.setItem = function (key, value) {
      if (fail && key.startsWith("essential-budget:occurrence-mutation:v1:")) {
        fail = false;
        throw new Error("Synthetic storage unavailable");
      }
      return original.call(this, key, value);
    };
  });
  await undo(page)
    .getByRole("button", { name: commonEn.historyUndo, exact: true })
    .click();
  const recovery = undo(page)
    .getByRole("alert")
    .filter({ hasText: commonEn.budgetRecoveryError });
  await expect(recovery).toBeVisible();
  expect(commands()).toEqual([]);
  expect(await balances()).toEqual(before);
  await recovery
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(recovery).toHaveCount(0);
  await expect(undo(page).getByRole("switch")).not.toBeChecked();
  await undo(page)
    .getByRole("button", { name: commonEn.historyUndo, exact: true })
    .click();
  await expect(undo(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    flowId: id(51),
    reverseBalance: false,
  });
  expect(await balances()).toEqual(before);
});

test("full access revocation retires an open inspection and removes financial rows", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page, "Groceries", "view");
  await expect(detail(page)).toContainText("Recorded payment");
  await state!.query(
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(detail(page)).toHaveCount(0);
  await expect(grid(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: commonEn.backToBudgets, exact: true }),
  ).toBeVisible();
  expect(commands()).toEqual([]);
});

test("sign-out retires a held archived read before it can publish private rows", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  state!.holdNext("fn_history_transactions_read");
  await open(page, "Groceries", "view");
  await expect.poll(() => state!.waiting()).toBe(true);
  const subscriptions = realtime.count();
  const second = await context.newPage();
  try {
    await second.goto(origins.get(context)! + "/preferences");
    await expect.poll(realtime.count).toBeGreaterThan(subscriptions);
    await second.evaluate(
      (reference) =>
        localStorage.removeItem(`essential-budget:auth:${reference}`),
      browserConnection.projectReference,
    );
    await expect(detail(page)).toHaveCount(0);
    state!.release();
    await expect.poll(() => state!.waiting()).toBe(false);
    await expect(grid(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toEqual([]);
  } finally {
    await second.close();
  }
});

test("a failed search has an explicit bounded retry without publishing stale matches", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  state!.loseNext("fn_history_search_read");
  const search = await searchBox(page);
  await search.fill("Rent");
  const failure = page.locator(".history-view").getByRole("alert");
  await expect(failure).toBeVisible();
  await expect(row(page, "Groceries")).toHaveCount(0);
  await failure
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(failure).toHaveCount(0);
  await expect(row(page, "Rent")).toBeVisible();
  await expect(row(page, "Groceries")).toHaveCount(0);
});

test("using the reviewed current version returns to inspection without undoing", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const before = await balances();
  await open(page, "Groceries", "undo");
  const version = z
    .number()
    .parse(
      await state!.query(
        `SELECT to_jsonb(version) FROM public.flows WHERE id='${id(50)}';`,
      ),
    );
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(550), budgetId: budget, flowId: id(50), expectedVersion: version, patch: { name: "Reviewed current groceries" } })});COMMIT;`,
  );
  await undo(page)
    .getByRole("button", { name: commonEn.historyUndo, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Reviewed current groceries");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictUseServer, exact: true })
    .click();
  await expect(conflict(page)).toHaveCount(0);
  await expect(undo(page)).toHaveCount(0);
  await expect(detail(page)).toContainText("Recorded payment");
  await detail(page).locator('ion-segment-button[value="flow"]').click();
  await expect(detail(page)).toContainText("Reviewed current groceries");
  expect(commands()).toHaveLength(1);
  expect(await balances()).toEqual(before);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.history WHERE flow_id='${id(50)}';`,
    ),
  ).toBe(1);
});
