import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferencesSchema } from "../../packages/core/src/index.js";
import { budget, id } from "../tests/mutation-fixture.js";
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
let pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await fixedCalendarClock(page, new Date("2026-11-07T12:00:00.000Z"));
  await page.setViewportSize({ width: 1440, height: 900 });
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
type Labels = typeof commonEn | typeof commonEs;
const modal = (page: Page) => page.locator("ion-modal.show-modal");
const total = (page: Page) => page.locator(".report-balance-total");
const lines = (page: Page) => page.locator("path.report-balance-series");
const chart = (page: Page) =>
  page.locator('.report-balance-chart svg[role="img"]');
async function action(page: Page, name: string, labels: Labels = commonEn) {
  await (await toolbarControl(page, name, labels.moreOptions)).click();
}
async function close(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}
async function period(page: Page, label: string, labels: Labels = commonEn) {
  await page
    .getByRole("button", { name: labels.reportChangePeriod, exact: true })
    .click();
  await modal(page).getByText(label, { exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}
async function preferences(page: Page) {
  const value = await page.evaluate(
    () =>
      Object.entries(localStorage).find(([key]) =>
        key.startsWith("preferences:v1:"),
      )?.[1],
  );
  const saved = value
    ? preferencesSchema.parse(JSON.parse(value)).chartPreferences
    : undefined;
  return saved && "version" in saved ? saved : undefined;
}
async function failPreferencesOnce(page: Page) {
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let fail = true;
    prototype.setItem = function (key, value) {
      if (fail && key.startsWith("preferences:v1:")) {
        fail = false;
        throw new Error("Synthetic report preferences unavailable");
      }
      return original.call(this, key, value);
    };
  });
}
async function seed(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES
    ${Array.from({ length: 6 }, (_, i) => `('${id(30 + i)}','${budget}','Account ${i + 1}','checking',10000,${i + 1})`).join(",")};
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES
    ('${id(40)}','${budget}','Food','expense',1),('${id(42)}','${budget}','Transfers','transfer',2);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,transfer_to_account_id,name,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(40)}',NULL,'Prior expense',1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}',NULL,'Groceries',2),
    ('${id(52)}','${budget}','${id(30)}','${id(42)}','${id(31)}','Savings transfer',3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',2000,'one-time','2026-10-01'),
    ('${id(61)}','${budget}','${id(51)}',1500,'one-time','2026-11-10'),
    ('${id(62)}','${budget}','${id(52)}',3000,'one-time','2026-11-09');
    SELECT to_jsonb(true);`);
}

for (const language of ["en", "es"] as const) {
  test(`${language} balances retain six accounts, carried periods, transfers, committed edits and saved visibility`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    const amount = (en: string, es: string) => (language === "en" ? en : es);
    await seed(language);
    await state!.connect(
      page,
      origins.get(context)!,
      `/budgets/${budget}/reports`,
    );
    await expect(lines(page)).toHaveCount(7);
    await period(page, labels.reportPeriod_monthly, labels);
    await expect(
      page.getByRole("button", {
        name: labels.reportChangePeriod,
        exact: true,
      }),
    ).toContainText(
      language === "en" ? "11/1/26 – 11/30/26" : "1/11/26 – 30/11/26",
    );
    await expect(total(page)).toContainText(amount("$580.00", "580,00"));
    await expect(total(page)).toContainText(amount("$565.00", "565,00"));
    const first = page
      .locator("details.report-balance-account")
      .filter({ has: page.locator("summary", { hasText: "Account 1" }) });
    const second = page
      .locator("details.report-balance-account")
      .filter({ has: page.locator("summary", { hasText: "Account 2" }) });
    await first.locator("summary").click();
    await second.locator("summary").click();
    await expect(first).toContainText(
      labels.reportTransferTo.replace("{{name}}", "Account 2"),
    );
    await expect(second).toContainText(
      labels.reportTransferFrom.replace("{{name}}", "Account 1"),
    );
    await page.screenshot({
      path: testInfo.outputPath("six-account-balances.png"),
      fullPage: true,
    });
    await action(page, labels.plannerNext, labels);
    await expect(total(page)).toContainText(
      amount("$565.00 → $565.00", "565,00 US$ → 565,00 US$"),
    );
    await expect(page.locator(".report-balance-account li")).toHaveCount(0);
    await expect(
      await toolbarControl(page, labels.plannerNext, labels.moreOptions),
    ).toBeEnabled();
    await action(page, labels.plannerToday, labels);
    await first.getByRole("button", { name: /Groceries/ }).click();
    await expect(modal(page)).toBeVisible();
    await modal(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(amount("$20.00", "20,00"));
    await modal(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(total(page)).toContainText(amount("$560.00", "560,00"));
    expect(
      await state!.query(
        `SELECT to_jsonb(patch->'amount') FROM public.occurrence_changes WHERE schedule_id='${id(61)}' AND position=1;`,
      ),
    ).toBe(2000);
    await action(page, labels.reportSettings, labels);
    await modal(page)
      .getByRole("checkbox", { name: "Account 1", exact: true })
      .click();
    await close(page, labels);
    await expect(lines(page)).toHaveCount(6);
    await expect(total(page)).toContainText(amount("$500.00", "500,00"));
    await expect(total(page)).toContainText(amount("$530.00", "530,00"));
    await page.reload();
    await expect(lines(page)).toHaveCount(6);
    await expect(total(page)).toContainText(amount("$530.00", "530,00"));
    expect((await preferences(page))?.period).toBe("monthly");
    expect((await preferences(page))?.accountBalance?.hiddenAccounts).toEqual([
      { kind: "account", budgetId: budget, accountId: id(30) },
    ]);
    await action(page, labels.reportSettings, labels);
    for (let i = 2; i <= 6; i++)
      await modal(page)
        .getByRole("checkbox", { name: `Account ${i}`, exact: true })
        .click();
    await close(page, labels);
    await expect(lines(page)).toHaveCount(0);
    await expect(
      page.getByText(labels.reportNoVisibleAccounts, { exact: true }),
    ).toBeVisible();
    await action(page, labels.reportSettings, labels);
    await modal(page)
      .getByRole("checkbox", { name: "Account 1", exact: true })
      .click();
    await close(page, labels);
    await expect(lines(page)).toHaveCount(2);
    await expect(total(page)).toContainText(amount("$30.00", "30,00"));
  });
}

test("daily points, keyboard inspection, anchored zoom and persistent desktop/mobile resizing remain usable", async ({
  page,
  context,
}, testInfo) => {
  await seed();
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect(lines(page)).toHaveCount(7);
  await period(page, commonEn.reportPeriod_daily);
  await expect(page.locator("circle.report-balance-point")).toHaveCount(7);
  await expect(
    page.locator("circle.report-balance-point").first(),
  ).toHaveAttribute("r", "3");
  await period(page, commonEn.reportPeriod_monthly);
  await expect(page.locator("circle.report-balance-point")).toHaveCount(0);
  await chart(page).focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".report-balance-chart-tooltip")).toContainText(
    "11/9/26",
  );
  await page.keyboard.press("Enter");
  await expect(modal(page)).toContainText("Savings transfer");
  await modal(page).getByText("Savings transfer", { exact: true }).click();
  await expect(
    page.locator("ion-modal.occurrence-form-dialog.show-modal"),
  ).toBeVisible();
  await close(page);
  await action(page, commonEn.reportSettings);
  for (let i = 0; i < 4; i++)
    await modal(page)
      .getByRole("button", { name: commonEn.reportZoomIn, exact: true })
      .click();
  await close(page);
  const scroll = page.locator(".report-balance-chart-scroll");
  await expect
    .poll(() => scroll.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  await chart(page).focus();
  await page.keyboard.press("End");
  await expect(page.locator(".report-balance-chart-tooltip")).toContainText(
    "11/30/26",
  );
  await expect
    .poll(() =>
      scroll.evaluate(
        (node) => node.scrollLeft / (node.scrollWidth - node.clientWidth),
      ),
    )
    .toBeGreaterThan(0.95);
  await page.keyboard.press("Home");
  await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".report-balance-chart-tooltip")).toHaveCount(0);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetZoom, exact: true })
    .click();
  await close(page);
  await expect
    .poll(() => scroll.evaluate((node) => node.scrollLeft + node.scrollTop))
    .toBe(0);
  const chartWidth = Number(await chart(page).getAttribute("width"));
  const surface = await scroll.boundingBox();
  if (!surface) throw new Error("Mounted report zoom surface required");
  await page.mouse.move(
    surface.x + surface.width / 2,
    surface.y + surface.height / 2,
  );
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await expect
    .poll(async () => Number(await chart(page).getAttribute("width")))
    .toBeGreaterThan(chartWidth);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetZoom, exact: true })
    .click();
  await close(page);
  await expect(chart(page)).toHaveAttribute("width", String(chartWidth));
  const themedLine = page.locator(
    `path.report-balance-series[data-account-id="${id(33)}"]`,
  );
  const beforeColor = await themedLine.getAttribute("stroke");
  await page
    .getByRole("button", { name: commonEn.switchDark, exact: true })
    .click();
  await expect(page.locator("html")).toHaveClass(/ion-palette-dark/);
  await expect(themedLine).not.toHaveAttribute("stroke", beforeColor!);
  await expect(lines(page).first()).toHaveAttribute("opacity", "1");
  await page.screenshot({
    path: testInfo.outputPath("dark-balances.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: commonEn.switchLight, exact: true })
    .click();
  const splitter = page.getByRole("separator", {
    name: commonEn.reportResizeLegend,
  });
  await splitter.focus();
  await page.keyboard.press("ArrowRight");
  await expect(splitter).toHaveAttribute("aria-valuenow", "416");
  const grip = await splitter.boundingBox();
  if (!grip) throw new Error("Mounted report splitter required");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 50, grip.y + 20, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(splitter).toHaveAttribute("aria-valuenow", "466");
  expect((await preferences(page))?.legend?.width).toBe(466);
  await page.keyboard.press("Home");
  await expect(splitter).toHaveAttribute("aria-valuenow", "0");
  await expect(page.locator(".report-layout-legend")).toHaveAttribute(
    "inert",
    "",
  );
  await page.keyboard.press("Enter");
  await expect(splitter).toHaveAttribute("aria-valuenow", "400");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(splitter).toHaveAttribute("aria-orientation", "horizontal");
  await expect(
    page.locator(".report-period-navigator-title-compact"),
  ).toBeVisible();
  await splitter.focus();
  await page.keyboard.press("ArrowUp");
  await expect(splitter).toHaveAttribute("aria-valuenow", "216");
  expect((await preferences(page))?.legend?.height).toBe(216);
  await page.screenshot({
    path: testInfo.outputPath("narrow-balances.png"),
    fullPage: true,
  });
  await page.reload();
  await expect(splitter).toHaveAttribute("aria-valuenow", "216");
  await expect(lines(page)).toHaveCount(7);
});

test("a failed preference write preserves the chart and can retry without a financial mutation", async ({
  page,
  context,
}) => {
  await seed();
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect(lines(page)).toHaveCount(7);
  await failPreferencesOnce(page);
  await action(page, commonEn.reportSettings);
  const checkbox = modal(page).getByRole("checkbox", {
    name: "Account 1",
    exact: true,
  });
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(lines(page)).toHaveCount(7);
  const notice = modal(page).getByRole("alert");
  await expect(notice).toBeVisible();
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(notice).toHaveCount(0);
  await expect(checkbox).not.toBeChecked();
  await close(page);
  await expect(lines(page)).toHaveCount(6);
  await failPreferencesOnce(page);
  await page
    .getByRole("button", { name: commonEn.reportChangePeriod, exact: true })
    .click();
  await modal(page)
    .getByText(commonEn.reportPeriod_yearly, { exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  expect((await preferences(page))?.period).toBeUndefined();
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toHaveCount(0);
  expect((await preferences(page))?.period).toBe("yearly");
  await close(page);
  expect(
    state!.requests.filter(
      (row) =>
        (row.name.endsWith("mutate") &&
          row.name !== "fn_budget_navigation_mutate") ||
        row.name === "fn_occurrence_save",
    ),
  ).toEqual([]);
});

test("loading and an empty budget mount observers before the first account appears", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `UPDATE public.budgets SET currency='USD' WHERE id='${budget}'; SELECT to_jsonb(true);`,
  );
  state.holdNext("fn_budget_occurrences_read");
  await state.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect.poll(state.waiting).toBe(true);
  await expect(lines(page)).toHaveCount(0);
  state.release();
  await expect(
    page.getByText(commonEn.reportNoAccounts, { exact: true }),
  ).toBeVisible();
  await state.query(
    `INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','First account','checking',12345,1); SELECT to_jsonb(true);`,
  );
  await action(page, commonEn.reportsRefresh);
  await expect(lines(page)).toHaveCount(2);
  await expect(total(page)).toContainText("$123.45");
  await expect
    .poll(() => lines(page).first().getAttribute("opacity"))
    .toBe("1");
  await chart(page).focus();
  await page.keyboard.press("Home");
  await expect(lines(page).first()).toHaveAttribute("opacity", "1");
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect(lines(page).first()).toHaveAttribute("opacity", "1");
});

test("revoked edit authority leaves reports inspectable and full revocation closes the scoped editor", async ({
  page,
  context,
}) => {
  await seed();
  const realtime = await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect(lines(page)).toHaveCount(7);
  const first = page.locator("details.report-balance-account").first();
  await first.locator("summary").click();
  await first.getByRole("button", { name: /Groceries/ }).click();
  await expect(modal(page)).toBeVisible();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(
    modal(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  await expect(modal(page)).toHaveCount(0);
  await first.getByRole("button", { name: /Groceries/ }).click();
  await expect(modal(page)).toContainText("$15.00");
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.scheduleAmount,
      exact: true,
    }),
  ).toHaveCount(0);
  await state!.query(
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(modal(page)).toHaveCount(0);
  await expect(lines(page)).toHaveCount(0);
  expect(
    state!.requests.filter((row) => row.name === "fn_occurrence_save"),
  ).toEqual([]);
});

test("account and parent-flow editors publish committed report changes", async ({
  page,
  context,
}) => {
  await seed();
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect(lines(page)).toHaveCount(7);
  const first = page.locator("details.report-balance-account").first();
  await first.locator("summary").click();
  await first
    .getByRole("button", {
      name: commonEn.reportOpenAccount.replace("{{name}}", "Account 1"),
      exact: true,
    })
    .click();
  const account = page.locator("ion-modal.account-form-dialog.show-modal");
  await account
    .getByRole("textbox", { name: commonEn.accountBalance, exact: true })
    .fill("$200.00");
  await account
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(total(page)).toContainText("$665.00");
  expect(
    await state!.query(
      `SELECT to_jsonb(balance) FROM public.accounts WHERE id='${id(30)}';`,
    ),
  ).toBe(20000);
  await first.getByRole("button", { name: /Groceries/ }).click();
  await modal(page)
    .getByRole("button", { name: commonEn.occurrenceParent, exact: true })
    .click();
  const flow = page.locator("ion-modal.flow-form-dialog.show-modal");
  await expect(flow).toBeVisible();
  await flow
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Updated groceries");
  await flow.getByRole("button", { name: commonEn.save, exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    first.getByRole("button", { name: /Updated groceries/ }),
  ).toBeVisible();
  expect(
    await state!.query(
      `SELECT to_jsonb(name) FROM public.flows WHERE id='${id(51)}';`,
    ),
  ).toBe("Updated groceries");
});

test("income-derived pay periods stop at the actual forecast horizon even through empty periods", async ({
  page,
  context,
}) => {
  await seed();
  await state!
    .query(`INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(41)}','${budget}','Salary','income',3);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES ('${id(53)}','${budget}','${id(30)}','${id(41)}','Payday',4);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(63)}','${budget}','${id(53)}',10000,'one-time','2026-11-01'),('${id(64)}','${budget}','${id(53)}',10000,'one-time','2026-12-01'); SELECT to_jsonb(true);`);
  await state!.connect(
    page,
    origins.get(context)!,
    `/budgets/${budget}/reports`,
  );
  await expect(lines(page)).toHaveCount(7);
  const title = page.getByRole("button", {
    name: commonEn.reportChangePeriod,
    exact: true,
  });
  await expect(title).toContainText("11/1/26 – 11/30/26");
  for (let offset = 1; offset <= 14; offset++) {
    const before = await title.textContent();
    await action(page, commonEn.plannerNext);
    await expect(title).not.toHaveText(before!);
  }
  await expect(title).toContainText("12/26/27 – 1/24/28");
  await expect(
    await toolbarControl(page, commonEn.plannerNext, commonEn.moreOptions),
  ).toBeDisabled();
  await expect(total(page)).toContainText("$765.00 → $765.00");
  await expect(page.locator(".report-balance-account li")).toHaveCount(0);
  await action(page, commonEn.plannerToday);
  await expect(title).toContainText("11/1/26 – 11/30/26");
  await expect(
    await toolbarControl(page, commonEn.plannerPrevious, commonEn.moreOptions),
  ).toBeDisabled();
});
