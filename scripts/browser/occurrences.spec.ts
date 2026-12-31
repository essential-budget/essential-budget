import { z } from "zod";
import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import {
  bootstrapSchema,
  hostedPreferenceScope,
  preferenceKey,
} from "../../packages/core/src/index.js";
import { occurrenceCommandSchema } from "../../packages/core/src/occurrence-changes.js";
import { occurrenceSaveCommandSchema } from "../../packages/core/src/occurrence-save.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

test.use({
  syntheticGateway: true,
  timezoneId: "America/New_York",
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-11-07T12:00:00.000Z"));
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
  page.locator("ion-modal.occurrence-form-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const calendar = (page: Page) =>
  page.locator("ion-modal.date-picker-calendar.show-modal");
const row = (page: Page, schedule = 61) =>
  page.locator(`.planner-grid [row-id="${id(schedule)}:1"]`);
const commands = () =>
  state!.requests
    .filter((request) => request.name === "fn_occurrence_mutate")
    .map((request) => occurrenceCommandSchema.parse(request.request));
const saves = () =>
  state!.requests
    .filter((request) => request.name === "fn_occurrence_save")
    .map((request) => occurrenceSaveCommandSchema.parse(request.request));
const transactionRow = (page: Page, number = 300) =>
  form(page).locator(`[data-transaction-id="${id(number)}"]`);
async function transactionDate(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await form(page)
    .getByRole("button", { name: labels.transactionDate, exact: true })
    .click();
  await calendar(page)
    .locator(
      '.calendar-month:not([aria-hidden="true"]) .calendar-day:not(.calendar-day-padding)',
    )
    .filter({ hasText: /^9$/ })
    .click();
  await expect(calendar(page)).toHaveCount(0);
}
async function newTransaction(
  page: Page,
  amount = "2.50",
  language: "en" | "es" = "en",
) {
  const labels = language === "en" ? commonEn : commonEs;
  await form(page)
    .getByRole("button", { name: labels.addTransaction, exact: true })
    .click();
  await form(page)
    .getByRole("textbox", { name: labels.transactionAmount, exact: true })
    .fill(amount);
  await form(page)
    .getByRole("textbox", { name: labels.transactionDescription, exact: true })
    .fill("Synthetic purchase");
  await transactionDate(page, language);
}
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  currency: "USD" | "JPY" | "BHD" = "USD",
) {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='${currency}' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
    ('${id(30)}','${budget}','Checking','checking',10000,1),('${id(31)}','${budget}','Savings','savings',5000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES
    ('${id(40)}','${budget}','Food','expense',1),('${id(41)}','${budget}','Salary','income',2),('${id(42)}','${budget}','Move money','transfer',3);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(41)}',NULL,'Payday',1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}',NULL,'Groceries',2),
    ('${id(52)}','${budget}','${id(30)}','${id(42)}','${id(31)}','Savings transfer',3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',3000,'one-time','2026-11-08'),
    ('${id(61)}','${budget}','${id(51)}',1250,'one-time','2026-11-09'),
    ('${id(62)}','${budget}','${id(52)}',500,'one-time','2026-11-10');
    INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
    ('${id(300)}','${budget}','${id(51)}','${id(61)}','${id(61)}',1,'2026-11-09',500,'manual','applied');
    SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/planner`,
  );
  await expect(row(page)).toContainText("Groceries");
  return realtime;
}
async function open(page: Page, language: "en" | "es" = "en", schedule = 61) {
  const labels = language === "en" ? commonEn : commonEs;
  await row(page, schedule).locator('[col-id="name"]').dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: labels.occurrenceName,
      exact: true,
    }),
  ).toBeFocused();
}
async function save(page: Page, language: "en" | "es" = "en") {
  await form(page)
    .getByRole("button", {
      name: language === "en" ? commonEn.save : commonEs.save,
      exact: true,
    })
    .click();
}
async function choose(page: Page, field: string, value: string) {
  await form(page).getByRole("button", { name: field, exact: true }).click();
  const picker = page.locator("ion-modal.selection-modal.show-modal");
  await picker.getByRole("button", { name: value, exact: true }).click();
  await expect(picker).toHaveCount(0);
}
async function balanceAndPayments() {
  const value = await state!.query(
    `SELECT jsonb_build_object('balances',(SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts),'payments',(SELECT jsonb_agg(jsonb_build_object('id',id,'amount',amount,'schedule',schedule_id,'position',position)) FROM public.transactions));`,
  );
  return z
    .strictObject({
      balances: z.array(z.number().safe()),
      payments: z.array(
        z.strictObject({
          id: z.string().uuid(),
          amount: z.number().safe(),
          schedule: z.string().uuid(),
          position: z.number().int().positive(),
        }),
      ),
    })
    .parse(value);
}
async function otherWrite(version: number, name: string) {
  return state!.query(
    `BEGIN;${claims()}SELECT public.fn_occurrence_mutate(${json({ command: "occurrence.update", requestId: id(500 + version), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: version, expectedVersion: version === 1 ? null : version - 1, patch: { name: { operation: "set", value: name }, amount: { operation: "set", value: 2300 }, description: { operation: "set", value: "Current event notes" } } })});COMMIT;`,
  );
}

test("long account names retain narrow enlarged selector bounds and complete options", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 393, height: 900 });
  await setup(page, origins.get(context)!, "es");
  await state!.query(
    `UPDATE public.accounts SET name=repeat('L',200),version=version+1 WHERE id='${id(30)}'; SELECT to_jsonb(true);`,
  );
  const bootstrap = bootstrapSchema.parse(
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_session_bootstrap();COMMIT;`,
    ),
  );
  if (bootstrap.state !== "ready") throw new Error("Expected ready fixture");
  const key = preferenceKey(
    hostedPreferenceScope(browserConnection.projectReference, {
      connectionId: browserConnection.id,
      generation: 1,
      mode: "hosted",
      instanceId: bootstrap.instanceId,
      userId: bootstrap.user.id,
    }),
  );
  await page.addInitScript(
    ({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    {
      key,
      value: {
        language: "es",
        formatLocale: "es-ES",
        theme: "light",
        fontScale: 1.5,
      },
    },
  );
  await page.reload();
  await expect(row(page)).toContainText("Groceries");
  await open(page, "es");
  const control = form(page).getByRole("button", {
    name: commonEs.gridAccount,
    exact: true,
  });
  await expect(control).toHaveText("L".repeat(200));
  const bounds = await control.evaluate((element) => {
    const view = element.ownerDocument.defaultView!;
    const rect = element.getBoundingClientRect();
    const icon = element.querySelector(".eb-icon")!.getBoundingClientRect();
    const label = element.querySelector("span:not(.eb-icon)")!;
    return {
      right: rect.right,
      width: rect.width,
      iconRight: icon.right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      fontSize: view.getComputedStyle(element).fontSize,
      ellipsis: view.getComputedStyle(label).textOverflow,
      clipped: label.scrollWidth > label.clientWidth,
    };
  });
  expect(bounds.width).toBeLessThanOrEqual(361);
  expect(bounds.right).toBeLessThanOrEqual(393);
  expect(bounds.iconRight).toBeLessThanOrEqual(bounds.right);
  expect(bounds.scrollWidth).toBe(bounds.clientWidth);
  expect(bounds.fontSize).toBe("24px");
  expect(bounds.ellipsis).toBe("ellipsis");
  expect(bounds.clipped).toBe(true);
  await control.click();
  const picker = page.locator("ion-modal.selection-modal.show-modal");
  await expect(
    picker.getByRole("button", { name: "L".repeat(200), exact: true }),
  ).toBeVisible();
  await picker
    .getByRole("button", { name: commonEs.close, exact: true })
    .click();
  expect(commands()).toHaveLength(0);
});

for (const language of ["en", "es"] as const) {
  test(`${language} event edits and inheritance preserve planned amounts, payments and account balances`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 900,
    });
    await setup(page, origins.get(context)!, language);
    const original = await balanceAndPayments();
    await row(page).locator('[col-id="name"]').click();
    await (
      await toolbarControl(
        page,
        labels.editOccurrenceAction,
        labels.moreOptions,
      )
    ).click();
    await expect(form(page)).toBeVisible();
    await expect(
      form(page).getByRole("textbox", {
        name: labels.scheduleAmount,
        exact: true,
      }),
    ).toHaveValue(language === "en" ? "$12.50" : "12,50 US$");
    await expect(form(page).locator(".occurrence-locked-category")).toHaveText(
      "Food",
    );
    await expect(
      form(page).getByRole("button", {
        name: labels.gridCategory,
        exact: true,
      }),
    ).toHaveCount(0);
    await form(page)
      .getByRole("textbox", { name: labels.occurrenceName, exact: true })
      .fill("Dinner event");
    await form(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "17.50" : "17,50");
    await form(page)
      .getByRole("textbox", { name: labels.flowNotes, exact: true })
      .fill("One event only");
    await choose(page, labels.plannerStatus, labels.occurrencePaid);
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    await expect(row(page)).toContainText("Dinner event");
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "occurrence.update",
      expectedFlowVersion: 1,
      expectedVersion: null,
      patch: {
        name: { operation: "set", value: "Dinner event" },
        amount: { operation: "set", value: 1750 },
        status: { operation: "set", value: "pending" },
      },
    });
    expect(await balanceAndPayments()).toEqual(original);
    // A committed display row precedes the complete read required by a new editor.
    await expect(
      page
        .getByRole("button", {
          name: labels.editOccurrenceAction,
          exact: true,
          includeHidden: true,
        })
        .first(),
    ).toBeEnabled();
    await open(page, language);
    await form(page)
      .getByRole("textbox", { name: labels.occurrenceName, exact: true })
      .fill("Groceries");
    await form(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "12.50" : "12,50");
    await form(page)
      .getByRole("textbox", { name: labels.flowNotes, exact: true })
      .fill("");
    await choose(page, labels.plannerStatus, labels.plannerScheduled);
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    expect(commands()[1]).toMatchObject({
      expectedFlowVersion: 2,
      expectedVersion: 1,
      patch: {
        name: { operation: "inherit" },
        amount: { operation: "inherit" },
        status: { operation: "inherit" },
        description: { operation: "set", value: "" },
      },
    });
    expect(await balanceAndPayments()).toEqual(original);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('name',name,'amount',(SELECT amount FROM public.schedules WHERE id='${id(61)}')) FROM public.flows WHERE id='${id(51)}';`,
      ),
    ).toEqual({ name: "Groceries", amount: 1250 });
  });

  test(`${language} event date picker cancels wheel browsing and commits only the selected day`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await open(page, language);
    const date = form(page).getByRole("button", {
      name: labels.occurrencePayOn,
      exact: true,
    });
    const display = form(page).locator(
      'ion-datetime-button [slot="date-target"]',
    );
    await expect(display).not.toBeEmpty();
    const initial = await display.innerText();
    await date.click();
    const toggle = calendar(page).getByRole("button", {
      name: labels.datePickerShowYear,
      exact: true,
    });
    const month = await toggle.innerText();
    await toggle.click();
    const wheel = calendar(page).getByRole("slider", {
      name: labels.datePickerYear,
      exact: true,
    });
    const before = await wheel.getAttribute("aria-valuetext");
    await wheel.focus();
    await page.keyboard.press("ArrowDown");
    await expect(wheel).not.toHaveAttribute("aria-valuetext", before!);
    await expect(display).toHaveText(initial);
    await page.keyboard.press("Escape");
    await expect(calendar(page)).toHaveCount(0);
    await expect(date).toBeFocused();
    await date.click();
    await expect(
      calendar(page).getByRole("button", {
        name: labels.datePickerShowYear,
        exact: true,
      }),
    ).toHaveText(month);
    await calendar(page)
      .locator(
        '.calendar-month:not([aria-hidden="true"]) .calendar-day:not(.calendar-day-padding)',
      )
      .filter({ hasText: /^8$/ })
      .click();
    await expect(calendar(page)).toHaveCount(0);
    await expect(form(page)).toBeVisible();
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    expect(commands()[0]).toMatchObject({
      patch: {
        payOnDate: { operation: "set", value: "2026-11-08" },
        sortOrder: { operation: "set", value: "0.5" },
      },
    });
    expect(
      await state!.query(
        `SELECT jsonb_build_object('due',one_time_date,'position',(SELECT position FROM public.occurrence_changes WHERE schedule_id='${id(61)}')) FROM public.schedules WHERE id='${id(61)}';`,
      ),
    ).toEqual({ due: "2026-11-09", position: 1 });
  });
}

test("event validation preserves zero and blocks negative amounts and same-account transfers", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page, "en", 62);
  const saveButton = form(page).getByRole("button", {
    name: commonEn.save,
    exact: true,
  });
  const amount = form(page).getByRole("textbox", {
    name: commonEn.scheduleAmount,
    exact: true,
  });
  await amount.fill("-1.00");
  await expect(
    form(page).getByText(commonEn.scheduleAmountNonnegative, { exact: true }),
  ).toBeVisible();
  await expect(saveButton).toBeDisabled();
  await amount.fill("0.00");
  await choose(page, commonEn.flowFromAccount, "Savings");
  await expect(
    form(page).getByText(commonEn.flowDifferentAccounts, { exact: true }),
  ).toBeVisible();
  await expect(saveButton).toBeDisabled();
  await choose(page, commonEn.flowToAccount, "Checking");
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    patch: {
      amount: { operation: "set", value: 0 },
      accountId: { operation: "set", value: id(31) },
      transferToAccountId: { operation: "set", value: id(30) },
    },
  });
  expect(await balanceAndPayments()).toMatchObject({ balances: [10000, 5000] });
});

test("moving an event's account reposts applied manual amounts only from the committed receipt", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const original = await balanceAndPayments();
  await open(page);
  await choose(page, commonEn.gridAccount, "Savings");
  state!.holdNext("fn_occurrence_mutate");
  await save(page);
  await expect.poll(state!.waiting).toBe(true);
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toBeDisabled();
  expect(commands()).toHaveLength(1);
  await expect(
    row(page).locator(`[col-id="account:${budget}:${id(31)}"]`),
  ).toContainText("$42.50");
  state!.release();
  await expect(form(page)).toHaveCount(0);
  expect(await balanceAndPayments()).toEqual({
    ...original,
    balances: [10500, 4500],
  });
  await expect(
    row(page).locator(`[col-id="account:${budget}:${id(31)}"]`),
  ).toContainText("$37.50");
});

test("a dirty event stays pinned through complete refresh and two explicit conflict reviews", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page);
  const name = form(page).getByRole("textbox", {
    name: commonEn.occurrenceName,
    exact: true,
  });
  await name.fill("My event draft");
  await otherWrite(1, "Other event writer");
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(row(page)).toContainText("Other event writer");
  await expect(name).toHaveValue("My event draft");
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.scheduleAmount,
      exact: true,
    }),
  ).toHaveValue("$12.50");
  await save(page);
  await expect(conflict(page)).toContainText("Other event writer");
  await expect(conflict(page)).toContainText("$23.00");
  await expect(conflict(page)).toContainText("Current event notes");
  await otherWrite(2, "Latest event writer");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Latest event writer");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands().map((command) => command.expectedFlowVersion)).toEqual([
    1, 2, 3,
  ]);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(
    await state!.query(
      `SELECT patch FROM public.occurrence_changes WHERE schedule_id='${id(61)}';`,
    ),
  ).toEqual({ name: "My event draft", description: "" });
});

for (const reload of [false, true]) {
  test(`lost event response retries the original intent ${reload ? "after reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    await open(page);
    await form(page)
      .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
      .fill("Uncertain event");
    state!.loseNext("fn_occurrence_mutate");
    await save(page);
    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: commonEn.occurrenceUnconfirmed }),
    ).toBeVisible();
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
    } else await save(page);
    await expect(form(page)).toHaveCount(0);
    await expect(row(page)).toContainText("Uncertain event");
    await expect.poll(commands).toEqual([original, original]);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('changes',(SELECT count(*) FROM public.occurrence_changes),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='occurrence.update'),'version',(SELECT version FROM public.flows WHERE id='${id(51)}'));`,
      ),
    ).toEqual({ changes: 1, receipts: 1, version: 2 });
  });
}

test("parent navigation shares discard confirmation and cancellation never navigates later", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
    .fill("Unsaved event");
  await form(page)
    .getByRole("button", { name: commonEn.occurrenceParent, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.keepEditing, exact: true })
    .click();
  await expect(form(page)).toBeVisible();
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await open(page);
  await form(page)
    .getByRole("button", { name: commonEn.occurrenceParent, exact: true })
    .click();
  const parent = page.locator("ion-modal.flow-form-dialog.show-modal");
  await expect(parent).toBeVisible();
  await expect(
    parent.getByRole("textbox", { name: commonEn.flowName, exact: true }),
  ).toHaveValue("Groceries");
  await parent
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
});

test("permission downgrade retires the dirty event and permits an immutable view", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
    .fill("Unsaved event");
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(form(page)).toHaveCount(0);
  await row(page).locator('[col-id="name"]').dblclick();
  await expect(
    form(page).getByRole("heading", {
      name: commonEn.viewOccurrence,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  await expect(
    form(page).getByRole("button", {
      name: commonEn.occurrencePayOn,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(form(page).getByTestId("occurrence-read-date")).toHaveText(
    "11/9/26",
  );
  expect(commands()).toHaveLength(0);
});

test("sign-out retires a held event write and keeps its exact durable record for recovery", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
    .fill("Committed before sign-out");
  state!.holdNext("fn_occurrence_mutate");
  await save(page);
  await expect.poll(state!.waiting).toBe(true);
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
    await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(
      await second.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("essential-budget:occurrence-mutation:v1:"),
          ).length,
      ),
    ).toBe(1);
    expect(commands()).toHaveLength(1);
    await expect(page.locator(".planner-grid")).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test("failed durable storage refuses transport and recovers the unchanged draft", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
    .fill("Durable event");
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
  await save(page);
  const recovery = form(page)
    .getByRole("alert")
    .filter({ hasText: commonEn.budgetRecoveryError });
  await expect(recovery).toBeVisible();
  expect(commands()).toHaveLength(0);
  await recovery
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(recovery).toHaveCount(0);
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toHaveValue("Durable event");
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});

test("saving an unchanged event closes without creating a customization or request", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const original = await balanceAndPayments();
  await open(page);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(
    await state!.query(
      "SELECT to_jsonb(count(*)) FROM public.occurrence_changes;",
    ),
  ).toBe(0);
  expect(await balanceAndPayments()).toEqual(original);
});

test("a changed original schedule date refuses conflict retry and permits explicit discard", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.occurrenceName, exact: true })
    .fill("Wrong original target");
  await state!.query(
    `UPDATE public.schedules SET one_time_date='2026-11-12',version=version+1 WHERE id='${id(61)}';UPDATE public.flows SET version=version+1 WHERE id='${id(51)}';SELECT to_jsonb(true);`,
  );
  await save(page);
  await expect(conflict(page)).toBeVisible();
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeDisabled();
  await expect(conflict(page).getByRole("alert")).toBeVisible();
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictUseServer, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state!.query(
      "SELECT to_jsonb(count(*)) FROM public.occurrence_changes;",
    ),
  ).toBe(0);
});

test("selecting an event retains its mounted name cell for the following double-click", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const cell = row(page).locator('[col-id="name"]');
  const rendered = await cell.locator(".planner-name-cell").elementHandle();
  if (!rendered) throw new Error("Mounted event name required");
  await cell.click();
  await expect(row(page)).toHaveAttribute("aria-selected", "true");
  expect(await rendered.evaluate((element) => element.isConnected)).toBe(true);
  await cell.dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toHaveValue("Groceries");
  expect(commands()).toHaveLength(0);
});

for (const language of ["en", "es"] as const) {
  test(`${language} staged transactions combine original edits, a new payment and fields in one committed Save`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 900 });
    await setup(page, origins.get(context)!, language);
    await open(page, language);
    await transactionRow(page)
      .getByRole("button", { name: labels.editTransaction, exact: true })
      .click();
    await form(page)
      .getByRole("textbox", { name: labels.transactionAmount, exact: true })
      .fill(language === "en" ? "6.50" : "6,50");
    await form(page)
      .getByRole("button", { name: labels.saveTransaction, exact: true })
      .click();
    await newTransaction(page, language === "en" ? "2.50" : "2,50", language);
    await form(page)
      .getByRole("button", { name: labels.saveTransaction, exact: true })
      .click();
    await expect(form(page).locator(".transaction-row")).toHaveCount(2);
    expect(saves()).toHaveLength(0);
    expect((await balanceAndPayments()).balances).toEqual([10000, 5000]);
    await form(page)
      .getByRole("textbox", { name: labels.occurrenceName, exact: true })
      .fill("Mixed purchase");
    state!.holdNext("fn_occurrence_save");
    await save(page, language);
    await expect.poll(state!.waiting).toBe(true);
    await expect(
      form(page).getByRole("button", { name: labels.saving, exact: true }),
    ).toBeDisabled();
    await expect(row(page)).toContainText("Groceries");
    state!.release();
    await expect(form(page)).toHaveCount(0);
    await expect(row(page)).toContainText("Mixed purchase");
    expect(commands()).toHaveLength(0);
    expect(saves()).toHaveLength(1);
    expect(saves()[0]).toMatchObject({
      expectedFlowVersion: 1,
      change: {
        operation: "update",
        expectedVersion: null,
        patch: { name: { operation: "set", value: "Mixed purchase" } },
      },
      transactions: [
        {
          operation: "update",
          transactionId: id(300),
          expectedVersion: 1,
          patch: { amount: 650 },
        },
        {
          operation: "create",
          input: {
            date: "2026-11-09",
            amount: 250,
            description: "Synthetic purchase",
          },
        },
      ],
    });
    expect((await balanceAndPayments()).balances).toEqual([9600, 5000]);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('version',(SELECT version FROM public.flows WHERE id='${id(51)}'),'payments',(SELECT count(*) FROM public.transactions),'originalDescription',(SELECT description FROM public.transactions WHERE id='${id(300)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='occurrence.save'));`,
      ),
    ).toEqual({
      version: 2,
      payments: 2,
      originalDescription: null,
      receipts: 1,
    });
  });
}

test("a dialog that finishes opening leaves the cursor in the field being typed in", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  // Runs just before the dialog reports that it opened, as a quick click or Tab would.
  await page.evaluate((label) => {
    type Field = { focus(): void };
    (
      globalThis as unknown as {
        document: {
          addEventListener(
            type: string,
            listener: (event: {
              target: { querySelector(selector: string): Field | null };
            }) => void,
            options: { capture: boolean; once: boolean },
          ): void;
        };
      }
    ).document.addEventListener(
      "ionModalDidPresent",
      (event) =>
        event.target.querySelector(`input[aria-label="${label}"]`)?.focus(),
      { capture: true, once: true },
    );
  }, commonEn.scheduleAmount);
  await row(page).locator('[col-id="name"]').dblclick();
  const amount = form(page).getByRole("textbox", {
    name: commonEn.scheduleAmount,
    exact: true,
  });
  await expect(form(page)).not.toHaveAttribute("aria-hidden", "true");
  await expect(amount).toBeFocused();
  // The dialog moved the cursor within a frame or two; give it time to do so.
  await page.waitForTimeout(300);
  await expect(amount).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("17.50");
  await expect(amount).toHaveValue("17.50");
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.occurrenceName,
      exact: true,
    }),
  ).toHaveValue("Groceries");
});

test("Enter in the same instant as typing keeps the amount and description just typed", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await newTransaction(page);
  await page.keyboard.press("Enter");
  const added = form(page)
    .locator("[data-transaction-id]")
    .filter({ hasText: "Synthetic purchase" });
  await expect(added).toContainText("$2.50");
  await added
    .getByRole("button", { name: commonEn.editTransaction, exact: true })
    .click();
  const amount = form(page).getByRole("textbox", {
    name: commonEn.transactionAmount,
    exact: true,
  });
  await expect(amount).toHaveValue("$2.50");
  // One task leaves no time for the page to update between typing and Enter.
  await form(page)
    .locator(".inline-transaction-form")
    .evaluate(
      (element, labels) => {
        const type = (label: string, value: string) => {
          const input = element.querySelector(
            `input[aria-label="${label}"]`,
          ) as unknown as {
            value: string;
            dispatchEvent(event: Event): boolean;
          };
          input.value = value;
          input.dispatchEvent(
            new Event("input", { bubbles: true, composed: true }),
          );
          return input;
        };
        type(labels.description, "Corrected purchase");
        type(labels.amount, "4.00").dispatchEvent(
          Object.assign(
            new Event("keydown", {
              bubbles: true,
              cancelable: true,
              composed: true,
            }),
            { key: "Enter" },
          ),
        );
      },
      {
        amount: commonEn.transactionAmount,
        description: commonEn.transactionDescription,
      },
    );
  const corrected = form(page)
    .locator("[data-transaction-id]")
    .filter({ hasText: "Corrected purchase" });
  await expect(corrected).toContainText("$4.00");
});

test("staged transactions remove unsaved new work and refund only the explicitly deleted original", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await newTransaction(page);
  await page.keyboard.press("Enter");
  await expect(form(page).locator(".transaction-row")).toHaveCount(2);
  const addedId = await form(page)
    .locator("[data-transaction-id]")
    .filter({ hasText: "Synthetic purchase" })
    .getAttribute("data-transaction-id");
  expect(addedId).not.toBeNull();
  const added = form(page).locator(`[data-transaction-id="${addedId}"]`);
  await added
    .getByRole("button", { name: commonEn.editTransaction, exact: true })
    .click();
  await form(page)
    .getByRole("textbox", { name: commonEn.transactionAmount, exact: true })
    .fill("4.00");
  await page.keyboard.press("Enter");
  await expect(added).toContainText("$4.00");
  await added
    .getByRole("button", { name: commonEn.deleteTransaction, exact: true })
    .click();
  await added
    .getByRole("button", {
      name: commonEn.transactionDeleteAction,
      exact: true,
    })
    .click();
  await expect(form(page).locator(".transaction-row")).toHaveCount(1);
  await transactionRow(page)
    .getByRole("button", { name: commonEn.deleteTransaction, exact: true })
    .click();
  await transactionRow(page)
    .getByRole("button", { name: commonEn.cancel, exact: true })
    .click();
  await expect(transactionRow(page).locator(".transaction-row")).toBeVisible();
  await transactionRow(page)
    .getByRole("button", { name: commonEn.deleteTransaction, exact: true })
    .click();
  await transactionRow(page)
    .getByRole("button", {
      name: commonEn.transactionDeleteAction,
      exact: true,
    })
    .click();
  expect(saves()).toHaveLength(0);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(saves()).toHaveLength(1);
  expect(saves()[0]).toMatchObject({
    change: null,
    transactions: [
      {
        operation: "delete",
        operationId: id(300),
        transactionId: id(300),
        expectedVersion: 1,
      },
    ],
  });
  expect(
    await state!.query(
      `SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'payments',(SELECT count(*) FROM public.transactions));`,
    ),
  ).toEqual({ balance: 10500, payments: 0 });
});

test("open transaction drafts ignore blank work, block invalid work and join header Save exactly once", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("button", { name: commonEn.addTransaction, exact: true })
    .click();
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(saves()).toHaveLength(0);
  expect(commands()).toHaveLength(0);
  await open(page);
  await form(page)
    .getByRole("button", { name: commonEn.addTransaction, exact: true })
    .click();
  await form(page)
    .getByRole("textbox", { name: commonEn.transactionAmount, exact: true })
    .fill("2.50");
  await form(page)
    .getByRole("button", {
      name: commonEn.clearDate.replace("{{field}}", commonEn.transactionDate),
      exact: true,
    })
    .click();
  await save(page);
  await expect(
    form(page)
      .getByRole("alert")
      .filter({ hasText: commonEn.transactionDateRequired }),
  ).toBeVisible();
  expect(saves()).toHaveLength(0);
  await transactionDate(page);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(saves()).toHaveLength(1);
  expect(saves()[0]).toMatchObject({
    change: null,
    transactions: [
      {
        operation: "create",
        input: { date: "2026-11-09", amount: 250, description: null },
      },
    ],
  });
  expect((await balanceAndPayments()).balances).toEqual([9750, 5000]);
});

test("transaction keyboard capture respects nested calendars, discard confirmation and unmount cleanup", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await form(page)
    .getByRole("button", { name: commonEn.addTransaction, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.transactionDate, exact: true })
    .click();
  const calendarClose = calendar(page).getByRole("button", {
    name: commonEn.close,
    exact: true,
  });
  await expect(calendarClose).toBeVisible();
  await calendarClose.focus();
  await expect(calendarClose).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(calendar(page)).toHaveCount(0);
  await expect(form(page).locator(".inline-transaction-form")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form(page).locator(".inline-transaction-form")).toHaveCount(0);
  await newTransaction(page);
  const retainedAmount = form(page).getByRole("textbox", {
    name: commonEn.transactionAmount,
    exact: true,
  });
  await retainedAmount.focus();
  await retainedAmount.blur();
  await expect(retainedAmount).toHaveValue("$2.50");
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    form(page).getByRole("alertdialog", {
      name: commonEn.unsaved,
      exact: true,
    }),
  ).toBeVisible();
  await form(page)
    .getByRole("button", { name: commonEn.keepEditing, exact: true })
    .click();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$2.50");
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(
    await page.locator("body").evaluate((body) =>
      ["Enter", "Escape"].map((key) =>
        body.ownerDocument.dispatchEvent(
          new body.ownerDocument.defaultView!.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
    ),
  ).toEqual([true, true]);
  expect(saves()).toHaveLength(0);
});

for (const reload of [false, true]) {
  test(`lost combined transaction response retries exact original work ${reload ? "after reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    await open(page);
    await newTransaction(page);
    state!.loseNext("fn_occurrence_save");
    await save(page);
    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: commonEn.occurrenceUnconfirmed }),
    ).toBeVisible();
    const original = saves()[0];
    expect(saves()).toHaveLength(1);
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
    } else await save(page);
    await expect(form(page)).toHaveCount(0);
    await expect.poll(saves).toEqual([original, original]);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'payments',(SELECT count(*) FROM public.transactions),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='occurrence.save'),'version',(SELECT version FROM public.flows WHERE id='${id(51)}'));`,
      ),
    ).toEqual({ balance: 9750, payments: 2, receipts: 1, version: 2 });
  });
}

for (const duringRead of [false, true]) {
  test(`transaction conflict review preserves current unedited fields and retries only the explicit amount${duringRead ? " while another complete read is pending" : ""}`, async ({
    page,
    context,
  }) => {
    const realtime = await setup(page, origins.get(context)!);
    await open(page);
    await transactionRow(page)
      .getByRole("button", { name: commonEn.editTransaction, exact: true })
      .click();
    await form(page)
      .getByRole("textbox", { name: commonEn.transactionAmount, exact: true })
      .fill("6.50");
    await form(page)
      .getByRole("button", { name: commonEn.saveTransaction, exact: true })
      .click();
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_occurrence_save(${json({ command: "occurrence.save", requestId: id(800), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: 1, change: null, transactions: [{ operation: "update", operationId: id(300), transactionId: id(300), expectedVersion: 1, patch: { amount: 750, description: "Current payment text" } }] })});COMMIT;`,
    );
    realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "budget", id: budget },
      reason: "queue-overflow",
    });
    await expect(row(page)).toContainText("$5.00");
    await expect(transactionRow(page)).toContainText("$6.50");
    await save(page);
    await expect(conflict(page)).toContainText("Current payment text");
    await expect(conflict(page)).toContainText("$7.50");
    const retry = conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    });
    if (duringRead) {
      state!.holdNext("fn_budget_occurrences_read");
      realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
        protocolVersion: 1,
        scope: { kind: "budget", id: budget },
        reason: "queue-overflow",
      });
      await expect.poll(() => state!.waiting()).toBe(true);
      await expect(retry).toBeDisabled();
      expect(saves()).toHaveLength(1);
      await expect(transactionRow(page)).toContainText("$6.50");
      state!.release();
    }
    await retry.click();
    await expect(form(page)).toHaveCount(0);
    expect(saves().map((value) => value.expectedFlowVersion)).toEqual([1, 2]);
    expect(saves()[1]).toMatchObject({
      change: null,
      transactions: [
        {
          operation: "update",
          transactionId: id(300),
          expectedVersion: 2,
          patch: { amount: 650 },
        },
      ],
    });
    expect(
      await state!.query(
        `SELECT jsonb_build_object('amount',amount,'description',description,'version',version,'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}')) FROM public.transactions WHERE id='${id(300)}';`,
      ),
    ).toEqual({
      amount: 650,
      description: "Current payment text",
      version: 3,
      balance: 9850,
    });
  });
}

test("protected transactions remain inspectable while another manual payment saves", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await state!.query(
    `UPDATE public.transactions SET source='bank-reconciled' WHERE id='${id(300)}'; SELECT to_jsonb(true);`,
  );
  await page.reload();
  await expect(row(page)).toContainText("Groceries");
  await open(page);
  await expect(transactionRow(page)).toContainText(
    commonEn.transactionProtected,
  );
  await expect(
    transactionRow(page).getByRole("button", {
      name: commonEn.editTransaction,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    transactionRow(page).getByRole("button", {
      name: commonEn.deleteTransaction,
      exact: true,
    }),
  ).toHaveCount(0);
  await newTransaction(page);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(saves()).toHaveLength(1);
  expect(saves()[0]!.transactions).toHaveLength(1);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('amount',amount,'source',source,'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}')) FROM public.transactions WHERE id='${id(300)}';`,
    ),
  ).toEqual({ amount: 500, source: "bank-reconciled", balance: 9750 });
});

for (const current of ["missing", "protected"] as const) {
  test(`transaction conflict refuses to drop an edit whose original is now ${current}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    await open(page);
    await transactionRow(page)
      .getByRole("button", { name: commonEn.editTransaction, exact: true })
      .click();
    await form(page)
      .getByRole("textbox", { name: commonEn.transactionAmount, exact: true })
      .fill("6.50");
    await form(page)
      .getByRole("button", { name: commonEn.saveTransaction, exact: true })
      .click();
    if (current === "missing")
      await state!.query(
        `BEGIN;${claims()}SELECT public.fn_occurrence_save(${json({ command: "occurrence.save", requestId: id(800), budgetId: budget, flowId: id(51), scheduleId: id(61), position: 1, expectedFlowVersion: 1, change: null, transactions: [{ operation: "delete", operationId: id(300), transactionId: id(300), expectedVersion: 1 }] })});COMMIT;`,
      );
    else
      await state!.query(
        `UPDATE public.transactions SET source='bank-reconciled',version=2 WHERE id='${id(300)}';UPDATE public.flows SET version=2 WHERE id='${id(51)}';SELECT to_jsonb(true);`,
      );
    await save(page);
    await expect(conflict(page)).toContainText(
      current === "missing"
        ? commonEn.transactionNone
        : commonEn.transactionProtected,
    );
    await conflict(page)
      .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
      .click();
    await expect(conflict(page).getByRole("alert")).toBeVisible();
    expect(saves()).toHaveLength(1);
    await expect(transactionRow(page)).toContainText("$6.50");
    await conflict(page)
      .getByRole("button", { name: commonEn.conflictUseServer, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('payments',(SELECT count(*) FROM public.transactions),'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'));`,
      ),
    ).toEqual({
      payments: current === "missing" ? 0 : 1,
      balance: current === "missing" ? 10500 : 10000,
    });
  });
}

test("transaction drafts retire on a permission downgrade and view mode exposes no staging controls", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await open(page);
  await newTransaction(page);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(form(page)).toHaveCount(0);
  await row(page).locator('[col-id="name"]').dblclick();
  await expect(
    form(page).getByRole("heading", {
      name: commonEn.viewOccurrence,
      exact: true,
    }),
  ).toBeVisible();
  await expect(transactionRow(page)).toContainText("$5.00");
  for (const name of [
    commonEn.addTransaction,
    commonEn.editTransaction,
    commonEn.deleteTransaction,
    commonEn.save,
  ])
    await expect(
      form(page).getByRole("button", { name, exact: true }),
    ).toHaveCount(0);
  expect(saves()).toHaveLength(0);
});

for (const [currency, invalid, valid, amount] of [
  ["JPY", "1.1", "2", 2],
  ["BHD", "0.0001", "0.125", 125],
] as const) {
  test(`${currency} transaction entry respects its minor-unit precision`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!, "en", currency);
    await open(page);
    await newTransaction(page, invalid);
    await save(page);
    await expect(
      form(page).locator(".inline-transaction-form").getByRole("alert"),
    ).toBeVisible();
    expect(saves()).toHaveLength(0);
    await form(page)
      .getByRole("textbox", { name: commonEn.transactionAmount, exact: true })
      .fill(valid);
    await save(page);
    await expect(form(page)).toHaveCount(0);
    expect(saves()).toHaveLength(1);
    expect(saves()[0]).toMatchObject({
      transactions: [{ operation: "create", input: { amount } }],
    });
    expect((await balanceAndPayments()).balances).toEqual([
      10000 - amount,
      5000,
    ]);
  });
}

test("similar transaction warnings allow legitimate duplicate payments and row double-click opens editing", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await open(page);
  await transactionRow(page).locator(".transaction-row-values").dblclick();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$5.00");
  await form(page)
    .getByRole("button", { name: commonEn.cancelTransaction, exact: true })
    .click();
  await newTransaction(page, "5.00");
  await expect(
    form(page)
      .getByRole("status")
      .filter({ hasText: commonEn.transactionDuplicate_one }),
  ).toBeVisible();
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(saves()).toHaveLength(1);
  expect(saves()[0]!.transactions).toHaveLength(1);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('payments',(SELECT count(*) FROM public.transactions),'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'));`,
    ),
  ).toEqual({ payments: 2, balance: 9500 });
});
