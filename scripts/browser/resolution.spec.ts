import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { transactionCommandSchema } from "../../packages/core/src/transactions.js";
import { resolutionCommandSchema } from "../../packages/core/src/resolutions.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

// Browser-only globals inside page.evaluate; the runner compiles with Node libraries.
declare const window: Pick<EventTarget, "dispatchEvent"> & {
  history: { pushState(data: unknown, title: string, url: string): void };
};
declare const PopStateEvent: {
  new (type: string, init: { state: unknown }): Event;
};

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
  await page.clock.setFixedTime(new Date("2026-11-07T12:00:00.000Z"));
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
const prompt = (page: Page) =>
  page.locator("ion-modal.occurrence-resolution-dialog.show-modal");
const form = (page: Page) =>
  page.locator("ion-modal.occurrence-form-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const row = (page: Page, schedule = 61) =>
  page.locator(`.planner-grid [row-id="${id(schedule)}:1"]`);
const commands = () =>
  state!.requests
    .filter((entry) => entry.name === "fn_resolution_mutate")
    .map((entry) => resolutionCommandSchema.parse(entry.request));

for (const language of ["en", "es"] as const) {
  test(`${language} balance feedback keeps two committed accounts readable and names literal`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 900 });
    await setup(page, origins.get(context)!, { language });
    await state!.query(
      `UPDATE public.accounts SET name='<b>Checking</b>' WHERE id='${id(30)}';SELECT to_jsonb(true);`,
    );
    await open(page, "resolve", language, 62);
    await expect(row(page, 62)).toHaveCount(0);
    await expect(prompt(page)).toHaveCount(0);
    const toast = page.locator("ion-toast.balance-change-toast");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(
      language === "en"
        ? "<b>Checking</b>: $100.00 to $95.00"
        : "<b>Checking</b>: de 100,00\u00a0US$ a 95,00\u00a0US$",
    );
    await expect(toast).toContainText(
      language === "en"
        ? "Savings: $50.00 to $55.00"
        : "Savings: de 50,00\u00a0US$ a 55,00\u00a0US$",
    );
    await expect(toast.locator("b")).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath(`balance-feedback-${language}.png`),
    });
    await toast
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(toast).toHaveCount(0);
    expect(await result()).toMatchObject({
      balances: [9500, 5500],
      receipts: 1,
    });
  });
}

test("balance feedback drops a held committed reply after leaving the budget", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  state!.holdNext("fn_resolution_mutate");
  await open(page, "resolve");
  await prompt(page)
    .getByRole("button", { name: commonEn.resolveAnyway, exact: true })
    .click();
  await expect.poll(() => state!.waiting()).toBe(true);
  await page.evaluate(() => {
    const state = { key: crypto.randomUUID() };
    window.history.pushState(state, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate", { state }));
  });
  await expect(page).toHaveURL(origins.get(context)! + "/");
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  // Observe beyond the 500 ms settling window after the committed reply is released.
  await page.waitForTimeout(700);
  await expect(page.locator("ion-toast.balance-change-toast")).toHaveCount(0);
  expect(await result()).toMatchObject({ balances: [8750, 5000], receipts: 1 });
});

test("balance feedback clears a visible notification on live session refusal", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page, "resolve");
  await prompt(page)
    .getByRole("button", { name: commonEn.resolveAnyway, exact: true })
    .click();
  const toast = page.locator("ion-toast.balance-change-toast");
  await expect(toast).toBeVisible();
  await state!.query(
    `DELETE FROM auth.sessions WHERE id='${id(101)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(toast).toHaveCount(0, { timeout: 2000 });
  await expect(
    page.getByRole("button", { name: commonEn.switchGroup, exact: true }),
  ).toBeVisible();
});

test("balance feedback ignores another writer's committed financial change", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  const command = resolutionCommandSchema.parse({
    command: "occurrence.resolve",
    requestId: id(9900),
    budgetId: budget,
    flowId: id(51),
    scheduleId: id(61),
    position: 1,
    expectedFlowVersion: 1,
    paidDate: null,
  });
  await state!.query(
    `BEGIN;${claims(2)}SELECT public.fn_resolution_mutate(${json(command)});COMMIT;`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(row(page)).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(page.locator("ion-toast.balance-change-toast")).toHaveCount(0);
  expect(await result()).toMatchObject({ balances: [8750, 5000], receipts: 1 });
});
async function setup(
  page: Page,
  origin: string,
  options: {
    language?: "en" | "es";
    payment?: boolean;
    range?: boolean;
    protected?: boolean;
  } = {},
) {
  state = await createOnboardingFixture(options.language ?? "en", true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
    ('${id(30)}','${budget}','Checking','checking',10000,1),('${id(31)}','${budget}','Savings','savings',5000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES
    ('${id(40)}','${budget}','Food','expense',1),('${id(41)}','${budget}','Salary','income',2),('${id(42)}','${budget}','Move money','transfer',3);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name,spans_period,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(41)}',NULL,'Payday',false,1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}',NULL,'Groceries',${options.range !== false},2),
    ('${id(52)}','${budget}','${id(30)}','${id(42)}','${id(31)}','Savings transfer',true,3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',3000,'one-time','2026-11-08'),
    ('${id(61)}','${budget}','${id(51)}',1250,'one-time','2026-11-09'),
    ('${id(62)}','${budget}','${id(52)}',500,'one-time','2026-11-10');
    ${
      options.payment
        ? `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES
    ('${id(300)}','${budget}','${id(51)}','${id(61)}','${id(61)}',1,'2026-11-09',500,'Synthetic payment','${options.protected ? "bank-reconciled" : "manual"}','applied');`
        : ""
    }
    SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/planner`,
  );
  await expect(row(page)).toContainText("Groceries");
  return realtime;
}
async function open(
  page: Page,
  action: "resolve" | "skip",
  language: "en" | "es" = "en",
  schedule = 61,
) {
  const labels = language === "en" ? commonEn : commonEs;
  await row(page, schedule).locator('[col-id="name"]').click();
  await (
    await toolbarControl(
      page,
      action === "resolve" ? labels.resolveOccurrence : labels.deleteOccurrence,
      labels.moreOptions,
    )
  ).click();
}
async function result() {
  return state!.query(`SELECT jsonb_build_object(
    'balances',(SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts),
    'history',(SELECT COALESCE(jsonb_agg(jsonb_build_object('status',status,'amount',amount,'schedule',schedule_id,'paidDate',paid_date)),'[]'::jsonb) FROM public.history),
    'open',(SELECT count(*) FROM public.transactions WHERE history_id IS NULL),
    'archived',(SELECT count(*) FROM public.transactions WHERE history_id IS NOT NULL),
    'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command IN ('occurrence.resolve','occurrence.skip')));`);
}
for (const language of ["en", "es"] as const) {
  const labels = language === "en" ? commonEn : commonEs;
  test(`${language} no-payment Add opens a clean prefill and explicit Save records it before resolution`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 393, height: 900 });
    await setup(page, origins.get(context)!, { language });
    await open(page, "resolve", language);
    await expect(prompt(page)).toContainText(labels.resolveNoTransactionsHelp);
    await prompt(page)
      .getByRole("button", { name: labels.addTransaction, exact: true })
      .click();
    await expect(form(page)).toBeVisible();
    const amount = form(page).getByRole("textbox", {
      name: labels.transactionAmount,
      exact: true,
    });
    await expect(amount).toHaveValue(
      language === "en" ? "$12.50" : "12,50\u00a0US$",
    );
    await expect(
      form(page).getByRole("button", {
        name: labels.transactionDate,
        exact: true,
      }),
    ).toContainText(language === "en" ? "11/9/26" : "9/11/26");
    await form(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toEqual([]);
    expect(
      state!.requests.filter((entry) => entry.name === "fn_occurrence_save"),
    ).toEqual([]);
    await open(page, "resolve", language);
    await prompt(page)
      .getByRole("button", { name: labels.addTransaction, exact: true })
      .click();
    await expect(form(page)).toBeVisible();
    await form(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toEqual([]);
    await open(page, "resolve", language);
    await expect(row(page)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(await result()).toEqual({
      balances: [8750, 5000],
      history: [
        { status: "resolved", amount: -1250, schedule: id(61), paidDate: null },
      ],
      open: 0,
      archived: 1,
      receipts: 1,
    });
  });
  test(`${language} Resolve Anyway posts the planned amount once`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, { language });
    await open(page, "resolve", language);
    expect(commands()).toEqual([]);
    await prompt(page)
      .getByRole("button", { name: labels.resolveAnyway, exact: true })
      .click();
    await expect(row(page)).toHaveCount(0);
    const toast = page.locator("ion-toast.balance-change-toast");
    await expect(toast).toContainText(
      language === "en"
        ? "Checking: $100.00 to $87.50"
        : "Checking: de 100,00\u00a0US$ a 87,50\u00a0US$",
    );
    await expect(toast).toHaveAttribute("color", "medium");
    await expect(toast).toHaveJSProperty("duration", 4000);
    await expect(toast).toHaveAttribute("position", "top");

    expect(await result()).toEqual({
      balances: [8750, 5000],
      history: [
        { status: "resolved", amount: -1250, schedule: id(61), paidDate: null },
      ],
      open: 0,
      archived: 0,
      receipts: 1,
    });
    await expect(toast).toHaveCount(0, { timeout: 7000 });
  });
  test(`${language} deleting a paid event archives its payments and preserves the balance`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, { language, payment: true });
    await open(page, "skip", language);
    await expect(prompt(page)).toContainText("Groceries");
    await expect(prompt(page)).toContainText(
      labels.deleteOccurrencePosition.replace("{{position}}", "1"),
    );
    await expect(
      prompt(page).getByTestId("delete-with-transactions-warning"),
    ).toContainText(labels.deleteOccurrenceBalanceTitle);
    await prompt(page)
      .getByRole("button", {
        name: labels.deleteOccurrenceConfirm,
        exact: true,
      })
      .click();
    await expect(row(page)).toHaveCount(0);
    expect(await result()).toEqual({
      balances: [10000, 5000],
      history: [
        { status: "deleted", amount: -500, schedule: id(61), paidDate: null },
      ],
      open: 0,
      archived: 1,
      receipts: 1,
    });
  });
}
test("dated income resolves directly and range transfers use both authoritative account postings without a dead-end prompt", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page, "resolve", "en", 60);
  await expect(row(page, 60)).toHaveCount(0);
  await expect(prompt(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    command: "occurrence.resolve",
    flowId: id(50),
    scheduleId: id(60),
    expectedFlowVersion: 1,
    paidDate: null,
  });
  await open(page, "resolve", "en", 62);
  await expect(row(page, 62)).toHaveCount(0);
  await expect(prompt(page)).toHaveCount(0);
  expect(
    await state!.query(
      "SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts;",
    ),
  ).toEqual([12500, 5500]);
  expect(commands()).toHaveLength(2);
});
test("recorded manual payments resolve without a second balance change and preserve explicit paid date", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, { payment: true });
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_occurrence_mutate(${json({ command: "occurrence.update", requestId: id(450), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: 1, expectedVersion: null, patch: { paidDate: { operation: "set", value: "2026-11-06" } } })});COMMIT;`,
  );
  await (
    await toolbarControl(page, commonEn.plannerRefresh, commonEn.moreOptions)
  ).click();
  await open(page, "resolve");
  await expect(row(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    expectedFlowVersion: 2,
    paidDate: "2026-11-06",
  });
  expect(await result()).toEqual({
    balances: [10000, 5000],
    history: [
      {
        status: "resolved",
        amount: -500,
        schedule: id(61),
        paidDate: "2026-11-06",
      },
    ],
    open: 0,
    archived: 1,
    receipts: 1,
  });
});
for (const action of ["resolve", "skip"] as const)
  for (const reload of [false, true]) {
    test(`lost ${action} reply retries the exact request ${reload ? "after reload" : "inside its action"}`, async ({
      page,
      context,
    }) => {
      await setup(page, origins.get(context)!, { payment: true });
      state!.withholdChanges();
      state!.loseNext("fn_resolution_mutate");
      await open(page, action);
      if (action === "skip")
        await prompt(page)
          .getByRole("button", {
            name: commonEn.deleteOccurrenceConfirm,
            exact: true,
          })
          .click();
      await expect(prompt(page).getByRole("status")).toContainText(
        commonEn.occurrenceUnconfirmed,
      );
      const original = commands()[0];
      expect(commands()).toHaveLength(1);
      if (reload) {
        await page.reload();
        const notice = page
          .getByRole("status")
          .filter({ hasText: commonEn.occurrenceUnconfirmed });
        await expect(notice).toBeVisible();
        await notice
          .getByRole("button", { name: commonEn.retry, exact: true })
          .click();
        await expect(notice).toHaveCount(0);
      } else {
        await context.setOffline(true);
        await prompt(page)
          .locator(".occurrence-resolution-actions, .occurrence-delete-actions")
          .getByRole("button", { name: commonEn.retry, exact: true })
          .click();
        await expect(prompt(page).getByRole("status")).toContainText(
          commonEn.occurrenceUnconfirmed,
        );
        expect(commands()).toHaveLength(1);
        await context.setOffline(false);
        await prompt(page)
          .locator(".occurrence-resolution-actions, .occurrence-delete-actions")
          .getByRole("button", { name: commonEn.retry, exact: true })
          .click();
      }
      await expect(prompt(page)).toHaveCount(0);
      await expect(row(page)).toHaveCount(0);
      await expect.poll(commands).toEqual([original, original]);
      expect(await result()).toEqual({
        balances: [10000, 5000],
        history: [
          {
            status: action === "resolve" ? "resolved" : "deleted",
            amount: -500,
            schedule: id(61),
            paidDate: null,
          },
        ],
        open: 0,
        archived: 1,
        receipts: 1,
      });
    });
  }
test("resolution requires explicit current payment review after each competing write", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page, "resolve");
  await expect(prompt(page)).toBeVisible();
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_transaction_mutate(${json(transactionCommandSchema.parse({ command: "transaction.create", requestId: id(450), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: 1, input: { date: "2026-11-07", amount: 700, description: "Current payment" } }))});COMMIT;`,
  );
  await prompt(page)
    .getByRole("button", { name: commonEn.resolveAnyway, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Current payment");
  await expect(conflict(page)).toContainText("$7.00");
  expect(commands()).toHaveLength(1);
  expect(commands()[0]!.expectedFlowVersion).toBe(1);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_transaction_mutate(${json(transactionCommandSchema.parse({ command: "transaction.create", requestId: id(451), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: 2, input: { date: "2026-11-07", amount: 300, description: "Later payment" } }))});COMMIT;`,
  );
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Later payment");
  await expect(conflict(page)).toContainText("$3.00");
  expect(commands()).toHaveLength(2);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toHaveCount(0);
  await expect(row(page)).toHaveCount(0);
  expect(commands().map((command) => command.expectedFlowVersion)).toEqual([
    1, 2, 3,
  ]);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(await result()).toEqual({
    balances: [9000, 5000],
    history: [
      { status: "resolved", amount: -1000, schedule: id(61), paidDate: null },
    ],
    open: 0,
    archived: 2,
    receipts: 1,
  });
});
for (const action of ["resolve", "skip"] as const) {
  test(`protected payments refuse ${action} without dispatch or data changes`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, {
      payment: true,
      protected: true,
    });
    const before = await result();
    await open(page, action);
    await expect(prompt(page).getByRole("alert")).toHaveText(
      commonEn.occurrenceResolutionProtected,
    );
    await expect(
      prompt(page).getByRole("button", {
        name:
          action === "resolve"
            ? commonEn.resolveOccurrence
            : commonEn.deleteOccurrenceConfirm,
        exact: true,
      }),
    ).toBeDisabled();
    await prompt(page)
      .getByRole("button", { name: commonEn.close, exact: true })
      .click();
    expect(commands()).toEqual([]);
    expect(await result()).toEqual(before);
  });
}
test("authority loss retires the pinned confirmation and disables both actions", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page, "resolve");
  await expect(prompt(page)).toBeVisible();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(prompt(page)).toHaveCount(0);
  await row(page).locator('[col-id="name"]').click();
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  await expect(
    await toolbarControl(page, commonEn.deleteOccurrence, commonEn.moreOptions),
  ).toBeDisabled();
  expect(commands()).toEqual([]);
});
test("a confirmation keeps its original event when another selected occurrence is requested", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page, "resolve");
  await expect(prompt(page)).toBeVisible();
  // A background route navigation can change selection while the modal still owns the original.
  await page.evaluate(
    (path) => {
      const state = { key: crypto.randomUUID() };
      window.history.pushState(state, "", path);
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
    },
    `/budgets/${budget}/planner?itemId=${id(50)}&dueDate=2026-11-08`,
  );
  await expect(row(page, 60)).toHaveAttribute("aria-selected", "true");
  await prompt(page)
    .getByRole("button", { name: commonEn.resolveAnyway, exact: true })
    .click();
  await expect(row(page)).toHaveCount(0);
  await expect(row(page, 60)).toContainText("Payday");
  expect(commands()[0]).toMatchObject({
    flowId: id(51),
    scheduleId: id(61),
    position: 1,
  });
});

for (const changed of ["protected", "retimed"] as const) {
  test(`delete conflict refuses an original that is now ${changed}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, { payment: true });
    await open(page, "skip");
    await expect(prompt(page)).toBeVisible();
    await state!.query(
      changed === "protected"
        ? `UPDATE public.transactions SET source='bank-reconciled',version=2 WHERE id='${id(300)}';UPDATE public.flows SET version=2 WHERE id='${id(51)}';SELECT to_jsonb(true);`
        : `UPDATE public.schedules SET one_time_date='2026-11-11',version=2 WHERE id='${id(61)}';UPDATE public.flows SET version=2 WHERE id='${id(51)}';SELECT to_jsonb(true);`,
    );
    await prompt(page)
      .getByRole("button", {
        name: commonEn.deleteOccurrenceConfirm,
        exact: true,
      })
      .click();
    await expect(conflict(page)).toBeVisible();
    await expect(conflict(page).getByRole("alert")).toBeVisible();
    await expect(
      conflict(page).getByRole("button", {
        name: commonEn.conflictRetryChanges,
        exact: true,
      }),
    ).toBeDisabled();
    if (changed === "protected") {
      await expect(conflict(page)).toContainText(
        commonEn.occurrenceResolutionProtected,
      );
      await conflict(page)
        .getByRole("button", { name: commonEn.conflictUseServer, exact: true })
        .click();
    } else {
      await conflict(page)
        .getByRole("button", { name: commonEn.close, exact: true })
        .click();
      await prompt(page)
        .getByRole("button", { name: commonEn.close, exact: true })
        .click();
    }
    await expect(prompt(page)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(await result()).toEqual({
      balances: [10000, 5000],
      history: [],
      open: 1,
      archived: 0,
      receipts: 0,
    });
  });
}

test("an in-flight direct resolution blocks another selected event until the committed reply arrives", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, { payment: true });
  state!.holdNext("fn_resolution_mutate");
  await open(page, "resolve");
  await expect.poll(() => state!.waiting()).toBe(true);
  await row(page, 60).locator('[col-id="name"]').click();
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  await expect(
    await toolbarControl(page, commonEn.deleteOccurrence, commonEn.moreOptions),
  ).toBeDisabled();
  expect(commands()).toHaveLength(1);
  state!.release();
  await expect(row(page)).toHaveCount(0);
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeEnabled();
  expect(await result()).toEqual({
    balances: [10000, 5000],
    history: [
      { status: "resolved", amount: -500, schedule: id(61), paidDate: null },
    ],
    open: 0,
    archived: 1,
    receipts: 1,
  });
});

test("closing an editor permits immediate reopening during its held refresh while resolution stays blocked", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, { payment: true });
  await row(page).locator('[col-id="name"]').dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toBeFocused();
  state!.holdNext("fn_budget_occurrences_read");
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  await expect(
    await toolbarControl(page, commonEn.deleteOccurrence, commonEn.moreOptions),
  ).toBeDisabled();
  await row(page).locator('[col-id="name"]').dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toHaveValue("Groceries");
  state!.release();
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toEqual([]);
  expect(await result()).toEqual({
    balances: [10000, 5000],
    history: [],
    open: 1,
    archived: 0,
    receipts: 0,
  });
});
