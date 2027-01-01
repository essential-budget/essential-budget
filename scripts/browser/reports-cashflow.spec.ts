import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { fixedCalendarClock } from "./date-clock-fixture.js";
import { toolbarControl, openFromToolbar } from "./toolbar-fixture.js";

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
  await fixedCalendarClock(page, new Date("2026-11-07T12:00:00.000Z"));
  await page.setViewportSize({ width: 1440, height: 900 });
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
type Labels = typeof commonEn | typeof commonEs;
const modal = (page: Page) => page.locator("ion-modal.show-modal");
const hits = (page: Page) => page.locator(".report-cashflow-hit");
const total = (page: Page) =>
  page.locator(".report-cashflow-legend .report-category-total");
async function action(page: Page, name: string, labels: Labels = commonEn) {
  await (await toolbarControl(page, name, labels.moreOptions)).click();
}
async function close(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}
async function choosePeriod(
  page: Page,
  name: string,
  labels: Labels = commonEn,
) {
  await action(page, labels.reportChangePeriod, labels);
  await modal(page).getByText(name, { exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}
const eventHit = (page: Page, schedule: number) =>
  page.locator(`[data-segment-key="${id(schedule)}:1"] .report-cashflow-hit`);
async function setup(page: Page, origin: string, language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  const flows = [
    [50, "Rent", 30, 40],
    [51, "Large expense", 30, 40],
    [52, "Overdue", 30, 40],
    [53, "Window", 30, 40],
    [54, "Later", 31, 40],
    [55, "Recorded", 30, 40],
    [56, "Zero", 30, 40],
    [57, "Pay", 31, 41],
    [58, "Removed", 30, 40],
  ] as const;
  const schedules = [
    [60, 50, 1000, "2026-11-08"],
    [61, 50, 1000, "2026-11-09"],
    [62, 51, 100000, "2026-11-10"],
    [63, 52, 500, "2026-10-01"],
    [64, 53, 700, "2026-11-12"],
    [65, 54, 800, "2026-12-05"],
    [66, 55, 900, "2026-11-03"],
    [67, 56, 0, "2026-11-11"],
    [68, 57, 5000, "2026-11-05"],
    [69, 58, 250, "2026-11-13"],
  ] as const;
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Checking','checking',200000,1),('${id(31)}','${budget}','Savings','savings',10000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(40)}','${budget}','Expenses','expense',1),('${id(41)}','${budget}','Salary','income',2);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order) VALUES ${flows.map(([number, name, account, category], index) => `('${id(number)}','${budget}','${id(account)}','${id(category)}','${name}',false,${index + 1})`).join(",")};
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ${schedules.map(([number, flow, amount, date]) => `('${id(number)}','${budget}','${id(flow)}',${amount},'one-time','${date}')`).join(",")};
    BEGIN;${claims()}
    SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId','${id(55)}','scheduleId','${id(66)}','position',1,'expectedFlowVersion',1,'paidDate',NULL));
    SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.skip','requestId',gen_random_uuid(),'budgetId','${budget}','flowId','${id(58)}','scheduleId','${id(69)}','position',1,'expectedFlowVersion',1));COMMIT;SELECT to_jsonb(true);`);
  const live = await state.connect(
    page,
    origin,
    `/budgets/${budget}/reports/cashflow-bars`,
  );
  const labels = language === "en" ? commonEn : commonEs;
  await expect(
    page.getByRole("heading", { name: labels.reportCashflowBars, exact: true }),
  ).toBeVisible();
  await choosePeriod(page, labels.reportPeriod_monthly, labels);
  await expect(hits(page)).toHaveCount(6);
  return live;
}
for (const language of ["en", "es"] as const) {
  test(`${language} cashflow keeps schedule positions distinct through committed edits, resolution and frozen History`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await expect(total(page)).toContainText(
      language === "en" ? "-$986.00" : "-986,00",
    );
    const first = eventHit(page, 60),
      second = eventHit(page, 61);
    expect(await first.getAttribute("y")).not.toBe(
      await second.getAttribute("y"),
    );
    await first.focus();
    if (language === "en")
      await expect(page.getByRole("tooltip")).toContainText("11/8/26");
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(second).toHaveAttribute("aria-pressed", "false");
    await action(page, labels.reportOpenSelection, labels);
    await modal(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "$20.00" : "20,00");
    await modal(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    expect(
      await state!.query(
        `SELECT to_jsonb(patch->'amount') FROM public.occurrence_changes WHERE schedule_id='${id(60)}';`,
      ),
    ).toBe(2000);
    expect(
      await state!.query(
        `SELECT to_jsonb(count(*)) FROM public.occurrence_changes WHERE schedule_id='${id(61)}';`,
      ),
    ).toBe(0);
    await expect(total(page)).toContainText(
      language === "en" ? "-$996.00" : "-996,00",
    );
    await action(page, labels.resolveOccurrence, labels);
    await expect(hits(page)).toHaveCount(6);
    await expect(page.locator(".report-cashflow-history")).toHaveCount(2);
    expect(
      await state!.query(
        `SELECT to_jsonb(amount) FROM public.history WHERE schedule_id='${id(60)}';`,
      ),
    ).toBe(-2000);
    await expect(
      await toolbarControl(
        page,
        labels.reportOpenSelection,
        labels.moreOptions,
      ),
    ).toBeEnabled();
    await eventHit(page, 60).dblclick({ delay: 100 });
    await expect(modal(page)).toContainText(labels.historyTitle);
    await expect(modal(page)).toContainText(labels.historyResolvedDate);
    await close(page, labels);
    await second.focus();
    await page.keyboard.press("Enter");
    await action(page, labels.reportOpenSelection, labels);
    await expect(
      modal(page).getByRole("textbox", {
        name: labels.scheduleAmount,
        exact: true,
      }),
    ).toHaveValue(language === "en" ? "$10.00" : "10,00\u00a0US$");
    await close(page, labels);
    await page.screenshot({
      path: testInfo.outputPath(`cashflow-${language}.png`),
      fullPage: true,
    });
  });
}

test("quarterly and yearly blocks expose only aggregate details and never a constituent event", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  for (const period of [
    commonEn.reportPeriod_yearly,
    commonEn.reportPeriod_quarterly,
  ]) {
    await choosePeriod(page, period);
    const target = page
      .locator('[data-segment-kind="aggregate"] .report-cashflow-hit')
      .first();
    await target.focus();
    await expect(page.getByRole("tooltip")).toContainText(/event/);
    await expect(page.getByRole("tooltip")).not.toContainText(
      /Rent|Recorded|Pay|Window/,
    );
    await target.click();
    await expect(
      await toolbarControl(
        page,
        commonEn.reportOpenSelection,
        commonEn.moreOptions,
      ),
    ).toBeDisabled();
    await target.dblclick({ delay: 100 });
    await expect(modal(page)).toContainText(commonEn.reportAggregateView);
    await expect(modal(page)).toContainText(commonEn.reportAggregateEdit);
    await close(page);
  }
});

test("cashflow settings persist and visible totals stay consistent while navigation retains full-budget bounds", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSettings);
  await expect(modal(page)).toContainText(commonEn.reportCashflowSettings);
  await modal(page)
    .getByRole("checkbox", { name: commonEn.reportTrendLine, exact: true })
    .click();
  await modal(page)
    .getByRole("checkbox", {
      name: commonEn.reportNormalizeHeights,
      exact: true,
    })
    .click();
  await modal(page)
    .getByRole("checkbox", { name: "Savings", exact: true })
    .click();
  await close(page);
  await expect(page.locator(".report-cashflow-trend")).toHaveCount(0);
  await expect(
    page.locator(".report-cashflow-axis text").first(),
  ).toBeVisible();
  await expect(total(page)).toContainText("-$1,036.00");
  await expect(hits(page)).toHaveCount(5);
  await action(page, commonEn.plannerNext);
  await expect(
    page.getByText(commonEn.reportCashflowEmpty, { exact: true }),
  ).toBeVisible();
  await action(page, commonEn.plannerToday);
  await page.reload();
  await expect(hits(page)).toHaveCount(5);
  await expect(total(page)).toContainText("-$1,036.00");
  await action(page, commonEn.reportSettings);
  await expect(
    modal(page).getByRole("checkbox", {
      name: commonEn.reportTrendLine,
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    modal(page).getByRole("checkbox", {
      name: commonEn.reportNormalizeHeights,
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    modal(page).getByRole("checkbox", { name: "Savings", exact: true }),
  ).not.toBeChecked();
  await close(page);
});

test("keyboard, mobile legend, zoom and report tab lifetimes preserve the selected cashflow event", async ({
  page,
  context,
}, testInfo) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSelect);
  await modal(page)
    .getByText(commonEn.reportCashflowBars, { exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await hits(page).first().focus();
  await page.keyboard.press("End");
  await expect(hits(page).last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(hits(page).last()).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(
    page.locator(
      '.report-cashflow-legend [data-node-kind="event"] button[aria-pressed="true"]',
    ),
  ).toHaveCount(1);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportZoomIn, exact: true })
    .click();
  await close(page);
  expect(
    await page
      .locator(".report-cashflow-scroll")
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await page
    .locator(
      '.financial-navigation:visible ion-segment-button[value="planner"]',
    )
    .click();
  await expect(page).toHaveURL(/\/planner(?:\/grid)?$/);
  await page
    .locator(
      '.financial-navigation:visible ion-segment-button[value="reports"]',
    )
    .click();
  await expect(hits(page)).toHaveCount(6);
  await page.screenshot({
    path: testInfo.outputPath("cashflow-mobile.png"),
    fullPage: true,
  });
});

test("cashflow payment, explicit Paid status, resolution and deletion use committed shared actions", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const event = eventHit(page, 64);
  await event.click();
  await action(page, commonEn.addTransaction);
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$7.00");
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.transactions WHERE schedule_id='${id(64)}';`,
    ),
  ).toBe(1);
  await action(page, commonEn.reportOpenSelection);
  await modal(page)
    .getByRole("button", { name: commonEn.plannerStatus, exact: true })
    .click();
  const picker = page.locator("ion-modal.selection-modal.show-modal");
  await picker
    .getByRole("button", { name: commonEn.occurrencePaid, exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.locator(
      `.report-cashflow-legend [aria-label="${commonEn.plannerPaid}"]`,
    ),
  ).toHaveCount(1);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('status',patch->>'status','paidDate',patch->>'paidDate') FROM public.occurrence_changes WHERE schedule_id='${id(64)}';`,
    ),
  ).toEqual({ status: "pending", paidDate: null });
  await action(page, commonEn.resolveOccurrence);
  await expect(page.locator(".report-cashflow-history")).toHaveCount(2);
  await eventHit(page, 61).click();
  await openFromToolbar(
    page,
    commonEn.reportDeleteSelection,
    commonEn.moreOptions,
  );
  await modal(page)
    .getByRole("button", {
      name: commonEn.deleteOccurrenceConfirm,
      exact: true,
    })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(hits(page)).toHaveCount(5);
  expect(
    await state!.query(
      `SELECT jsonb_agg(status ORDER BY schedule_id) FROM public.history WHERE schedule_id IN ('${id(61)}','${id(64)}');`,
    ),
  ).toEqual(["deleted", "resolved"]);
  await expect(
    await toolbarControl(page, commonEn.createFlow, commonEn.moreOptions),
  ).toBeEnabled();
  await page
    .locator(
      '.report-cashflow-legend [data-node-kind="account"] > div > .report-category-select',
    )
    .first()
    .dblclick({ delay: 100 });
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.accountName,
      exact: true,
    }),
  ).toHaveValue("Checking");
  await close(page);
});

test("authority loss closes cashflow editors and disables financial actions", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await eventHit(page, 60).dblclick({ delay: 100 });
  await expect(modal(page)).toBeVisible();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(modal(page)).toHaveCount(0);
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  await expect(
    await toolbarControl(page, commonEn.addTransaction, commonEn.moreOptions),
  ).toBeDisabled();
});
