import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "../tests/account-deletion-fixture.js";
import { references } from "../tests/flow-deletion-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
});
test.afterEach(async ({ context }) => {
  try {
    expect(pageErrors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const form = (page: Page) =>
  page.locator("ion-modal.flow-form-dialog.show-modal");
const child = (page: Page, number: number) =>
  form(page).locator(`ion-accordion[data-schedule-key="${id(number)}"]`);
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_flow_mutate")
    .map((value) => flowCommandSchema.parse(value.request));
const financial = `SELECT jsonb_build_object(${["accounts", "categories", "schedule_positions", "occurrence_changes", "history", "transactions", "receipts", "receipt_postings", "product_mappings", "receipt_sync_rules", "source_identities", "bank_transactions", "import_batches"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")});`;
async function setup(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${seed}${schedules}${dependencies}${relations}${references}SELECT to_jsonb(true);COMMIT;`,
  );
}
async function open(page: Page, origin: string) {
  const realtime = await state!.connect(
    page,
    origin,
    `/budgets/${budget}/flows`,
  );
  await page
    .getByTestId("flows-data-grid")
    .getByText("Synthetic source", { exact: true })
    .dblclick();
  await expect(form(page)).toBeVisible();
  return realtime;
}
async function changeAmount(
  page: Page,
  number: number,
  amount: number,
  language: "en" | "es" = "en",
) {
  const schedule = child(page, number);
  if (!(await schedule.getAttribute("class"))?.includes("accordion-expanded"))
    await schedule.locator('[slot="header"]').click();
  const field = schedule.getByRole("textbox", {
    name: (language === "en" ? commonEn : commonEs).scheduleAmount,
    exact: true,
  });
  await field.fill(String(amount));
  await field.press("Tab");
}
const save = (page: Page, language: "en" | "es" = "en") =>
  form(page)
    .getByRole("button", {
      name: (language === "en" ? commonEn : commonEs).save,
      exact: true,
    })
    .click();
async function stageRemoval(page: Page, number: number) {
  await child(page, number)
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  const modal = page.locator("ion-modal.schedule-delete-dialog.show-modal");
  await modal
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
}

const calendar = (page: Page) =>
  page.locator("ion-modal.date-picker-calendar.show-modal");
async function presentCalendar(
  page: Page,
  number: number,
  language: "en" | "es" = "en",
  fieldLabel?: string,
  interaction: "pointer" | "touch" | "keyboard" = "pointer",
) {
  const label =
    fieldLabel ?? (language === "en" ? commonEn : commonEs).scheduleOnDate;
  const schedule = child(page, number);
  if (!(await schedule.getAttribute("class"))?.includes("accordion-expanded")) {
    const header = schedule.locator('[slot="header"]');
    if (interaction === "touch") await header.tap();
    else await header.click();
  }
  await expect(schedule).toHaveClass(/accordion-expanded/);
  const dateControl = schedule.getByRole("button", {
    name: label,
    exact: true,
  });
  const overlay = schedule
    .locator(".date-picker-container")
    .filter({ has: page.getByRole("button", { name: label, exact: true }) })
    .locator("ion-modal");
  await overlay.evaluate((element) => {
    element.addEventListener(
      "ionModalDidPresent",
      () => element.setAttribute("data-test-presented", "true"),
      { once: true },
    );
  });
  if (interaction === "touch") await dateControl.tap();
  else if (interaction === "keyboard") {
    await dateControl.focus();
    await dateControl.press("Enter");
  } else await dateControl.click();
  await expect(calendar(page)).toHaveAttribute("data-test-presented", "true");
  await expect(calendar(page).locator("ion-datetime")).toHaveClass(
    /datetime-ready/,
  );
}
async function changeDate(
  page: Page,
  number: number,
  day: number,
  language: "en" | "es" = "en",
  fieldLabel?: string,
) {
  await presentCalendar(page, number, language, fieldLabel);
  await calendar(page)
    .locator(
      `.calendar-month:not([aria-hidden="true"]) .calendar-day[data-year="2026"][data-month="10"][data-day="${day}"]:not([disabled])`,
    )
    .click();
  await expect(calendar(page)).toHaveCount(0);
}
const frozen = `SELECT jsonb_build_object(${["accounts", "categories", "source_identities", "bank_transactions", "import_batches", "product_mappings", "receipt_sync_rules"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.${table} r)`).join(",")},'history',(SELECT jsonb_agg(to_jsonb(h)-ARRAY['live_schedule_id','change_id','version','updated_at'] ORDER BY id) FROM public.history h WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')));`;
const timingReads = () =>
  state!.requests.filter((entry) => entry.name === "fn_schedule_timing_read");
for (const language of ["en", "es"] as const) {
  test(`${language} inline timing reset preserves financial values, frozen history, closed guards and receipt associations`, async ({
    page,
    context,
  }) => {
    await setup(language);
    const before = await state!.query(frozen);
    await page.setViewportSize({
      width: language === "es" ? 393 : 1024,
      height: 852,
    });
    await open(page, origins.get(context)!);
    for (const number of [60, 66, 67, 68]) {
      await changeDate(page, number, 10, language);
      await expect(
        child(page, number).locator(".schedule-timing-warning"),
      ).toContainText(
        (language === "en" ? commonEn : commonEs).scheduleTimingPreserved,
      );
    }
    expect(commands()).toHaveLength(0);
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "flow.update",
      expectedVersion: 1,
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [60, 66, 67, 68].map((number) => ({
          scheduleId: id(number),
          expectedVersion: 1,
          timing: {
            kind: "one-time",
            oneTimeDate: "2026-10-10",
            endDate: null,
            startingPosition: 1,
          },
        })),
      },
    });
    expect(await state!.query(frozen)).toEqual(before);
    expect(
      await state!.query(`SELECT jsonb_build_object(
      'archive',(SELECT jsonb_build_array(h.name,h.amount,h.budgeted_amount,h.status,h.due_date,h.live_schedule_id,h.version) FROM public.history h WHERE h.schedule_id='${id(60)}'),
      'payment',(SELECT jsonb_build_array(amount,balance_state,source,source_identity,receipt_id,live_schedule_id,version,history_id IS NOT NULL) FROM public.transactions WHERE id='${id(80)}'),
      'receipt',(SELECT jsonb_build_array(schedule_id,position,live_schedule_id,matched_bank_transaction_id,version) FROM public.receipts WHERE id='${id(230)}'),
      'post',(SELECT jsonb_build_array(schedule_id,position,transaction_id,amount,state,live_schedule_id,version) FROM public.receipt_postings WHERE id='${id(231)}'),
      'changes',(SELECT count(*) FROM public.occurrence_changes WHERE flow_id='${id(50)}'),
      'guards',(SELECT jsonb_agg(jsonb_build_array(schedule_id,position,state) ORDER BY schedule_id) FROM public.schedule_positions WHERE schedule_id IN ('${id(60)}','${id(66)}','${id(67)}')),
      'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.schedules WHERE flow_id='${id(50)}'),
      'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.update' AND scope_id='${budget}'));`),
    ).toEqual({
      archive: [
        "Synthetic override",
        -10,
        10,
        "deleted",
        "2026-10-01",
        null,
        1,
      ],
      payment: [
        10,
        "applied",
        "bank-reconciled",
        id(220),
        id(230),
        null,
        2,
        true,
      ],
      receipt: [id(60), 1, null, id(221), 2],
      post: [id(60), 1, id(80), 10, "applied", null, 2],
      changes: 0,
      guards: [
        [id(60), 1, "deleted"],
        [id(66), 1, "resolved"],
        [id(67), 1, "deleted"],
      ],
      versions: [2, 2, 2, 2],
      revision: 1,
      receipts: 1,
    });
  });
}
test("viewers see current recurring customization counts without writer review requests", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,month_days='{1}' WHERE id='${id(60)}';UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await child(page, 60).locator('[slot="header"]').click();
  await expect(child(page, 60).locator(".schedule-review-note")).toHaveText(
    "1 customization.",
  );
  expect(timingReads()).toHaveLength(0);
  expect(
    state!.requests.filter(
      (entry) => entry.name === "fn_schedule_deletion_read",
    ),
  ).toHaveLength(0);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("pending review blocks Save and a late obsolete proposal cannot replace the latest review", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_timing_read");
  await changeDate(page, 60, 10);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await changeDate(page, 60, 11);
  await expect(
    child(page, 60).locator(".schedule-timing-warning"),
  ).toContainText(commonEn.scheduleTimingPreserved);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeEnabled();
  state!.release();
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleTimings: {
      schedules: [
        { scheduleId: id(60), timing: { oneTimeDate: "2026-10-11" } },
      ],
    },
  });
  expect(timingReads()).toHaveLength(2);
});
test("canceling a pending timing review leaves every financial row unchanged", async ({
  page,
  context,
}) => {
  await setup();
  const before = await state!.query(financial);
  await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_timing_read");
  await changeDate(page, 60, 10);
  await expect.poll(() => state!.waiting()).toBe(true);
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  state!.release();
  expect(commands()).toHaveLength(0);
  expect(await state!.query(financial)).toEqual(before);
});
test("mixed timing amount and removal preserve one accepted scope and original history", async ({
  page,
  context,
}) => {
  await setup();
  const before = await state!.query(
    `SELECT to_jsonb(h) FROM public.history h WHERE id='${id(280)}';`,
  );
  await open(page, origins.get(context)!);
  await changeDate(page, 60, 10);
  await changeAmount(page, 66, 99);
  await stageRemoval(page, 68);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleTimings: {
      expectedScopeRevision: 0,
      schedules: [
        {
          scheduleId: id(60),
          expectedVersion: 1,
          timing: { oneTimeDate: "2026-10-10" },
        },
      ],
    },
    scheduleAmounts: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(66), expectedVersion: 1, amount: 99 }],
    },
    scheduleRemovals: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(68), expectedVersion: 1 }],
    },
  });
  expect(
    await state!.query(
      `SELECT to_jsonb(h) FROM public.history h WHERE id='${id(280)}';`,
    ),
  ).toEqual(before);
});

const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const definitions = [60, 66, 67, 68].map((number) => ({
  id: id(number),
  amount: number === 60 ? 10 : number - 54,
  timing: {
    kind: "one-time",
    oneTimeDate: `2026-10-0${number === 60 ? 1 : number - 64}`,
    startingPosition: 1,
    endDate: null,
  },
}));
async function remote(value: unknown) {
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json(value)});COMMIT;`,
  );
}
const saveButton = (page: Page) =>
  form(page).getByRole("button", { name: commonEn.save, exact: true });
async function reviewed(page: Page, number = 60) {
  await expect(
    child(page, number).locator(".schedule-timing-warning"),
  ).toContainText(commonEn.scheduleTimingPreserved);
  await expect(saveButton(page)).toBeEnabled();
}
for (const change of ["truncate", "extend", "clear"] as const) {
  test(`recurring end ${change} reviews the exact proposal and preserves unaffected records`, async ({
    page,
    context,
  }) => {
    await setup();
    await state!.query(
      `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,month_days='{1,15}',end_date='${change === "truncate" ? "2026-10-31" : "2026-10-10"}' WHERE id='${id(60)}';INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(350)}','${budget}','${id(50)}','${id(60)}',2,'{"amount":8}');SELECT to_jsonb(true);`,
    );
    const unchanged =
      change === "truncate"
        ? financial.slice(0, -1) + " - 'occurrence_changes';"
        : financial;
    const before = await state!.query(unchanged);
    await open(page, origins.get(context)!);
    if (change === "clear") {
      await child(page, 60).locator('[slot="header"]').click();
      await expect(child(page, 60)).toHaveClass(/accordion-expanded/);
      await child(page, 60)
        .getByRole("button", {
          name: commonEn.clearDate.replace(
            "{{field}}",
            commonEn.scheduleEndDate,
          ),
          exact: true,
        })
        .click();
    } else
      await changeDate(
        page,
        60,
        change === "truncate" ? 10 : 20,
        "en",
        commonEn.scheduleEndDate,
      );
    await expect(
      child(page, 60).locator(".schedule-review-note"),
    ).toContainText(
      change === "truncate"
        ? commonEn.scheduleTimingPreserved
        : commonEn.scheduleTimingUnchanged,
    );
    await expect(saveButton(page)).toBeEnabled();
    await save(page);
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [
          {
            scheduleId: id(60),
            expectedVersion: 1,
            timing: {
              kind: "monthly",
              startDate: "2026-10-01",
              monthDays: [1, 15],
              endDate:
                change === "clear"
                  ? null
                  : `2026-10-${change === "truncate" ? "10" : "20"}`,
            },
          },
        ],
      },
    });
    expect(
      await state!.query(
        `SELECT jsonb_build_object('remaining',(SELECT jsonb_agg(position ORDER BY position) FROM public.occurrence_changes WHERE schedule_id='${id(60)}'),'version',(SELECT version FROM public.schedules WHERE id='${id(60)}'));`,
      ),
    ).toEqual({ remaining: change === "truncate" ? [1] : [1, 2], version: 2 });
    expect(await state!.query(unchanged)).toEqual(before);
  });
}
for (const changed of ["root", "child", "scope"] as const) {
  test(`stale ${changed} timing review requires explicit fresh consequences before retry`, async ({
    page,
    context,
  }) => {
    await setup();
    const before = await state!.query(frozen);
    await open(page, origins.get(context)!);
    await changeDate(page, 60, 10);
    await reviewed(page);
    await remote({
      command: "flow.update",
      requestId: id(9950),
      budgetId: budget,
      flowId: id(changed === "scope" ? 51 : 50),
      expectedVersion: 1,
      patch:
        changed === "child"
          ? {
              schedules: definitions.map((entry) =>
                entry.id === id(60) ? { ...entry, amount: 88 } : entry,
              ),
            }
          : { description: "Synthetic concurrent metadata" },
      ...(changed === "child"
        ? {
            scheduleAmounts: {
              expectedScopeRevision: 0,
              schedules: [
                { scheduleId: id(60), expectedVersion: 1, amount: 88 },
              ],
            },
          }
        : {}),
    });
    await save(page);
    await expect(conflict(page)).toContainText(commonEn.scheduleTimingReview);
    const retry = conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    });
    await expect(retry).toBeEnabled();
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      expectedVersion: 1,
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [
          {
            scheduleId: id(60),
            expectedVersion: 1,
            timing: { oneTimeDate: "2026-10-10" },
          },
        ],
      },
    });
    await retry.click();
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(2);
    expect(commands()[1]).toMatchObject({
      expectedVersion: changed === "scope" ? 1 : 2,
      scheduleTimings: {
        expectedScopeRevision: 1,
        schedules: [
          {
            scheduleId: id(60),
            expectedVersion: changed === "child" ? 2 : 1,
            timing: { oneTimeDate: "2026-10-10" },
          },
        ],
      },
    });
    expect(commands()[1]!.requestId).not.toBe(commands()[0]!.requestId);
    expect(await state!.query(frozen)).toEqual(before);
  });
}
test("a timing read discovering a new root opens explicit current review without a stale write", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await remote({
    command: "flow.update",
    requestId: id(9950),
    budgetId: budget,
    flowId: id(50),
    expectedVersion: 1,
    patch: { description: "Synthetic changed root" },
  });
  await changeDate(page, 60, 10);
  await expect(saveButton(page)).toBeDisabled();
  await child(page, 60)
    .getByRole("button", { name: commonEn.conflictReview, exact: true })
    .click();
  await expect(conflict(page)).toContainText(commonEn.scheduleTimingReview);
  expect(commands()).toHaveLength(0);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    expectedVersion: 2,
    scheduleTimings: { expectedScopeRevision: 1 },
  });
});
test("a failed timing read requires retry while name and incomplete amount edits do not refetch the proposal", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.loseNext("fn_schedule_timing_read", 2);
  await changeDate(page, 60, 10);
  await expect(child(page, 60).getByRole("alert")).toBeVisible();
  await expect(saveButton(page)).toBeDisabled();
  expect(timingReads()).toHaveLength(2);
  await child(page, 60)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await reviewed(page);
  expect(timingReads()).toHaveLength(3);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Synthetic edited label");
  const amount = child(page, 60).getByRole("textbox", {
    name: commonEn.scheduleAmount,
    exact: true,
  });
  await amount.fill("-");
  await amount.press("Tab");
  await expect(saveButton(page)).toBeDisabled();
  await amount.fill("99");
  await amount.press("Tab");
  await expect(saveButton(page)).toBeEnabled();
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(timingReads()).toHaveLength(3);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleTimings: { expectedScopeRevision: 0 },
    scheduleAmounts: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(60), amount: 99 }],
    },
  });
});
test("a newer observed timing review cannot silently upgrade an accepted removal", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await changeDate(page, 60, 10);
  await reviewed(page);
  await stageRemoval(page, 68);
  await remote({
    command: "flow.update",
    requestId: id(9951),
    budgetId: budget,
    flowId: id(51),
    expectedVersion: 1,
    patch: { name: "Synthetic observed timing revision" },
  });
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(page.getByTestId("flows-data-grid")).toContainText(
    "Synthetic observed timing revision",
  );
  await reviewed(page);
  await expect.poll(() => timingReads().length).toBeGreaterThan(1);
  await save(page);
  await expect(conflict(page)).toContainText(commonEn.scheduleTimingReview);
  await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
  expect(commands()).toHaveLength(0);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleTimings: { expectedScopeRevision: 1 },
    scheduleRemovals: { expectedScopeRevision: 1 },
  });
});
for (const reload of [false, true]) {
  test(`uncertain timing retries its exact proposal ${reload ? "after reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    await setup();
    await open(page, origins.get(context)!);
    await changeDate(page, 60, 10);
    await reviewed(page);
    state!.loseNext("fn_flow_mutate");
    await save(page);
    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: commonEn.flowUnconfirmed }),
    ).toBeVisible();
    const original = commands()[0];
    const committed = await state!.query(financial);
    if (reload) {
      await page.reload();
      const notice = page
        .getByRole("status")
        .filter({ hasText: commonEn.flowUnconfirmed });
      await expect(notice).toBeVisible();
      await notice
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
      await expect(notice).toHaveCount(0);
    } else await save(page);
    await expect(form(page)).toHaveCount(0);
    await expect.poll(commands).toEqual([original, original]);
    expect(await state!.query(financial)).toEqual(committed);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('date',(SELECT one_time_date FROM public.schedules WHERE id='${id(60)}'),'version',(SELECT version FROM public.schedules WHERE id='${id(60)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id='${budget}' AND command='flow.update'));`,
      ),
    ).toEqual({ date: "2026-10-10", version: 2, revision: 1, receipts: 1 });
  });
}
test("the calendar appears when a slow opening misses both of its readiness checks", async ({
  page,
  context,
}) => {
  // The date control is blank until it sees itself: once from the browser's visibility
  // report, which WebKit can drop, and once 100 ms after it is attached.
  await page.addInitScript(() => {
    type Box = { width: number; height: number };
    type Node = { localName?: string; closest(selector: string): unknown };
    const scope = globalThis as unknown as {
      IntersectionObserver: new (...input: unknown[]) => {
        root: Node | null;
        observe(target: unknown): void;
      };
      Element: { prototype: { getBoundingClientRect(this: Node): Box } };
      DOMRect: new () => Box;
    };
    scope.IntersectionObserver = class extends scope.IntersectionObserver {
      override observe(target: unknown) {
        if (this.root?.localName !== "ion-datetime") super.observe(target);
      }
    };
    const measure = scope.Element.prototype.getBoundingClientRect;
    scope.Element.prototype.getBoundingClientRect = function () {
      return this.localName === "ion-datetime" &&
        !this.closest("[data-test-presented]")
        ? new scope.DOMRect()
        : measure.call(this);
    };
  });
  await setup();
  await open(page, origins.get(context)!);
  await changeDate(page, 60, 10);
  await expect(
    child(page, 60).locator(".schedule-timing-warning"),
  ).toContainText(commonEn.scheduleTimingPreserved);
});

test("writer revocation retires a pending timing read without a mutation", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_timing_read");
  await changeDate(page, 60, 10);
  await expect.poll(() => state!.waiting()).toBe(true);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(form(page)).toHaveCount(0);
  state!.release();
  expect(commands()).toHaveLength(0);
});
test("a removed retained child permits use of the current server version without recreating it", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await changeDate(page, 60, 10);
  await reviewed(page);
  await remote({
    command: "flow.update",
    requestId: id(9950),
    budgetId: budget,
    flowId: id(50),
    expectedVersion: 1,
    patch: { schedules: definitions.filter((entry) => entry.id !== id(68)) },
    scheduleRemovals: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(68), expectedVersion: 1 }],
    },
  });
  const before = await state!.query(financial);
  await save(page);
  await expect(conflict(page)).toBeVisible();
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeDisabled();
  const useServer = conflict(page).getByRole("button", {
    name: commonEn.conflictUseServer,
    exact: true,
  });
  await expect(useServer).toBeEnabled();
  await useServer.click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(await state!.query(financial)).toEqual(before);
});

test("sign-out retires a held timing review and ignores its late response", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_timing_read");
  await changeDate(page, 60, 10);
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
    await expect(form(page)).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(0);
  } finally {
    await second.close();
  }
});
test("a late informational overview leaves the visible calendar month and selected day intact", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,month_days='{1,15}' WHERE id='${id(60)}';SELECT to_jsonb(true);`,
  );
  state!.holdNext("fn_flow_schedule_overview_read");
  await open(page, origins.get(context)!);
  await expect.poll(() => state!.waiting()).toBe(true);
  await presentCalendar(page, 60, "en", commonEn.scheduleStartDate);
  const month = calendar(page).locator(".calendar-month-year-toggle");
  await expect(month).toHaveText("October 2026");
  state!.release();
  await expect(child(page, 60).locator(".schedule-review-note")).toHaveText(
    "1 customization.",
  );
  await expect(month).toHaveText("October 2026");
  await calendar(page)
    .locator(
      '.calendar-month:not([aria-hidden="true"]) .calendar-day[data-year="2026"][data-month="10"][data-day="15"]:not([disabled])',
    )
    .click();
  await expect(calendar(page)).toHaveCount(0);
  await reviewed(page);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    scheduleTimings: {
      schedules: [{ scheduleId: id(60), timing: { startDate: "2026-10-15" } }],
    },
  });
});
test.describe("touch and keyboard timing review", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  for (const interaction of ["touch", "keyboard"] as const) {
    test(`an editor member reviews and saves a date using ${interaction}`, async ({
      page,
      context,
    }) => {
      await setup();
      await state!.query(
        `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
      );
      await open(page, origins.get(context)!);
      await presentCalendar(
        page,
        60,
        "en",
        commonEn.scheduleOnDate,
        interaction,
      );
      const day = calendar(page).locator(
        '.calendar-month:not([aria-hidden="true"]) .calendar-day[data-year="2026"][data-month="10"][data-day="10"]:not([disabled])',
      );
      if (interaction === "touch") await day.tap();
      else {
        await day.focus();
        await day.press("Enter");
      }
      await expect(calendar(page)).toHaveCount(0);
      await reviewed(page);
      if (interaction === "touch") await saveButton(page).tap();
      else {
        await saveButton(page).focus();
        await saveButton(page).press("Enter");
      }
      await expect(form(page)).toHaveCount(0);
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        scheduleTimings: {
          expectedScopeRevision: 0,
          schedules: [
            {
              scheduleId: id(60),
              expectedVersion: 1,
              timing: { oneTimeDate: "2026-10-10" },
            },
          ],
        },
      });
    });
  }
});

test("a viewer retries an unknown informational count without requesting writer review", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,month_days='{1}' WHERE id='${id(60)}';UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  state!.loseNext("fn_flow_schedule_overview_read", 2);
  await open(page, origins.get(context)!);
  await child(page, 60).locator('[slot="header"]').click();
  await expect(child(page, 60).getByRole("alert")).toBeVisible();
  await expect(
    child(page, 60).locator(".schedule-review-note"),
  ).not.toContainText("customization");
  expect(
    state!.requests.filter(
      (entry) => entry.name === "fn_flow_schedule_overview_read",
    ),
  ).toHaveLength(2);
  await child(page, 60)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(child(page, 60).locator(".schedule-review-note")).toHaveText(
    "1 customization.",
  );
  expect(
    state!.requests.filter(
      (entry) => entry.name === "fn_flow_schedule_overview_read",
    ),
  ).toHaveLength(3);
  expect(timingReads()).toHaveLength(0);
  expect(commands()).toHaveLength(0);
});
test("failed current timing consequences withhold retry while preserving server-version recovery", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await changeDate(page, 60, 10);
  await reviewed(page);
  await remote({
    command: "flow.update",
    requestId: id(9950),
    budgetId: budget,
    flowId: id(51),
    expectedVersion: 1,
    patch: { description: "Synthetic concurrent timing review" },
  });
  state!.loseNext("fn_schedule_timing_read", 2);
  await save(page);
  await expect(conflict(page).getByRole("alert")).toBeVisible();
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictUseServer,
      exact: true,
    }),
  ).toBeEnabled();
  expect(timingReads()).toHaveLength(3);
  expect(commands()).toHaveLength(1);
  await conflict(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(conflict(page)).toContainText(commonEn.scheduleTimingReview);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toMatchObject({
    scheduleTimings: {
      expectedScopeRevision: 1,
      schedules: [
        {
          scheduleId: id(60),
          expectedVersion: 1,
          timing: { oneTimeDate: "2026-10-10" },
        },
      ],
    },
  });
});
