import { z } from "zod";
import {
  dateOnlySchema,
  uuidSchema,
} from "../../packages/core/src/primitives.js";
import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

declare const HTMLElement: {
  new (): { dataset: Record<string, string | undefined> };
};
declare const document: {
  addEventListener(
    name: string,
    listener: (event: { target: unknown }) => void,
  ): void;
};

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
  await page.addInitScript(() => {
    document.addEventListener("ionModalWillPresent", (event) => {
      if (event.target instanceof HTMLElement)
        delete event.target.dataset.syntheticPresented;
    });
    document.addEventListener("ionModalDidPresent", (event) => {
      if (event.target instanceof HTMLElement)
        event.target.dataset.syntheticPresented = "true";
    });
  });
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
const calendar = (page: Page) =>
  page.locator("ion-modal.date-picker-calendar.show-modal");
const selection = (page: Page) =>
  page.locator("ion-modal.selection-modal.show-modal");
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_flow_mutate")
    .map((value) => flowCommandSchema.parse(value.request));
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  seeded = false,
) {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
    ('${id(30)}','${budget}','Checking','checking',1750,1),('${id(31)}','${budget}','Savings','savings',5000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES
    ('${id(40)}','${budget}','Food','expense',1),('${id(41)}','${budget}','Salary','income',2),('${id(42)}','${budget}','Move money','transfer',3);
    SELECT to_jsonb(true);`);
  if (seeded)
    await state.query(`INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${id(40)}','Synthetic flow');
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(60)}','${budget}','${id(50)}',125,'one-time','2024-02-29');SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/flows`,
  );
  if (seeded) {
    await expect(page.getByTestId("flows-data-grid")).toContainText(
      "Synthetic flow",
    );
    return realtime;
  }
  await expect(
    page.getByRole("heading", {
      name:
        language === "en" ? commonEn.flowsEmptyTitle : commonEs.flowsEmptyTitle,
      exact: true,
    }),
  ).toBeVisible();
  return realtime;
}
async function choose(page: Page, field: string, name: string) {
  await form(page).getByRole("button", { name: field, exact: true }).click();
  await selection(page)
    .getByRole("button", { name: new RegExp(name) })
    .click();
  await expect(selection(page)).toHaveCount(0);
}
async function add(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await (
    await toolbarControl(page, labels.createFlow, labels.moreOptions)
  ).click();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", { name: labels.flowName, exact: true }),
  ).toBeFocused();
}
for (const language of ["en", "es"] as const) {
  test(`${language} flow creation and editing commit complete schedules through SQL`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    await setup(page, origins.get(context)!, language);
    await add(page, language);
    await expect(
      form(page).getByRole("button", { name: labels.save, exact: true }),
    ).toBeDisabled();
    await form(page)
      .getByRole("textbox", { name: labels.flowName, exact: true })
      .fill("Groceries");
    await choose(page, labels.gridCategory, "Food");
    await choose(page, labels.gridAccount, "Checking");
    await form(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "1.25" : "1,25");
    await form(page)
      .getByRole("textbox", { name: labels.flowNotes, exact: true })
      .fill("Synthetic weekly shop");
    await form(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    await expect(page.getByTestId("flows-data-grid")).toContainText(
      "Groceries",
    );
    await page
      .getByTestId("flows-data-grid")
      .getByText("Groceries", { exact: true })
      .dblclick();
    await expect(form(page)).toBeVisible();
    await form(page)
      .getByRole("textbox", { name: labels.flowName, exact: true })
      .fill("Groceries edited");
    await form(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    const writes = commands();
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({
      command: "flow.create",
      input: {
        name: "Groceries",
        accountId: id(30),
        categoryId: id(40),
        schedules: [{ amount: 125, timing: { kind: "one-time" } }],
      },
    });
    expect(writes[1]).toMatchObject({
      command: "flow.update",
      expectedVersion: 1,
      patch: { name: "Groceries edited", schedules: [{ amount: 125 }] },
    });
    expect(
      await state!.query(
        `SELECT jsonb_build_object('name',f.name,'version',f.version,'amount',s.amount,'count',(SELECT count(*) FROM public.schedules),'balance',a.balance) FROM public.flows f JOIN public.schedules s ON s.flow_id=f.id JOIN public.accounts a ON a.id=f.account_id WHERE f.budget_id='${budget}';`,
      ),
    ).toEqual({
      name: "Groceries edited",
      version: 2,
      amount: 125,
      count: 1,
      balance: 1750,
    });
  });
}

test("calendar month browsing cancels without changing the draft and day selection closes only the calendar", async ({
  page,
  context,
}) => {
  // The month wheel ends at December, so the next month needs an earlier date.
  await page.clock.setFixedTime(new Date("2026-11-07T12:00:00.000Z"));
  await setup(page, origins.get(context)!);
  await add(page);
  const dateButton = form(page).getByRole("button", {
    name: commonEn.scheduleOnDate,
    exact: true,
  });
  const displayedDate = form(page)
    .locator("ion-datetime-button")
    .first()
    .locator('[slot="date-target"]');
  await expect(displayedDate).not.toBeEmpty();
  const original = await displayedDate.innerText();
  await dateButton.click();
  await expect(calendar(page)).toBeVisible();
  const month = await calendar(page)
    .locator(".calendar-month-year-toggle")
    .innerText();
  await calendar(page)
    .getByRole("button", { name: commonEn.datePickerNextMonth, exact: true })
    .click();
  await expect(calendar(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar(page)).toHaveCount(0);
  await expect(form(page)).toBeVisible();
  await expect(displayedDate).toHaveText(original);
  await expect(dateButton).toBeFocused();
  await dateButton.click();
  await expect(
    calendar(page).locator(".calendar-month-year-toggle"),
  ).toHaveText(month);
  await calendar(page).locator(".calendar-month-year-toggle").click();
  await expect(calendar(page).locator("ion-datetime")).toHaveClass(
    /month-year-picker-open/,
  );
  const wheel = calendar(page).getByRole("slider").first();
  const previousMonth = await wheel.getAttribute("aria-valuetext");
  await wheel.focus();
  await page.keyboard.press("ArrowDown");
  await expect(wheel).not.toHaveAttribute("aria-valuetext", previousMonth!);
  await expect(calendar(page)).toBeVisible();
  await expect(displayedDate).toHaveText(original);
  await calendar(page).locator(".calendar-month-year-toggle").click();
  const day = calendar(page)
    .locator(
      '.calendar-month:not([aria-hidden="true"]) .calendar-day:not(.calendar-day-padding):not(.calendar-day-active)',
    )
    .first();
  await day.click();
  await expect(calendar(page)).toHaveCount(0);
  await expect(form(page)).toBeVisible();
  await expect(displayedDate).not.toHaveText(original);
  expect(commands()).toHaveLength(0);
});

async function fillNew(page: Page, name: string) {
  await add(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill(name);
  await choose(page, commonEn.gridCategory, "Food");
  await choose(page, commonEn.gridAccount, "Checking");
  await form(page)
    .getByRole("textbox", { name: commonEn.scheduleAmount, exact: true })
    .fill("1.25");
}
async function saveFlow(page: Page) {
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
}
async function selectOption(
  page: Page,
  field: string,
  option: string,
  multiple = false,
  language: "en" | "es" = "en",
) {
  const labels = language === "en" ? commonEn : commonEs;
  await form(page)
    .locator("ion-accordion.accordion-expanded")
    .locator("ion-select")
    .filter({
      has: page.getByRole("button", {
        name: new RegExp("^" + field + "(?:,|$)"),
      }),
    })
    .click();
  const alert = page.locator("ion-alert");
  await alert
    .getByRole(multiple ? "checkbox" : "radio", { name: option, exact: true })
    .click();
  await alert
    .getByRole("button", { name: labels.welcomeContinue, exact: true })
    .click();
  await expect(alert).toHaveCount(0);
}

test("recurring presets and custom intervals retain complete weekly and last-day monthly definitions", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await fillNew(page, "Recurring income");
  await form(page).locator('ion-segment-button[value="recurring"]').click();
  await selectOption(
    page,
    commonEn.scheduleFrequency,
    commonEn.scheduleBiweekly,
  );
  await selectOption(page, commonEn.scheduleOnDays, commonEn.scheduleFri, true);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeEnabled();
  await form(page).getByText(commonEn.scheduleAdd, { exact: true }).click();
  const expanded = form(page).locator("ion-accordion.accordion-expanded");
  await expect(expanded).toHaveCount(1);
  await selectOption(
    page,
    commonEn.scheduleOnDates,
    commonEn.scheduleLastDay,
    true,
  );
  await expanded
    .getByRole("textbox", { name: commonEn.scheduleAmount, exact: true })
    .fill("2.50");
  await selectOption(page, commonEn.scheduleFrequency, commonEn.scheduleEvery);
  await expanded
    .getByRole("spinbutton", { name: commonEn.scheduleInterval, exact: true })
    .fill("2");
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    command: "flow.create",
    input: {
      schedules: [
        {
          amount: 125,
          timing: {
            kind: "weekly",
            intervalEvery: 2,
            weekdays: [6],
            endDate: null,
          },
        },
        {
          amount: 250,
          timing: {
            kind: "monthly",
            intervalEvery: 2,
            monthDays: [32],
            endDate: null,
          },
        },
      ],
    },
  });
  expect(
    await state!.query(
      `SELECT jsonb_build_object('weekly',bool_and(EXTRACT(DOW FROM start_date)=5) FILTER (WHERE kind='weekly'),'monthly',bool_and(start_date=(date_trunc('month',start_date)+interval '1 month - 1 day')::date) FILTER (WHERE kind='monthly'),'count',count(*),'amount',sum(amount)) FROM public.schedules;`,
    ),
  ).toEqual({ weekly: true, monthly: true, count: 2, amount: 375 });
});

test("transfer selection clears incompatible flags and requires two different current accounts", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await fillNew(page, "Savings transfer");
  await form(page)
    .locator('ion-toggle[aria-label="' + commonEn.flowShowProgress + '"]')
    .click();
  await form(page)
    .locator('ion-toggle[aria-label="' + commonEn.flowSpansPeriod + '"]')
    .click();
  await choose(page, commonEn.gridCategory, "Move money");
  await expect(
    form(page).locator(
      'ion-toggle[aria-label="' + commonEn.flowShowProgress + '"]',
    ),
  ).toHaveCount(0);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await choose(page, commonEn.flowToAccount, "Checking");
  await expect(
    form(page).getByText(commonEn.flowDifferentAccounts, { exact: true }),
  ).toBeVisible();
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await choose(page, commonEn.flowToAccount, "Savings");
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    command: "flow.create",
    input: {
      accountId: id(30),
      transferToAccountId: id(31),
      categoryId: id(42),
      showProgress: false,
      spansPeriod: false,
    },
  });
  expect(
    await state!.query(
      "SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts;",
    ),
  ).toEqual([1750, 5000]);
});

for (const reload of [false, true]) {
  test(`lost flow response retries the exact save ${reload ? "after reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    await fillNew(page, "Uncertain flow");
    state!.loseNext("fn_flow_mutate");
    await saveFlow(page);
    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: commonEn.flowUnconfirmed }),
    ).toBeVisible();
    await expect(
      form(page).getByRole("textbox", { name: commonEn.flowName, exact: true }),
    ).toBeDisabled();
    const original = commands()[0];
    expect(commands()).toHaveLength(1);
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
    } else await saveFlow(page);
    await expect(form(page)).toHaveCount(0);
    await expect(page.getByTestId("flows-data-grid")).toContainText(
      "Uncertain flow",
    );
    await expect.poll(commands).toEqual([original, original]);
    expect(
      await state!.query(
        "SELECT jsonb_build_object('flows',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.create'),'balance',(SELECT sum(balance) FROM public.accounts));",
      ),
    ).toEqual({ flows: 1, schedules: 1, receipts: 1, balance: 6750 });
  });
}

test("nested account creation keeps its pending dialog and returns to the current flow selection", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await add(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Cash purchases");
  await choose(page, commonEn.gridCategory, "Food");
  await form(page)
    .getByRole("button", { name: commonEn.gridAccount, exact: true })
    .click();
  await selection(page)
    .getByRole("button", { name: commonEn.selectionAddNew, exact: true })
    .click();
  const nested = page.locator("ion-modal.account-form-dialog.show-modal");
  await expect(nested).toBeVisible();
  await nested
    .getByRole("textbox", { name: commonEn.accountName, exact: true })
    .fill("Cash");
  await expect(
    nested.getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await nested
    .getByRole("textbox", { name: commonEn.accountBalance, exact: true })
    .fill("0");
  state!.holdNext("fn_account_mutate");
  await nested
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect.poll(state!.waiting).toBe(true);
  await expect(nested).toBeVisible();
  await expect(form(page)).toHaveCount(1);
  state!.release();
  await expect(nested).toHaveCount(0);
  await selection(page).getByRole("button", { name: /Cash/ }).click();
  await expect(
    form(page).getByRole("button", { name: commonEn.gridAccount, exact: true }),
  ).toContainText("Cash");
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state!.query(
      "SELECT to_jsonb(a.name) FROM public.flows f JOIN public.accounts a ON a.id=f.account_id;",
    ),
  ).toBe("Cash");
});

test("nested category creation preserves its pending editor and selects the committed category", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await add(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("New expense category");
  await choose(page, commonEn.gridAccount, "Checking");
  await form(page)
    .getByRole("button", { name: commonEn.gridCategory, exact: true })
    .click();
  await selection(page)
    .getByRole("button", { name: commonEn.selectionAddNew, exact: true })
    .click();
  const nested = page.locator("ion-modal.category-form-dialog.show-modal");
  await nested
    .getByRole("textbox", { name: commonEn.categoryName, exact: true })
    .fill("Household");
  state!.holdNext("fn_category_mutate");
  await nested
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect.poll(state!.waiting).toBe(true);
  await expect(nested).toBeVisible();
  await expect(form(page)).toHaveCount(1);
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  state!.release();
  await expect(nested).toHaveCount(0);
  await selection(page)
    .getByRole("button", { name: /Household/ })
    .click();
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state!.query(
      "SELECT jsonb_build_object('name',c.name,'type',c.type) FROM public.flows f JOIN public.categories c ON c.id=f.category_id;",
    ),
  ).toEqual({ name: "Household", type: "expense" });
});

test("Spanish calendar labels and year-wheel cancellation preserve the original date and month", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "es");
  await add(page, "es");
  const button = form(page).getByRole("button", {
    name: commonEs.scheduleOnDate,
    exact: true,
  });
  const display = form(page)
    .locator("ion-datetime-button")
    .first()
    .locator('[slot="date-target"]');
  const original = await display.innerText();
  await button.click();
  await expect(
    calendar(page).getByRole("button", {
      name: commonEs.datePickerNextMonth,
      exact: true,
    }),
  ).toBeVisible();
  const toggle = calendar(page).getByRole("button", {
    name: commonEs.datePickerShowYear,
    exact: true,
  });
  const month = await toggle.innerText();
  await toggle.click();
  const year = calendar(page).getByRole("slider", {
    name: commonEs.datePickerYear,
    exact: true,
  });
  const previous = await year.getAttribute("aria-valuetext");
  await year.focus();
  await page.keyboard.press("ArrowDown");
  await expect(year).not.toHaveAttribute("aria-valuetext", previous!);
  await expect(display).toHaveText(original);
  await page.keyboard.press("Escape");
  await expect(calendar(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await expect(
    calendar(page).getByRole("button", {
      name: commonEs.datePickerShowYear,
      exact: true,
    }),
  ).toHaveText(month);
  await expect(calendar(page).locator("ion-datetime")).not.toHaveClass(
    /month-year-picker-open/,
  );
  await expect(display).toHaveText(original);
  expect(commands()).toHaveLength(0);
});

async function editSeed(page: Page) {
  await page
    .getByTestId("flows-data-grid")
    .getByText("Synthetic flow", { exact: true })
    .dblclick();
  await expect(form(page)).toBeVisible();
}
async function otherFlowWrite(expectedVersion: number, name: string) {
  return state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({
      command: "flow.update",
      requestId: id(500 + expectedVersion),
      expectedVersion,
      budgetId: budget,
      flowId: id(50),
      patch: {
        name,
        accountId: id(31),
        categoryId: id(41),
        transferToAccountId: null,
        bankDescription: "Server bank hint",
        description: "Server notes",
        autoPay: true,
        showProgress: true,
        spansPeriod: false,
        schedules: [
          {
            id: id(60),
            amount: 900,
            timing: {
              kind: "one-time",
              oneTimeDate: "2024-03-01",
              endDate: null,
              startingPosition: 1,
            },
          },
        ],
      },
    })});COMMIT;`,
  );
}
test("two flow conflicts review the complete current aggregate and preserve the draft for explicit retries", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "en", true);
  await editSeed(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("My flow draft");
  await form(page)
    .getByRole("textbox", { name: commonEn.scheduleAmount, exact: true })
    .fill("2.00");
  await otherFlowWrite(1, "Other flow writer");
  await state!.query(
    `UPDATE public.accounts SET name='Current savings' WHERE id='${id(31)}';SELECT to_jsonb(true);`,
  );
  await saveFlow(page);
  const conflict = page.locator("ion-modal.version-conflict-dialog.show-modal");
  await expect(conflict).toContainText("Other flow writer");
  for (const value of [
    "Server bank hint",
    "Server notes",
    "Current savings",
    "Salary",
    commonEn.flowEnabled,
  ])
    await expect(conflict).toContainText(value);
  await expect(conflict.getByTestId("schedule-read-amount")).toHaveText(
    "$9.00",
  );
  await expect(conflict.getByTestId("schedule-read-start")).toHaveText(
    "3/1/24",
  );
  await otherFlowWrite(2, "Latest flow writer");
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict).toContainText("Latest flow writer");
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(
    commands().map((value) =>
      value.command === "flow.update" ? value.expectedVersion : null,
    ),
  ).toEqual([1, 2, 3]);
  expect(new Set(commands().map((value) => value.requestId)).size).toBe(3);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('name',f.name,'version',f.version,'account',f.account_id,'category',f.category_id,'amount',s.amount,'date',s.one_time_date,'id',s.id) FROM public.flows f JOIN public.schedules s ON s.flow_id=f.id;`,
    ),
  ).toEqual({
    name: "My flow draft",
    version: 4,
    account: id(30),
    category: id(40),
    amount: 200,
    date: "2024-02-29",
    id: id(60),
  });
});

test("live flow permission downgrade closes a conflict and permits a read-only view", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!, "en", true);
  await editSeed(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Unsaved draft");
  await otherFlowWrite(1, "Other flow writer");
  await saveFlow(page);
  await expect(
    page.locator("ion-modal.version-conflict-dialog.show-modal"),
  ).toBeVisible();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  await page
    .getByTestId("flows-data-grid")
    .getByText("Other flow writer", { exact: true })
    .dblclick();
  await expect(
    form(page).getByRole("textbox", { name: commonEn.flowName, exact: true }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  await expect(
    form(page).getByRole("button", {
      name: commonEn.scheduleRemove,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(form(page).getByTestId("schedule-read-amount")).toHaveText(
    "$9.00",
  );
  await expect(form(page).getByTestId("schedule-read-start")).toHaveText(
    "3/1/24",
  );
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.scheduleAmount,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});

test("removing an unused schedule stays in the draft and commits an empty aggregate without recreating a child", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "en", true);
  await editSeed(page);
  await form(page)
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  const confirmation = page.locator("ion-modal.show-modal").filter({
    has: page.getByRole("heading", {
      name: commonEn.scheduleRemove,
      exact: true,
    }),
  });
  await confirmation
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  await expect(form(page).locator("ion-accordion")).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(
    await state!.query("SELECT to_jsonb(count(*)) FROM public.schedules;"),
  ).toBe(1);
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state!.query("SELECT to_jsonb(count(*)) FROM public.schedules;"),
  ).toBe(0);
  await editSeed(page);
  await expect(form(page).locator("ion-accordion")).toHaveCount(0);
  expect(commands()[0]).toMatchObject({
    command: "flow.update",
    patch: { schedules: [] },
  });
});

for (const language of ["en", "es"] as const) {
  test(`${language} spending and range help opens by keyboard without changing the flow draft`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await add(page, language);
    for (const [field, help] of [
      [labels.flowShowProgress, labels.flowProgressHelp],
      [labels.flowSpansPeriod, labels.flowRangeHelp],
    ]) {
      const trigger = form(page).getByRole("button", {
        name: labels.fieldMoreInformation.replace("{{field}}", field!),
        exact: true,
      });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const modal = page.locator("ion-modal.show-modal").filter({
        has: page.getByRole("heading", { name: field!, exact: true }),
      });
      await expect(modal).toContainText(help!);
      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(form(page)).toBeVisible();
      await expect(trigger).toBeFocused();
    }
    expect(commands()).toHaveLength(0);
  });
}

test("sign-out retires a held flow conflict read and ignores its late result", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!, "en", true);
  await editSeed(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Unsaved private draft");
  await otherFlowWrite(1, "Other flow writer");
  state!.holdNext("fn_flows_read");
  await saveFlow(page);
  await expect.poll(state!.waiting).toBe(true);
  await expect(
    page.locator("ion-modal.version-conflict-dialog.show-modal"),
  ).toBeVisible();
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
    await expect(page.getByTestId("flows-data-grid")).toHaveCount(0);
    expect(commands()).toHaveLength(1);
  } finally {
    await second.close();
  }
});

test("one-time ranges require an end date and recurring end dates can be cleared without replacing the child", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await fillNew(page, "Range spending");
  await form(page)
    .locator('ion-toggle[aria-label="' + commonEn.flowSpansPeriod + '"]')
    .click();
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await form(page)
    .getByRole("button", { name: commonEn.scheduleEndDate, exact: true })
    .click();
  const month = calendar(page).locator(".calendar-month-year-toggle");
  const before = await month.innerText();
  await calendar(page)
    .getByRole("button", { name: commonEn.datePickerNextMonth, exact: true })
    .click();
  await expect(month).not.toHaveText(before);
  await calendar(page)
    .locator(
      '.calendar-month:not([aria-hidden="true"]) .calendar-day[data-day="1"]:not([disabled])',
    )
    .click();
  await expect(calendar(page)).toHaveCount(0);
  await expect(form(page).locator(".schedule-header")).toContainText(
    "$1.25 from",
  );
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  const child = z
    .strictObject({
      id: uuidSchema,
      start: dateOnlySchema,
      end: dateOnlySchema,
    })
    .parse(
      await state!.query(
        "SELECT jsonb_build_object('id',id,'start',one_time_date,'end',end_date) FROM public.schedules;",
      ),
    );
  expect(child.end >= child.start).toBe(true);
  await page
    .getByTestId("flows-data-grid")
    .getByText("Range spending", { exact: true })
    .dblclick();
  await form(page).locator('ion-segment-button[value="recurring"]').click();
  await selectOption(
    page,
    commonEn.scheduleOnDates,
    commonEn.scheduleLastDay,
    true,
  );
  await form(page)
    .getByRole("button", {
      name: commonEn.clearDate.replace("{{field}}", commonEn.scheduleEndDate),
      exact: true,
    })
    .click();
  await expect(form(page).locator(".schedule-header")).toContainText("12/year");
  await expect(
    form(page)
      .locator(".date-picker-container")
      .filter({
        has: page.getByRole("button", {
          name: commonEn.scheduleEndDate,
          exact: true,
        }),
      })
      .locator('[slot="date-target"]'),
  ).toHaveText(commonEn.scheduleNoEndDate);
  await saveFlow(page);
  await expect(form(page)).toHaveCount(0);
  const current = await state!.query(
    "SELECT jsonb_build_object('id',id,'end',end_date,'kind',kind,'version',version) FROM public.schedules;",
  );
  expect(current).toEqual({
    id: child.id,
    end: null,
    kind: "monthly",
    version: 2,
  });
});

test("flow column visibility survives reload while searches include current account and category names", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1024, height: 852 });
  await setup(page, origins.get(context)!, "en", true);
  const grid = page.getByTestId("flows-data-grid");
  await (
    await toolbarControl(page, commonEn.gridSettings, commonEn.moreOptions)
  ).click();
  const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await settings
    .getByRole("checkbox", { name: commonEn.flowAutoPay, exact: true })
    .click();
  await settings
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    grid.getByRole("columnheader", { name: commonEn.flowAutoPay, exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(grid).toContainText("Synthetic flow");
  await expect(
    grid.getByRole("columnheader", { name: commonEn.flowAutoPay, exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.search, exact: true })
    .click();
  const search = page.getByRole("searchbox", {
    name: commonEn.searchBar,
    exact: true,
  });
  for (const value of ["CHECKING", "food", "Synthetic"]) {
    await search.fill(value);
    await expect(grid).toContainText("Synthetic flow");
    await expect(
      page
        .getByRole("button", { name: commonEn.search, exact: true })
        .locator("ion-badge"),
    ).toHaveText("1");
  }
  await search.fill("absent");
  await expect(page.getByTestId("empty-flow-results")).toBeVisible();
  await search.fill("");
  await page
    .getByRole("button", { name: commonEn.goHome, exact: true })
    .click();
  await page
    .locator(".home-card")
    .getByRole("button", { name: commonEn.budgets, exact: true })
    .click();
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("columnheader", { name: commonEn.gridTheme, exact: true }),
  ).toBeVisible();
  expect(commands()).toHaveLength(0);
});

for (const language of ["en", "es"] as const) {
  test(`${language} enlarged mobile text keeps custom schedules and help controls within their content rows`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1024, height: 852 });
    await setup(page, origins.get(context)!, language);
    // Keep the established preference session while opening the real settings UI.
    await page.getByRole("button", { name: labels.menu, exact: true }).click();
    const menu = page.locator("ion-modal.main-menu-modal.show-modal");
    await menu
      .getByRole("button", { name: labels.preferences, exact: true })
      .click();
    await expect(menu).toHaveCount(0);
    const slider = page.getByRole("slider");
    await expect(slider).toBeVisible();
    await slider.click();
    await expect(page.locator(".app-settings-page")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    // The native range updates after the page's React save state settles.
    await expect(slider).toBeEnabled();
    await slider.focus();
    await expect(slider).toBeFocused();
    for (let step = 0; step < 10; step++) {
      await slider.press("ArrowRight");
      await expect(slider).toHaveAttribute(
        "aria-valuenow",
        String(Number((1 + (step + 1) * 0.05).toFixed(2))),
      );
      await expect(page.locator(".app-settings-page")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await expect(slider).toBeEnabled();
    }
    await expect(page.locator("html")).toHaveCSS("font-size", "24px");
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto(origins.get(context)! + `/budgets/${budget}/flows`);
    await add(page, language);
    await form(page)
      .getByRole("textbox", { name: labels.flowName, exact: true })
      .fill("Large text flow");
    await choose(page, labels.gridCategory, "Food");
    await choose(page, labels.gridAccount, "Checking");
    for (const field of [labels.flowShowProgress, labels.flowSpansPeriod]) {
      const help = form(page).getByRole("button", {
        name: labels.fieldMoreInformation.replace("{{field}}", field),
        exact: true,
      });
      const toggle = form(page).getByRole("switch", {
        name: field,
        exact: true,
      });
      const helpBox = await help.boundingBox();
      const toggleBox = await toggle.boundingBox();
      expect(helpBox).not.toBeNull();
      expect(toggleBox).not.toBeNull();
      expect(helpBox!.x + helpBox!.width).toBeLessThanOrEqual(toggleBox!.x - 7);
      await help.click();
      const info = page.locator("ion-modal.show-modal").filter({
        has: page.locator(".field-info-content"),
      });
      await expect(info).toBeVisible();
      await info
        .getByRole("button", { name: labels.close, exact: true })
        .click();
      await expect(info).toHaveCount(0);
      await expect(toggle).not.toBeChecked();
    }
    await form(page).locator('ion-segment-button[value="recurring"]').click();
    await selectOption(
      page,
      labels.scheduleFrequency,
      labels.scheduleEvery,
      false,
      language,
    );
    await form(page)
      .getByRole("spinbutton", { name: labels.scheduleInterval, exact: true })
      .fill("2");
    await selectOption(
      page,
      labels.schedulePeriod,
      labels.scheduleWeeks_other,
      false,
      language,
    );
    await selectOption(
      page,
      labels.scheduleOnDays,
      labels.scheduleFri,
      true,
      language,
    );
    await expect(
      form(page).getByRole("button", { name: labels.save, exact: true }),
    ).toBeEnabled();
    const positions = await form(page)
      .locator("ion-input, ion-select, ion-datetime-button, .field-info-button")
      .evaluateAll((nodes) =>
        nodes
          .map((node) => {
            const r = node.getBoundingClientRect(),
              item = node.closest("ion-item")!;
            const owner = item
              .shadowRoot!.querySelector(".item-inner")!
              .getBoundingClientRect();
            return {
              kind: node.tagName,
              left: r.left,
              right: r.right,
              width: r.width,
              ownerLeft: owner.left,
              ownerRight: owner.right,
            };
          })
          .filter((row) => row.width > 0),
      );
    expect(positions.length).toBeGreaterThan(8);
    for (const row of positions) {
      expect(row.left, JSON.stringify(row)).toBeGreaterThanOrEqual(
        row.ownerLeft - 1,
      );
      expect(row.right, JSON.stringify(row)).toBeLessThanOrEqual(
        row.ownerRight + 1,
      );
    }
    await form(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(form(page)).toHaveCount(0);
    expect(
      await state!.query(
        "SELECT jsonb_build_object('kind',kind,'every',interval_every,'days',weekdays) FROM public.schedules;",
      ),
    ).toEqual({ kind: "weekly", every: 2, days: [6] });
  });
}

for (const language of ["en", "es"] as const) {
  test(`${language} schedule field errors block writes and describe the exact controls until corrected`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 852 });
    await setup(page, origins.get(context)!, language);
    await add(page, language);
    await form(page)
      .getByRole("textbox", { name: labels.flowName, exact: true })
      .fill("Validated schedule");
    await choose(page, labels.gridCategory, "Food");
    await choose(page, labels.gridAccount, "Checking");
    const save = form(page).getByRole("button", {
      name: labels.save,
      exact: true,
    });
    const amount = form(page).getByRole("textbox", {
      name: labels.scheduleAmount,
      exact: true,
    });
    await amount.fill("-1");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(amount).toHaveAccessibleDescription(
      labels.scheduleAmountNonnegative,
    );
    await expect(save).toBeDisabled();
    await amount.fill(language === "en" ? "1.25" : "1,25");
    await expect(amount).toHaveAttribute("aria-invalid", "false");
    await form(page).locator('ion-segment-button[value="recurring"]').click();
    const days = form(page).getByRole("button", {
      name: new RegExp("^" + labels.scheduleOnDates + "(?:,|$)"),
    });
    await expect(days).toHaveAttribute("aria-invalid", "true");
    await expect(days).toHaveAccessibleDescription(
      labels.scheduleDatesRequired,
    );
    await expect(save).toBeDisabled();
    const position = form(page).getByRole("spinbutton", {
      name: labels.scheduleFirstPayment,
      exact: true,
    });
    await position.fill("0");
    await expect(position).toHaveAttribute("aria-invalid", "true");
    await expect(position).toHaveAccessibleDescription(
      labels.schedulePositionInvalid,
    );
    await position.fill("2");
    await expect(position).toHaveAttribute("aria-invalid", "false");
    await selectOption(
      page,
      labels.scheduleOnDates,
      labels.scheduleLastDay,
      true,
      language,
    );
    await expect(days).not.toHaveAttribute("aria-invalid", "true");
    await selectOption(
      page,
      labels.scheduleFrequency,
      labels.scheduleEvery,
      false,
      language,
    );
    const interval = form(page).getByRole("spinbutton", {
      name: labels.scheduleInterval,
      exact: true,
    });
    await interval.fill("10001");
    await expect(interval).toHaveAttribute("aria-invalid", "true");
    await expect(interval).toHaveAccessibleDescription(
      labels.scheduleIntervalInvalid,
    );
    await expect(save).toBeDisabled();
    expect(commands()).toHaveLength(0);
    expect(
      await state!.query("SELECT to_jsonb(count(*)) FROM public.flows;"),
    ).toBe(0);
    await interval.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("invalid-interval.png") });
    await interval.fill("2");
    await expect(interval).toHaveAttribute("aria-invalid", "false");
    await expect(form(page).getByRole("alert")).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(form(page)).toHaveCount(0);
    expect(
      await state!.query(
        "SELECT jsonb_build_object('amount',amount,'kind',kind,'interval',interval_every,'days',month_days,'position',starting_position) FROM public.schedules;",
      ),
    ).toEqual({
      amount: 125,
      kind: "monthly",
      interval: 2,
      days: [32],
      position: 2,
    });
  });

  test(`${language} schedule date errors identify required ends, mismatched starts and invalid end order`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await add(page, language);
    await form(page)
      .getByRole("textbox", { name: labels.flowName, exact: true })
      .fill("Date validation");
    await choose(page, labels.gridCategory, "Food");
    await choose(page, labels.gridAccount, "Checking");
    await form(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "1.25" : "1,25");
    await form(page)
      .getByRole("switch", { name: labels.flowSpansPeriod, exact: true })
      .click();
    const save = form(page).getByRole("button", {
      name: labels.save,
      exact: true,
    });
    const end = form(page).getByRole("button", {
      name: labels.scheduleEndDate,
      exact: true,
    });
    await expect(end).toHaveAttribute("aria-invalid", "true");
    await expect(end).toHaveAccessibleDescription(labels.scheduleEndRequired);
    await expect(save).toBeDisabled();
    await form(page).locator('ion-segment-button[value="recurring"]').click();
    await selectOption(
      page,
      labels.scheduleOnDates,
      labels.scheduleLastDay,
      true,
      language,
    );
    const start = form(page).getByRole("button", {
      name: labels.scheduleStartDate,
      exact: true,
    });
    // A click during the opening animation can scroll to the next month.
    const currentDays = () =>
      page.locator(
        'ion-modal.date-picker-calendar.show-modal[data-synthetic-presented="true"] .calendar-month:not([aria-hidden="true"]) .calendar-day[data-day]:not([disabled])',
      );
    await start.click();
    await currentDays().filter({ hasText: /^1$/ }).click();
    await expect(calendar(page)).toHaveCount(0);
    await expect(start).toHaveAttribute("aria-invalid", "true");
    await expect(start).toHaveAccessibleDescription(
      labels.scheduleStartSelection,
    );
    await expect(save).toBeDisabled();
    await start.click();
    await currentDays().last().click();
    await expect(calendar(page)).toHaveCount(0);
    await expect(start).toHaveAttribute("aria-invalid", "false");
    await end.click();
    await currentDays().filter({ hasText: /^1$/ }).click();
    await expect(calendar(page)).toHaveCount(0);
    await expect(end).toHaveAttribute("aria-invalid", "true");
    await expect(end).toHaveAccessibleDescription(labels.scheduleEndAfterStart);
    await end.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("invalid-end-date.png") });
    await expect(save).toBeDisabled();
    expect(commands()).toHaveLength(0);
    await end.click();
    const month = calendar(page).locator(".calendar-month-year-toggle");
    const prior = await month.innerText();
    await calendar(page)
      .getByRole("button", { name: labels.datePickerNextMonth, exact: true })
      .click();
    await expect(month).not.toHaveText(prior);
    await currentDays().filter({ hasText: /^1$/ }).click();
    await expect(calendar(page)).toHaveCount(0);
    await expect(end).toHaveAttribute("aria-invalid", "false");
    await expect(form(page).getByRole("alert")).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(form(page)).toHaveCount(0);
    expect(
      await state!.query(
        "SELECT jsonb_build_object('amount',amount,'ordered',end_date>start_date,'last',start_date=(date_trunc('month',start_date)+interval '1 month - 1 day')::date,'days',month_days) FROM public.schedules;",
      ),
    ).toEqual({ amount: 125, ordered: true, last: true, days: [32] });
  });
}
