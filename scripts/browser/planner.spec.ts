import {
  bootstrapSchema,
  hostedPreferenceScope,
  preferenceKey,
  preferencesSchema,
} from "../../packages/core/src/index.js";
import { plannerFieldSchema } from "../../packages/core/src/planner-preferences.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id } from "../tests/mutation-fixture.js";

// Browser-only globals used inside page.evaluate; this runner compiles with Node libs.
declare const window: Pick<EventTarget, "dispatchEvent">;
declare const PageTransitionEvent: {
  new (type: string, init: { persisted: boolean }): Event;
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
const grid = (page: Page) => page.locator(".planner-grid");
async function seed(language: "en" | "es") {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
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
    SELECT to_jsonb(true);`);
}
async function action(
  page: Page,
  name: string,
  labels: typeof commonEn | typeof commonEs,
) {
  await (await toolbarControl(page, name, labels.moreOptions)).click();
}
async function savedPreferences(page: Page) {
  const value = await page.evaluate(
    () =>
      Object.entries(localStorage).find(([key]) =>
        key.startsWith("preferences:v1:"),
      )?.[1],
  );
  return value ? preferencesSchema.parse(JSON.parse(value)) : undefined;
}
async function savedPlannerGrid(page: Page) {
  const value = (await savedPreferences(page))?.plannerPreferences;
  return value && "grid" in value ? value.grid : undefined;
}

for (const language of ["en", "es"] as const) {
  test(`${language} Planner saves layout, measured widths, grouping and calendar choices across reload`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(language);
    await state!.connect(
      page,
      origins.get(context)!,
      `/budgets/${budget}/planner`,
    );
    await expect(grid(page)).toContainText("Groceries");
    await action(page, labels.gridSettings, labels);
    const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
    await modal
      .getByRole("checkbox", { name: labels.categoryTypeField, exact: true })
      .click();
    await modal
      .getByRole("radio", { name: labels.gridFixedColumns, exact: true })
      .click();
    await expect
      .poll(async () => (await savedPlannerGrid(page))?.autoSizedOnce)
      .toBe(true);
    await modal.locator('ion-segment-button[value="headers"]').click();
    await expect(
      modal.getByRole("tab", { name: labels.plannerRowHeaders, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await modal.getByText(labels.plannerHeader_week, { exact: true }).click();
    await expect
      .poll(async () => (await savedPreferences(page))?.plannerHeaderType)
      .toBe(2);
    await page.screenshot({
      path: testInfo.outputPath("saved-planner-header-settings.png"),
      fullPage: true,
    });
    await modal
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(modal).toHaveCount(0);
    const header = grid(page).locator('.ag-header-cell[col-id="name"]');
    const resizeHandle = header.locator(".ag-header-cell-resize");
    await resizeHandle.hover();
    const before = await header.boundingBox();
    const grip = await resizeHandle.boundingBox();
    if (!before || !grip)
      throw new Error("Visible Planner resize handle required");
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      grip.x + grip.width / 2 + 70,
      grip.y + grip.height / 2,
      { steps: 12 },
    );
    await page.mouse.up();
    await expect
      .poll(async () => Math.round((await header.boundingBox())!.width))
      .toBe(Math.round(before.width + 70));
    await expect
      .poll(
        async () =>
          (await savedPlannerGrid(page))?.columns.find(
            (column) => column.kind === "field" && column.field === "name",
          )?.width,
      )
      .toBe(Math.round(before.width + 70));
    await action(
      page,
      labels.plannerForecastYears_one.replace("{{count}}", "1"),
      labels,
    );
    await page
      .locator("ion-modal.show-modal")
      .getByText(labels.plannerForecastYears_other.replace("{{count}}", "3"), {
        exact: true,
      })
      .click();
    await action(page, labels.plannerCalendarView, labels);
    await expect(page.locator(".planner-calendar")).toBeVisible();
    await page.locator(".planner-calendar-title").click();
    await page
      .locator("ion-modal.show-modal")
      .getByText(labels.plannerAllEvents, { exact: true })
      .click();
    await page.reload();
    await expect(page.locator(".planner-calendar")).toBeVisible();
    expect(await savedPreferences(page)).toMatchObject({
      plannerHeaderType: 2,
      maxEventsPerDay: null,
      plannerPreferences: {
        version: 1,
        viewMode: "calendar",
        forecastYears: 3,
      },
    });
    await action(page, labels.plannerGridView, labels);
    await expect(header).toBeVisible();
    await expect(
      grid(page).locator('.ag-header-cell[col-id="type"]'),
    ).toHaveCount(0);
    await expect
      .poll(async () => Math.round((await header.boundingBox())!.width))
      .toBe(Math.round(before.width + 70));
    await page.reload();
    await expect(header).toBeVisible();
    await expect
      .poll(async () => Math.round((await header.boundingBox())!.width))
      .toBe(Math.round(before.width + 70));
    expect(
      await state!.query(
        `SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts WHERE budget_id='${budget}';`,
      ),
    ).toEqual([10000, 5000]);
  });
}

test("Planner saves recover from unavailable storage without applying failed choices", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed("en");
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  const original = await page.evaluateHandle(() => Storage.prototype.setItem);
  const fail = () =>
    page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("preferences:v1:"))
          throw new DOMException(
            "Synthetic unavailable storage",
            "QuotaExceededError",
          );
        write.call(this, key, value);
      };
    });
  await fail();
  await action(page, commonEn.gridSettings, commonEn);
  const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
  const checkbox = modal.getByRole("checkbox", {
    name: commonEn.categoryTypeField,
    exact: true,
  });
  await checkbox.click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(checkbox).toBeChecked();
  await page.evaluate((write) => {
    Storage.prototype.setItem = write;
  }, original);
  await modal
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(checkbox).not.toBeChecked();
  await expect(modal.getByRole("alert")).toHaveCount(0);
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await action(page, commonEn.plannerCalendarView, commonEn);
  await expect(page.locator(".planner-calendar")).toBeVisible();
  await fail();
  await page.locator(".planner-calendar-title").click();
  const calendar = page.locator("ion-modal.show-modal");
  const limit = calendar.getByText(
    commonEn.plannerEventsPerDay_other.replace("{{count}}", "3"),
    { exact: true },
  );
  await limit.click();
  await expect(calendar.getByRole("alert")).toBeVisible();
  expect((await savedPreferences(page))?.maxEventsPerDay).toBeUndefined();
  await page.evaluate((write) => {
    Storage.prototype.setItem = write;
  }, original);
  await original.dispose();
  await calendar
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(calendar.getByRole("alert")).toHaveCount(0);
  expect((await savedPreferences(page))?.maxEventsPerDay).toBe(3);
  await calendar
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await page.reload();
  await expect(page.locator(".planner-calendar")).toBeVisible();
  expect(await savedPreferences(page)).toMatchObject({
    maxEventsPerDay: 3,
    plannerPreferences: { viewMode: "calendar" },
  });
});

test("Planner retains foreign and historical column facts through edits and reset without reactivating a matching live account", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed("en");
  const bootstrap = bootstrapSchema.parse(
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_session_bootstrap();COMMIT;`,
    ),
  );
  if (bootstrap.state !== "ready")
    throw new Error("Expected synthetic ready session");
  const key = preferenceKey(
    hostedPreferenceScope(browserConnection.projectReference, {
      connectionId: browserConnection.id,
      generation: 1,
      mode: "hosted",
      instanceId: bootstrap.instanceId,
      userId: bootstrap.user.id,
    }),
  );
  const foreign = {
    kind: "account",
    budgetId: id(9000),
    accountId: id(30),
    hidden: null,
    width: 182.5,
    flex: 2.25,
    pinned: "right",
    sort: "desc",
    sortIndex: 7,
  };
  const historical = {
    kind: "historical-account",
    budgetId: budget,
    accountId: id(31),
    hidden: false,
    width: 188.75,
    flex: null,
    pinned: null,
    sort: null,
    sortIndex: null,
  };
  const value = {
    language: "en",
    formatLocale: "en-US",
    theme: "system",
    plannerPreferences: {
      version: 1,
      viewMode: "grid",
      forecastYears: 4,
      grid: {
        sizingMode: "flex",
        autoSizedOnce: true,
        columns: [
          foreign,
          ...plannerFieldSchema.options.map((field) => ({
            kind: "field",
            field,
            hidden: false,
          })),
          {
            kind: "account",
            budgetId: budget,
            accountId: id(30),
            hidden: null,
            width: 177.25,
            flex: null,
          },
          historical,
        ],
      },
    },
  };
  await page.addInitScript(
    ({ key, value }) => {
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, JSON.stringify(value));
    },
    { key, value },
  );
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  await expect(
    grid(page).locator(`.ag-header-cell[col-id="account:${budget}:${id(31)}"]`),
  ).toHaveCount(0);
  await expect(
    grid(page).locator(`.ag-header-cell[col-id="account:${budget}:${id(30)}"]`),
  ).toHaveCount(1);
  await action(page, commonEn.gridSettings, commonEn);
  const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await modal
    .getByRole("checkbox", { name: commonEn.categoryTypeField, exact: true })
    .click();
  expect((await savedPlannerGrid(page))?.columns).toEqual(
    expect.arrayContaining([foreign, historical]),
  );
  await modal.getByText(commonEn.gridReset, { exact: true }).click();
  await expect(
    modal.getByRole("checkbox", {
      name: commonEn.categoryTypeField,
      exact: true,
    }),
  ).toBeChecked();
  expect((await savedPlannerGrid(page))?.columns).toEqual(
    expect.arrayContaining([foreign, historical]),
  );
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await page.reload();
  await expect(grid(page)).toContainText("Groceries");
  await expect(
    grid(page).locator(`.ag-header-cell[col-id="account:${budget}:${id(31)}"]`),
  ).toHaveCount(0);
  expect((await savedPlannerGrid(page))?.columns).toEqual(
    expect.arrayContaining([foreign, historical]),
  );
});
for (const language of ["en", "es"] as const) {
  test(`${language} Planner uses complete SQL data for search, balances and calendar selection`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(language);
    await state!.connect(
      page,
      origins.get(context)!,
      `/budgets/${budget}/planner`,
    );
    const groceries = grid(page).locator(`[row-id="${id(61)}:1"]`);
    await expect(groceries).toContainText("Groceries");
    await expect(
      groceries.locator(`[col-id="account:${budget}:${id(30)}"]`),
    ).toContainText(language === "en" ? "$117.50" : "117,50");
    const transfer = grid(page).locator(`[row-id="${id(62)}:1"]`);
    await expect(
      transfer.locator(`[col-id="account:${budget}:${id(30)}"]`),
    ).toContainText(language === "en" ? "$112.50" : "112,50");
    await expect(
      transfer.locator(`[col-id="account:${budget}:${id(31)}"]`),
    ).toContainText(language === "en" ? "$55.00" : "55,00");
    expect(
      state!.requests.filter(
        (request) => request.name === "fn_budget_occurrences_read",
      ).length,
    ).toBeGreaterThanOrEqual(6);
    await page
      .getByRole("button", { name: labels.search, exact: true })
      .click();
    const search = page.getByRole("searchbox", {
      name: labels.searchBar,
      exact: true,
    });
    await search.fill("Groceries");
    await expect(grid(page).locator(`[row-id="${id(60)}:1"]`)).toHaveCount(0);
    await expect(
      groceries.locator(`[col-id="account:${budget}:${id(30)}"]`),
    ).toContainText(language === "en" ? "$117.50" : "117,50");
    await search.fill("No matching synthetic occurrence");
    await expect(page.getByTestId("planner-empty")).toContainText(
      labels.plannerNoResults,
    );
    await search.fill("");
    await expect(transfer).toBeVisible();
    await groceries.getByText("Groceries", { exact: true }).click();
    await action(page, labels.plannerCalendarView, labels);
    await expect(page.locator(".planner-calendar")).toBeVisible();
    const selected = page.getByRole("button", {
      name: new RegExp(
        language === "en" ? "Select Groceries" : "Seleccionar Groceries",
      ),
    });
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(selected).toContainText(
      language === "en" ? "$12.50" : "12,50",
    );
    await selected.focus();
    await page.keyboard.press("Enter");
    await action(page, labels.plannerGridView, labels);
    await expect(groceries).toHaveAttribute("aria-selected", "true");
    const initialBalances = await state!.query(
      `SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts WHERE budget_id='${budget}';`,
    );
    expect(initialBalances).toEqual([10000, 5000]);
  });
}

test("calendar overflow uses the shared modal and keeps financial data unchanged", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await seed("en");
  for (let index = 0; index < 7; index++)
    await state!
      .query(`INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES ('${id(100 + index)}','${budget}','${id(30)}','${id(40)}','Synthetic extra ${index}',${10 + index});
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(200 + index)}','${budget}','${id(100 + index)}',100,'one-time','2026-11-09'); SELECT to_jsonb(true);`);
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  await action(page, commonEn.plannerCalendarView, commonEn);
  const more = page.locator(
    '.fc-daygrid-day[data-date="2026-11-09"] .fc-daygrid-more-link',
  );
  await expect(more).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  const modal = page.locator("ion-modal.show-modal");
  await expect(modal).toHaveCount(1);
  await expect(
    modal.getByRole("button", { name: /Select Synthetic extra/ }),
  ).toHaveCount(7);
  await modal.getByRole("button", { name: /Select Synthetic extra 6/ }).click();
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator(".fc-popover")).toHaveCount(0);
  expect(
    await state!.query(
      `SELECT jsonb_agg(balance ORDER BY sort_order) FROM public.accounts WHERE budget_id='${budget}';`,
    ),
  ).toEqual([10000, 5000]);
});

for (const [stage, destination] of [
  "accounts",
  "categories",
  "flows",
  "planner",
].entries()) {
  test(`Open Budget routes to ${destination} from coherent first-empty prerequisites`, async ({
    page,
    context,
  }) => {
    const language = stage % 2 === 0 ? "en" : "es";
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: stage % 2 === 0 ? 393 : 1280,
      height: 900,
    });
    await seed(language);
    if (stage < 3)
      await state!.query(
        `DELETE FROM public.flows WHERE budget_id='${budget}'; SELECT to_jsonb(true);`,
      );
    if (stage < 2)
      await state!.query(
        `DELETE FROM public.categories WHERE budget_id='${budget}'; SELECT to_jsonb(true);`,
      );
    if (stage < 1)
      await state!.query(
        `DELETE FROM public.accounts WHERE budget_id='${budget}'; SELECT to_jsonb(true);`,
      );
    await state!.connect(page, origins.get(context)!);
    const name = page.getByRole("button", {
      name: "Synthetic original",
      exact: true,
    });
    if (stage === 3) await name.dblclick();
    else {
      await name.click();
      await action(page, labels.openBudget, labels);
    }
    await expect(page).toHaveURL(
      new RegExp(`/budgets/${budget}/${destination}$`),
    );
    await expect(
      page
        .locator(
          "ion-page:not(.ion-page-hidden), .ion-page:not(.ion-page-hidden)",
        )
        .first(),
    ).toBeVisible();
    if (destination === "planner")
      await expect(grid(page)).toContainText("Groceries");
    else
      await expect(
        page.locator(
          `.${destination === "flows" ? "accounts" : destination}-page-layout`,
        ),
      ).toBeVisible();
    expect(
      state!.requests.some(
        (request) => request.name === "fn_budget_navigation_mutate",
      ),
    ).toBe(true);
    // Reload exercises the committed destination independently of the temporary opening route.
    await page.reload();
    await expect(page).toHaveURL(
      new RegExp(`/budgets/${budget}/${destination}$`),
    );
    if (destination === "planner")
      await expect(grid(page)).toContainText("Groceries");
    else
      await expect(
        page.locator(
          `.${destination === "flows" ? "accounts" : destination}-page-layout`,
        ),
      ).toBeVisible();
  });
}

test("calendar period and day view survive grid remount without changing today", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed("en");
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  await action(page, commonEn.plannerCalendarView, commonEn);
  await expect(page.locator(".fc-day-today")).toHaveAttribute(
    "data-date",
    "2026-11-07",
  );
  await action(page, commonEn.plannerNext, commonEn);
  await expect(page.locator(".fc-day-today")).toHaveCount(0);
  const title = await page.locator(".planner-calendar-title").textContent();
  await action(page, commonEn.plannerGridView, commonEn);
  await action(page, commonEn.plannerCalendarView, commonEn);
  await expect(page.locator(".planner-calendar-title")).toHaveText(title!);
  await expect(page.locator(".fc-day-today")).toHaveCount(0);
  await action(page, commonEn.plannerToday, commonEn);
  await expect(page.locator(".fc-day-today")).toHaveAttribute(
    "data-date",
    "2026-11-07",
  );
  await page.locator(".planner-calendar-title").click();
  await page
    .locator("ion-modal.show-modal")
    .getByRole("button", { name: commonEn.plannerView_dayGridDay, exact: true })
    .click();
  await expect(page.locator(".fc-dayGridDay-view")).toBeVisible();
  await action(page, commonEn.plannerNext, commonEn);
  await expect(page.locator(".fc-daygrid-day")).toHaveAttribute(
    "data-date",
    "2026-11-08",
  );
  await action(page, commonEn.plannerGridView, commonEn);
  await action(page, commonEn.plannerCalendarView, commonEn);
  await expect(page.locator(".fc-dayGridDay-view")).toBeVisible();
  await expect(page.locator(".fc-daygrid-day")).toHaveAttribute(
    "data-date",
    "2026-11-08",
  );
  await expect(page.locator(".fc-day-today")).toHaveCount(0);
});

for (const language of ["en", "es"] as const) {
  test(`${language} Planner retains partial amounts and moved dates, and account-header edits refresh projections`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1440, height: 900 });
    await seed(language);
    await state!
      .query(`UPDATE public.flows SET show_progress=true WHERE id='${id(51)}';
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES('${id(300)}','${budget}','${id(51)}','${id(61)}','${id(61)}',1,'2026-11-09',500,'manual','applied');
      INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES('${id(301)}','${budget}','${id(51)}','${id(61)}',1,'{"payOnDate":"2026-11-11"}'); SELECT to_jsonb(true);`);
    await state!.connect(
      page,
      origins.get(context)!,
      `/budgets/${budget}/planner`,
    );
    const row = grid(page).locator(`[row-id="${id(61)}:1"]`);
    const expected = language === "en" ? "$7.50" : "7,50";
    await expect(row.locator('[col-id="amount"]')).toContainText(expected);
    await expect(row.locator(".planner-original-amount")).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(row.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    await expect(row.locator(".planner-original-date")).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(row.locator('[col-id="due"]')).toContainText("11");
    await grid(page)
      .getByRole("button", {
        name: labels.plannerOpenAccount.replace("{{name}}", "Checking"),
        exact: true,
      })
      .click();
    const modal = page.locator("ion-modal.account-form-dialog.show-modal");
    await expect(modal).toBeVisible();
    await modal
      .getByRole("textbox", { name: labels.accountBalance, exact: true })
      .fill(language === "en" ? "$200.00" : "200,00");
    await modal.getByRole("button", { name: labels.save, exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(
      row.locator(`[col-id="account:${budget}:${id(30)}"]`),
    ).toContainText(language === "en" ? "$217.50" : "217,50");
    expect(
      await state!.query(
        `SELECT to_jsonb(balance) FROM public.accounts WHERE id='${id(30)}';`,
      ),
    ).toBe(20000);
    await action(page, labels.plannerCalendarView, labels);
    await expect(
      page
        .locator('.fc-daygrid-day[data-date="2026-11-11"]')
        .getByRole("button", { name: /Groceries/ }),
    ).toContainText(expected);
  });

  test(`${language} Planner date picker browses wheels, cancels and commits only a selected day`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 852 });
    await seed(language);
    await state!.connect(
      page,
      origins.get(context)!,
      `/budgets/${budget}/planner`,
    );
    await expect(grid(page)).toContainText("Groceries");
    await action(page, labels.plannerCalendarView, labels);
    await page.locator(".planner-calendar-title").click();
    const options = page.locator("ion-modal.show-modal").filter({
      has: page.getByRole("heading", {
        name: labels.plannerCalendarOptions,
        exact: true,
      }),
    });
    const button = options.getByRole("button", {
      name: labels.plannerGoToDate,
      exact: true,
    });
    const display = options.locator('ion-datetime-button [slot="date-target"]');
    const original = await display.innerText();
    const calendar = page.locator("ion-modal.date-picker-calendar.show-modal");
    const open = async () => {
      const host = options.locator(".date-picker-container ion-modal");
      await host.evaluate((element) =>
        element.addEventListener(
          "ionModalDidPresent",
          () => element.setAttribute("data-test-presented", "true"),
          { once: true },
        ),
      );
      await button.click();
      await expect(calendar).toHaveAttribute("data-test-presented", "true");
      await expect(calendar.locator("ion-datetime")).toHaveClass(
        /datetime-ready/,
      );
    };
    await open();
    const toggle = calendar.locator(".calendar-month-year-toggle");
    const month = await toggle.innerText();
    await toggle.click();
    const wheel = calendar.getByRole("slider", {
      name: labels.datePickerYear,
      exact: true,
    });
    const year = await wheel.getAttribute("aria-valuetext");
    await wheel.focus();
    await page.keyboard.press("ArrowDown");
    await expect(wheel).not.toHaveAttribute("aria-valuetext", year!);
    await expect(calendar).toBeVisible();
    await expect(display).toHaveText(original);
    await page.keyboard.press("Escape");
    await expect(calendar).toHaveCount(0);
    await expect(options).toBeVisible();
    await expect(display).toHaveText(original);
    await expect(button).toBeFocused();
    await open();
    await expect(toggle).toHaveText(month);
    await calendar
      .locator(
        '.calendar-month:not([aria-hidden="true"]) .calendar-day[data-year="2026"][data-month="11"][data-day="19"]:not([disabled])',
      )
      .click();
    await expect(calendar).toHaveCount(0);
    await expect(options).toBeVisible();
    await expect(display).not.toHaveText(original);
    await options
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(page.locator(".fc-day-today")).toHaveAttribute(
      "data-date",
      "2026-11-07",
    );
    expect(
      state!.requests.filter(
        (request) =>
          request.name === "fn_account_mutate" ||
          request.name === "fn_flow_mutate",
      ),
    ).toHaveLength(0);
  });
}

test("Planner retains a labeled stale snapshot after a failed read, retries, and clears revoked access", async ({
  page,
  context,
}) => {
  await seed("en");
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  state!.loseNext("fn_budget_occurrences_read", 2);
  await action(page, commonEn.plannerRefresh, commonEn);
  await expect(page.getByRole("alert")).toContainText(commonEn.plannerStale);
  await expect(grid(page)).toContainText("Groceries");
  await page
    .getByRole("alert")
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(grid(page)).toContainText("Groceries");
  await state!.query(
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(grid(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: commonEn.backToBudgets, exact: true }),
  ).toBeVisible();
});

test("Planner cancels a hidden page lifetime and reopens the remembered budget on restoration", async ({
  page,
  context,
}) => {
  await seed("en");
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  const pages = state!.requests.filter(
    (request) => request.name === "fn_budget_occurrences_read",
  ).length;
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    ),
  );
  await expect(grid(page)).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    ),
  );
  await expect(grid(page)).toContainText("Groceries");
  expect(
    state!.requests.filter(
      (request) => request.name === "fn_budget_occurrences_read",
    ).length,
  ).toBeGreaterThanOrEqual(pages + 6);
  expect(
    state!.requests.filter(
      (request) =>
        request.name === "fn_account_mutate" ||
        request.name === "fn_flow_mutate",
    ),
  ).toHaveLength(0);
});

test("enlarged Spanish financial tabs keep complete labels and keyboard navigation", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 393, height: 900 });
  await seed("es");
  const bootstrap = bootstrapSchema.parse(
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_session_bootstrap();COMMIT;`,
    ),
  );
  if (bootstrap.state !== "ready")
    throw new Error("Expected synthetic ready bootstrap");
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
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/planner`,
  );
  await expect(grid(page)).toContainText("Groceries");
  const labels = page.locator("ion-segment:visible ion-label");
  await expect(labels).toHaveText([
    commonEs.accounts,
    commonEs.categories,
    commonEs.flows,
    commonEs.planner,
  ]);
  for (const label of await labels.all()) {
    await expect
      .poll(() =>
        label.evaluate((element) => element.scrollWidth <= element.clientWidth),
      )
      .toBe(true);
  }
  for (const width of [393, 1024, 393]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const box = await page
          .locator('ion-segment:visible ion-segment-button[value="planner"]')
          .boundingBox();
        return box !== null && box.x >= 0 && box.x + box.width <= width + 1;
      })
      .toBe(true);
  }
  const categories = page.getByRole("tab", {
    name: commonEs.categories,
    exact: true,
  });
  await categories.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/budgets/${budget}/categories$`));
  // The URL changes before Ionic replaces the outgoing financial page.
  await expect(
    page.getByRole("treeitem", { name: "Food", exact: true }),
  ).toBeVisible();
  await expect(categories).toHaveAttribute("aria-selected", "true");
  const planner = page.getByRole("tab", {
    name: commonEs.planner,
    exact: true,
  });
  await expect(planner).toHaveAttribute("aria-selected", "false");
  await planner.focus();
  await expect(planner).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/budgets/${budget}/planner$`));
  await expect(grid(page)).toContainText("Groceries");
  await action(page, commonEs.gridSettings, commonEs);
  const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
  const settingsLabels = settings.locator("ion-segment-button ion-label");
  await expect(settingsLabels).toHaveText([
    commonEs.gridColumnsTab,
    commonEs.plannerRowHeaders,
  ]);
  for (const label of await settingsLabels.all())
    await expect
      .poll(() =>
        label.evaluate((element) => element.scrollWidth <= element.clientWidth),
      )
      .toBe(true);
  await settings.locator('ion-segment-button[value="headers"]').click();
  await expect(
    settings.getByText(commonEs.plannerHeader_week, { exact: true }),
  ).toBeVisible();
});
