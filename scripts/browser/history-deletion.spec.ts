import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { historyDeletionCommandSchema } from "../../packages/core/src/history-deletion.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import {
  account,
  flow,
  history,
  schedule,
  seed,
  transaction,
} from "../tests/history-deletion-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { fixedCalendarClock } from "./date-clock-fixture.js";

test.use({
  syntheticGateway: true,
  timezoneId: "America/New_York",
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let errors: string[] = [];
const name = "Synthetic archived label";
const secondName = "Another archived record";
type Labels = typeof commonEn | typeof commonEs;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixedCalendarClock(page, new Date("2026-01-08T12:00:00.000Z"));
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
const confirmation = (page: Page) =>
  page.locator("ion-modal.history-delete-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const row = (page: Page, label = name) =>
  page
    .getByTestId("history-data-grid")
    .locator(".ag-row")
    .filter({ has: page.locator('[col-id="name"]', { hasText: label }) });
const commands = () =>
  state!.requests
    .filter((entry) => entry.name === "fn_history_delete")
    .map((entry) => historyDeletionCommandSchema.parse(entry.request));
const accountRows = () =>
  state!.query(
    "SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.accounts a;",
  );
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  status = "resolved",
  payments = true,
  second = false,
) {
  state = await createOnboardingFixture(language, true);
  let extra = "";
  if (second) {
    extra = seed();
    for (let offset = 0; offset < 6; offset++)
      extra = extra.replaceAll(id(7000 + offset), id(7200 + offset));
    extra = extra
      .replaceAll(name, secondName)
      .replaceAll("Synthetic checking", "Another checking")
      .replaceAll("Synthetic expense", "Another expense")
      .replaceAll("Synthetic flow", "Another flow");
  }
  await state.query(`BEGIN;
    UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    ${seed(status, payments)}${extra}COMMIT;SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/history`,
  );
  await expect(row(page)).toBeVisible();
  return realtime;
}
async function open(page: Page, labels: Labels = commonEn) {
  await row(page).locator('[col-id="name"]').click();
  await (
    await toolbarControl(page, labels.historyRemove, labels.moreOptions)
  ).click();
  await expect(confirmation(page)).toBeVisible();
}
async function remove(page: Page, labels: Labels = commonEn) {
  await confirmation(page)
    .getByRole("button", { name: labels.historyRemove, exact: true })
    .click();
}
async function verifyRemoved(
  before: unknown,
  status = "resolved",
  payments = true,
) {
  expect(await accountRows()).toEqual(before);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.history WHERE id='${history}';`,
    ),
  ).toBe(0);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('state',state,'historyId',history_id) FROM public.schedule_positions WHERE schedule_id='${schedule}' AND position=1;`,
    ),
  ).toEqual({ state: status, historyId: null });
  expect(
    await state!.query(
      `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'flowId',flow_id,'scheduleId',schedule_id,'liveScheduleId',live_schedule_id,'historyId',history_id,'position',position,'date',date,'amount',amount,'description',description,'source',source,'balanceState',balance_state)),'[]'::jsonb) FROM public.transactions WHERE id='${transaction}';`,
    ),
  ).toEqual(
    payments
      ? [
          {
            id: transaction,
            flowId: null,
            scheduleId: schedule,
            liveScheduleId: null,
            historyId: null,
            position: 1,
            date: "2026-01-01",
            amount: 123,
            description: "Synthetic preserved payment",
            source: "manual",
            balanceState: "applied",
          },
        ]
      : [],
  );
}
for (const language of ["en", "es"] as const) {
  for (const status of ["resolved", "deleted"] as const) {
    test(`${language} ${status} deletion explicitly preserves balances, payment identity and the closed occurrence`, async ({
      page,
      context,
    }, info) => {
      const labels = language === "en" ? commonEn : commonEs;
      await page.setViewportSize(
        language === "es"
          ? { width: 390, height: 844 }
          : { width: 1280, height: 900 },
      );
      await setup(page, origins.get(context)!, language, status);
      const before = await accountRows();
      await open(page, labels);
      for (const text of [
        name,
        labels.historyRemovePermanent,
        labels.historyRemoveClosed,
        labels.historyRemoveBalances,
      ])
        await expect(confirmation(page)).toContainText(text);
      await expect(confirmation(page).getByRole("switch")).toHaveCount(0);
      expect(commands()).toEqual([]);
      await page.screenshot({
        path: `.local/history-delete-ui/screenshots/${info.project.name}-${language}-${status}.png`,
      });
      await confirmation(page)
        .getByRole("button", { name: labels.cancel, exact: true })
        .click();
      await expect(confirmation(page)).toHaveCount(0);
      expect(commands()).toEqual([]);
      await detail(page)
        .getByRole("button", { name: labels.historyRemove, exact: true })
        .click();
      await remove(page, labels);
      await expect(detail(page)).toHaveCount(0);
      await expect(row(page)).toHaveCount(0);
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        command: "history.delete",
        budgetId: budget,
        historyId: history,
        expectedVersion: 1,
      });
      expect(Object.keys(commands()[0]!).sort()).toEqual([
        "budgetId",
        "command",
        "expectedScopeRevision",
        "expectedVersion",
        "historyId",
        "requestId",
      ]);
      await verifyRemoved(before, status);
      await page.goto(`${origins.get(context)!}/budgets/${budget}/planner`);
      await expect(page.getByTestId("planner-empty")).toContainText(
        labels.plannerNoEvents,
      );
      await expect(
        page
          .getByTestId("planner-data-grid")
          .locator(".ag-row")
          .filter({ hasText: "Synthetic flow" }),
      ).toHaveCount(0);
    });
  }
}
test("deleting a record without actual payments offers no reversal and preserves the account", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "en", "resolved", false);
  const before = await accountRows();
  await open(page);
  await expect(confirmation(page).getByRole("switch")).toHaveCount(0);
  await remove(page);
  await expect(detail(page)).toHaveCount(0);
  await verifyRemoved(before, "resolved", false);
});
test("deletion remains available after live parents are removed", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const impact = z
    .object({
      scopeRevision: z.number(),
      flow: z.object({ version: z.number() }),
    })
    .parse(
      await state!.query(
        `BEGIN;${claims()}SELECT public.fn_flow_deletion_read(${json({ budgetId: budget, flowId: flow })});COMMIT;`,
      ),
    );
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.delete", requestId: id(7300), budgetId: budget, flowId: flow, expectedVersion: impact.flow.version, expectedScopeRevision: impact.scopeRevision, replacement: null })});COMMIT;`,
  );
  await page.reload();
  const before = await accountRows();
  await open(page);
  await expect(
    confirmation(page).getByRole("button", {
      name: commonEn.historyRemove,
      exact: true,
    }),
  ).toBeEnabled();
  await remove(page);
  await expect(row(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(await accountRows()).toEqual(before);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('history', (SELECT count(*) FROM public.history WHERE id='${history}'), 'payment', (SELECT count(*) FROM public.transactions WHERE id='${transaction}' AND history_id IS NULL AND flow_id IS NULL AND amount=123 AND balance_state='applied'))`,
    ),
  ).toEqual({ history: 0, payment: 1 });
});
for (const recovery of [
  "dialog",
  "selection",
  "reload",
  "reconcile",
] as const) {
  test(`lost deletion reply retains the original command through ${recovery} recovery`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, "en", "resolved", true, true);
    const before = await accountRows();
    await open(page);
    // Keep the original owner alive for explicit dialog/selection recovery.
    // The separate reconciliation case verifies automatic scope replacement.
    if (recovery === "dialog" || recovery === "selection")
      state!.holdNext("fn_changes_read");
    state!.loseNext("fn_history_delete");
    await remove(page);
    const message = commonEn.historyRemoveUnconfirmed.replace("{{name}}", name);
    await expect(confirmation(page).getByRole("status")).toHaveText(message);
    const original = commands()[0];
    expect(commands()).toHaveLength(1);
    if (recovery === "dialog" || recovery === "selection")
      await expect.poll(() => state!.waiting()).toBe(true);
    if (recovery === "dialog") {
      await confirmation(page)
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
    } else {
      if (recovery === "reload") await page.reload();
      else if (recovery === "selection") {
        await confirmation(page)
          .getByRole("button", { name: commonEn.cancel, exact: true })
          .click();
        await detail(page)
          .getByRole("button", { name: commonEn.close, exact: true })
          .click();
        await row(page, secondName).locator('[col-id="name"]').click();
      } else {
        await expect(confirmation(page)).toHaveCount(0);
        await expect(detail(page)).toHaveCount(0);
        await expect
          .poll(() =>
            state!.requests.some(
              (entry) =>
                entry.name === "fn_history_search_read" &&
                z
                  .object({ expectedScopeRevision: z.number().nullable() })
                  .parse(entry.request).expectedScopeRevision ===
                  original!.expectedScopeRevision + 1,
            ),
          )
          .toBe(true);
        await row(page, secondName).locator('[col-id="name"]').click();
      }
      const notice = page.getByRole("status").filter({ hasText: message });
      await expect(notice).toBeVisible();
      await notice
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
      await expect(notice).toHaveCount(0);
    }
    await expect(confirmation(page)).toHaveCount(0);
    state!.release();
    await expect(row(page)).toHaveCount(0);
    await expect(row(page, secondName)).toBeVisible();
    await expect.poll(commands).toEqual([original, original]);
    await verifyRemoved(before);
    expect(
      await state!.query(
        `SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE request_id='${original!.requestId}';`,
      ),
    ).toBe(1);
  });
}
test("each changed budget requires another explicit deletion review with a new request", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const before = await accountRows();
  await open(page);
  const version = z
    .number()
    .parse(
      await state!.query(
        `SELECT to_jsonb(version) FROM public.flows WHERE id='${flow}';`,
      ),
    );
  const update = (offset: number) =>
    state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(7400 + offset), budgetId: budget, flowId: flow, expectedVersion: version + offset, patch: { name: `Current flow ${offset}` } })});COMMIT;`,
    );
  await update(0);
  await remove(page);
  await expect(conflict(page)).toContainText(commonEn.historyRemoveChanged);
  await expect(conflict(page)).toContainText(name);
  await expect(conflict(page)).toContainText(commonEn.historyRemoveBalances);
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeEnabled();
  expect(commands()).toHaveLength(1);
  await update(1);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect.poll(() => commands().length).toBe(2);
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeEnabled();
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(detail(page)).toHaveCount(0);
  expect(commands().map((value) => value.expectedScopeRevision)).toEqual([
    0, 1, 2,
  ]);
  expect(new Set(commands().map((value) => value.requestId)).size).toBe(3);
  await verifyRemoved(before);
});
test("protected payments explain why deletion cannot dispatch", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await state!.query(
    `INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position,paid_from_account_id) VALUES ('${id(7500)}','${budget}','USD','${schedule}','${schedule}',1,'${account}');UPDATE public.transactions SET source='receipt',receipt_id='${id(7500)}' WHERE id='${transaction}';SELECT to_jsonb(true);`,
  );
  const before = await accountRows();
  await open(page);
  await expect(confirmation(page).getByRole("alert")).toHaveText(
    commonEn.historyRemoveProtected,
  );
  await expect(
    confirmation(page).getByRole("button", {
      name: commonEn.historyRemove,
      exact: true,
    }),
  ).toBeDisabled();
  expect(commands()).toEqual([]);
  expect(await accountRows()).toEqual(before);
});
test("revoked editing retires confirmation and leaves readable History", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(confirmation(page)).toHaveCount(0);
  await expect(detail(page)).toBeVisible();
  await expect(
    detail(page).getByRole("button", {
      name: commonEn.historyRemove,
      exact: true,
    }),
  ).toBeDisabled();
  expect(commands()).toEqual([]);
});

test("sign-out retires a dispatched deletion before its late response can republish History", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  const before = await accountRows();
  await open(page);
  state!.holdNext("fn_history_delete");
  await remove(page);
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
    await expect(confirmation(page)).toHaveCount(0);
    await expect(detail(page)).toHaveCount(0);
    state!.release();
    await expect.poll(() => state!.waiting()).toBe(false);
    await expect(page.getByTestId("history-data-grid")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(1);
    await verifyRemoved(before);
  } finally {
    await second.close();
  }
});

test("a failed read after confirmed deletion has a bounded read retry and no second write", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const before = await accountRows();
  await open(page);
  state!.withholdChanges();
  state!.loseNext("fn_budget_occurrences_read");
  await remove(page);
  await expect(detail(page)).toHaveCount(0);
  const failure = page.locator(".history-view").getByRole("alert");
  await expect(failure).toBeVisible();
  expect(commands()).toHaveLength(1);
  await failure
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(failure).toHaveCount(0);
  await expect(page.getByTestId("history-empty")).toBeVisible();
  expect(commands()).toHaveLength(1);
  await verifyRemoved(before);
});

test("report History inspection offers the same explicit deletion and removes the recorded chart event", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page, origins.get(context)!);
  const before = await accountRows();
  await page.goto(
    `${origins.get(context)!}/budgets/${budget}/reports/category`,
  );
  await page
    .getByRole("button", { name: commonEn.reportChangePeriod, exact: true })
    .click();
  await page
    .locator("ion-modal.show-modal")
    .getByText(commonEn.reportPeriod_monthly, { exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  const archived = page
    .locator('.report-category-chart g[data-node-kind="event"]')
    .getByRole("button", { name: new RegExp(name) });
  await expect(archived).toBeVisible();
  await archived.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: commonEn.reportOpenSelection, exact: true })
    .click();
  await expect(detail(page)).toContainText("Synthetic preserved payment");
  await detail(page)
    .getByRole("button", { name: commonEn.historyRemove, exact: true })
    .click();
  await expect(confirmation(page)).toContainText(
    commonEn.historyRemovePermanent,
  );
  await remove(page);
  await expect(detail(page)).toHaveCount(0);
  await expect(archived).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  await verifyRemoved(before);
});
