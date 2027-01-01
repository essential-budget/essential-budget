import { expect, type Page, type Locator } from "@playwright/test";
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
  page.on("pageerror", (error) => errors.push(error.message));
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
const nodes = (page: Page, kind?: string) =>
  page.locator(
    `.report-sankey-nodes > g${kind ? `[data-node-kind="${kind}"]` : ""}`,
  );
const total = (page: Page) =>
  page.locator(".report-sankey-legend .report-category-total");
const eventNode = (page: Page, schedule: number) =>
  page.locator(
    `.report-sankey-nodes > g[data-node-kind="event"][data-node-key*="${id(schedule)}:1"] .report-sankey-node-hit`,
  );
const namedNode = (page: Page, kind: string, name: string) =>
  nodes(page, kind).getByRole("button", { name: new RegExp(`^${name}`) });
async function action(page: Page, name: string, labels: Labels = commonEn) {
  await (await toolbarControl(page, name, labels.moreOptions)).click();
}
async function close(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}
async function save(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.save, exact: true })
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
async function check(scope: Locator, name: string, value: boolean) {
  const input = scope.getByRole("checkbox", { name, exact: true });
  if ((await input.isChecked()) !== value) await input.click();
  await expect(input).toBeChecked({ checked: value });
}
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  orphan = false,
) {
  state = await createOnboardingFixture(language, true);
  const flows = [
    [50, "Rent", 30, 40],
    [51, "Groceries", 30, 42],
    [52, "Pay A", 30, 41],
    [53, "Pay B", 30, 41],
    [54, "Later", 31, 40],
    [55, "Recorded", 30, 40],
    [56, "Quarterly income", 30, 41],
    [57, "Annual income", 30, 41],
    [58, "Savings pay", 31, 41],
    [59, "Zero", 30, 40],
  ] as const;
  const schedules = [
    [60, 50, 400, "2026-11-08"],
    [61, 50, 600, "2026-11-09"],
    [62, 51, 800, "2026-11-10"],
    [63, 52, 1000, "2026-11-05"],
    [64, 53, 2000, "2026-11-06"],
    [65, 54, 800, "2026-12-05"],
    [66, 55, 900, "2026-11-03"],
    [67, 59, 0, "2026-11-11"],
    [68, 58, 5000, "2026-11-05"],
  ] as const;
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Checking','checking',200000,1),('${id(31)}','${budget}','Savings','savings',10000,2);
    INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order) VALUES ('${id(40)}','${budget}','Expenses','expense',NULL,1),('${id(41)}','${budget}','Salary','income',NULL,2),('${id(42)}','${budget}','Food','expense','${id(40)}',3);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order) VALUES ${flows.map(([number, name, account, category], index) => `('${id(number)}','${budget}','${id(account)}','${id(category)}','${name}',false,${index + 1})`).join(",")};
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ${schedules.map(([number, flow, amount, date]) => `('${id(number)}','${budget}','${id(flow)}',${amount},'one-time','${date}')`).join(",")};
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days) VALUES ('${id(69)}','${budget}','${id(56)}',1500,'monthly','2026-11-01',3,ARRAY[1]),('${id(70)}','${budget}','${id(57)}',2500,'monthly','2026-11-01',12,ARRAY[1]);
    BEGIN;${claims()}SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId','${id(55)}','scheduleId','${id(66)}','position',1,'expectedFlowVersion',1,'paidDate',NULL));COMMIT;SELECT to_jsonb(true);`);
  if (orphan) {
    for (const [flow, schedule, amount] of [
      [80, 90, 300],
      [81, 91, 450],
    ]) {
      await state.query(`INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(43)}','${budget}','Archived category','expense',4) ON CONFLICT DO NOTHING;
        INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order) VALUES ('${id(flow!)}','${budget}','${id(30)}','${id(43)}','Same recorded name',false,20);
        INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(schedule!)}','${budget}','${id(flow!)}',${amount},'one-time','2026-11-02');
        BEGIN;${claims()}SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId','${id(flow!)}','scheduleId','${id(schedule!)}','position',1,'expectedFlowVersion',1,'paidDate',NULL));COMMIT;
        DELETE FROM public.flows WHERE id='${id(flow!)}';SELECT to_jsonb(true);`);
    }
    await state.query(
      `DELETE FROM public.categories WHERE id='${id(43)}';SELECT to_jsonb(true);`,
    );
  }
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/reports/cashflow-sankey`,
  );
  const labels = language === "en" ? commonEn : commonEs;
  await expect(
    page.getByRole("heading", { name: labels.reportSankey, exact: true }),
  ).toBeVisible();
  await choosePeriod(page, labels.reportPeriod_monthly, labels);
  await expect(nodes(page, "event")).toHaveCount(orphan ? 10 : 8);
  return realtime;
}
for (const language of ["en", "es"] as const) {
  test(`${language} Sankey preserves schedule identities through committed edits, resolution and History`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await expect(total(page)).toContainText(
      language === "en" ? "$93.00" : "93,00",
    );
    const first = eventNode(page, 60),
      second = eventNode(page, 61);
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(second).toHaveAttribute("aria-pressed", "false");
    await action(page, labels.reportOpenSelection, labels);
    await modal(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "$20.00" : "20,00");
    await save(page, labels);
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
      language === "en" ? "$77.00" : "77,00",
    );
    await action(page, labels.resolveOccurrence, labels);
    await expect(page.locator(".report-sankey-history")).toHaveCount(2);
    expect(
      await state!.query(
        `SELECT to_jsonb(amount) FROM public.history WHERE schedule_id='${id(60)}';`,
      ),
    ).toBe(-2000);
    await expect(
      await toolbarControl(page, labels.reportsRefresh, labels.moreOptions),
    ).toBeEnabled();
    await eventNode(page, 60).dblclick({ delay: 100 });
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
    ).toHaveValue(language === "en" ? "$6.00" : "6,00\u00a0US$");
    await close(page, labels);
    await page.screenshot({
      path: testInfo.outputPath(`sankey-${language}.png`),
      fullPage: true,
    });
  });
}

test("Sankey settings preserve independent branches, hidden-account totals and full-budget navigation", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSettings);
  await expect(modal(page)).toContainText(commonEn.reportSankeySettings);
  await check(modal(page), commonEn.reportShowAccounts, false);
  await check(modal(page), "Savings", false);
  await close(page);
  await expect(nodes(page, "account")).toHaveCount(0);
  await expect(total(page)).toContainText("$43.00");
  for (const [name, amount] of [
    ["Pay A", 1000],
    ["Pay B", 2000],
    ["Quarterly income", 1500],
    ["Annual income", 2500],
  ] as const) {
    await expect(namedNode(page, "flow", name).locator("..")).toHaveAttribute(
      "data-node-amount",
      String(amount),
    );
  }
  await expect(
    namedNode(page, "category", "Expenses").locator(".."),
  ).toHaveAttribute("data-node-amount", "2700");
  expect(
    await page
      .locator(".report-sankey-links path")
      .evaluateAll((elements) =>
        elements.every(
          (element) =>
            !/(?:NaN|Infinity)/.test(element.getAttribute("d") ?? ""),
        ),
      ),
  ).toBe(true);
  await action(page, commonEn.plannerNext);
  await expect(
    page.getByText(commonEn.reportCashflowEmpty, { exact: true }),
  ).toBeVisible();
  await action(page, commonEn.plannerToday);
  await page.reload();
  await expect(total(page)).toContainText("$43.00");
  await expect(nodes(page, "account")).toHaveCount(0);
});

test("Sankey suppresses quarterly schedule detail without dropping income and keeps aggregate periods editable only by group", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await expect(eventNode(page, 69)).toHaveCount(0);
  await expect(eventNode(page, 70)).toHaveCount(0);
  for (const [name, amount] of [
    ["Quarterly income", 1500],
    ["Annual income", 2500],
  ] as const) {
    const key = await namedNode(page, "flow", name)
      .locator("..")
      .getAttribute("data-node-key");
    expect(
      await page
        .locator(".report-sankey-links path")
        .evaluateAll(
          (elements, source) =>
            elements
              .filter(
                (element) =>
                  JSON.parse(element.getAttribute("data-link-key")!)[0] ===
                  source,
              )
              .map((element) =>
                Number(element.getAttribute("data-link-amount")),
              ),
          key,
        ),
    ).toEqual([amount]);
  }
  for (const period of [
    commonEn.reportPeriod_quarterly,
    commonEn.reportPeriod_yearly,
  ]) {
    await choosePeriod(page, period);
    await expect(nodes(page, "event")).toHaveCount(0);
    await namedNode(page, "flow", "Quarterly income").press("Enter");
    await expect(
      await toolbarControl(page, commonEn.addTransaction, commonEn.moreOptions),
    ).toBeDisabled();
    await expect(
      await toolbarControl(
        page,
        commonEn.resolveOccurrence,
        commonEn.moreOptions,
      ),
    ).toBeDisabled();
    await action(page, commonEn.reportOpenSelection);
    await expect(
      modal(page).getByRole("textbox", {
        name: commonEn.flowName,
        exact: true,
      }),
    ).toHaveValue("Quarterly income");
    await close(page);
  }
});

test("Sankey retains subcategory totals, promoted names and settings reset across hidden detail", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const child = page.locator(
    '.report-sankey-legend [data-node-kind="subcategory"] > .report-category-row-content',
  );
  await expect(child).toContainText("-$8.00");
  await action(page, commonEn.reportSettings);
  const expenses = modal(page).getByRole("group", {
    name: commonEn.reportCashflowExpense,
    exact: true,
  });
  await check(expenses, commonEn.reportShowFlows, false);
  await close(page);
  await expect(child).toContainText("-$8.00");
  await expect(
    page.locator('.report-sankey-legend [data-node-kind="event"]').first(),
  ).toContainText("Nov");
  await expect(page.locator(".report-sankey-legend")).toContainText(
    "Groceries: Nov 10",
  );
  await action(page, commonEn.reportSettings);
  await check(expenses, commonEn.reportShowEvents, false);
  await check(modal(page), commonEn.reportInnerLabels, false);
  await close(page);
  await expect(child).toContainText("-$8.00");
  await expect(nodes(page, "subcategory")).toHaveCount(1);
  await page.reload();
  await expect(child).toContainText("-$8.00");
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetSankey, exact: true })
    .click();
  await expect(
    modal(page).getByRole("checkbox", {
      name: commonEn.reportInnerLabels,
      exact: true,
    }),
  ).toBeChecked();
  await close(page);
  await expect(nodes(page, "event")).toHaveCount(8);
});

test("Sankey keeps orphan History and same-name archived flows separate and read-only", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "en", true);
  const flows = namedNode(page, "flow", "Same recorded name");
  await expect(flows).toHaveCount(2);
  expect(
    await flows.evaluateAll((elements) =>
      elements
        .map((element) =>
          Number(element.parentElement!.getAttribute("data-node-amount")),
        )
        .sort((a, b) => a - b),
    ),
  ).toEqual([300, 450]);
  await expect(namedNode(page, "category", "Archived category")).toHaveCount(1);
  await eventNode(page, 90).dblclick({ delay: 100 });
  await expect(modal(page)).toContainText(commonEn.historyTitle);
  await expect(modal(page)).toContainText("Same recorded name");
  await expect(modal(page)).toContainText("$3.00");
  await close(page);
  await eventNode(page, 91).press("Enter");
  await expect(
    await toolbarControl(page, commonEn.addTransaction, commonEn.moreOptions),
  ).toBeDisabled();
  await expect(
    await toolbarControl(
      page,
      commonEn.resolveOccurrence,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  await action(page, commonEn.reportOpenSelection);
  await expect(modal(page)).toContainText("$4.50");
  await close(page);
});

test("Sankey mobile selection, zoom, report choice and lost authority retain shared lifetimes", async ({
  page,
  context,
}, testInfo) => {
  const realtime = await setup(page, origins.get(context)!);
  await eventNode(page, 60).press("Enter");
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(
    page.locator(
      '.report-sankey-legend [data-node-kind="event"] button[aria-pressed="true"]',
    ),
  ).toHaveCount(1);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportZoomIn, exact: true })
    .click();
  await close(page);
  expect(
    await page
      .locator(".report-sankey-scroll")
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await action(page, commonEn.reportSelect);
  await modal(page).getByText(commonEn.reportSankey, { exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await page.goto(`${origins.get(context)!}/budgets/${budget}/reports`);
  await expect(page).toHaveURL(/\/reports\/cashflow-sankey$/);
  await expect(nodes(page, "event")).toHaveCount(8);
  await eventNode(page, 60).press("Enter");
  await action(page, commonEn.reportOpenSelection);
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
    await toolbarControl(page, commonEn.addTransaction, commonEn.moreOptions),
  ).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("sankey-mobile.png"),
    fullPage: true,
  });
});

test("Sankey payment, Paid status and deletion use committed original occurrence actions", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await eventNode(page, 62).press("Enter");
  await action(page, commonEn.addTransaction);
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$8.00");
  await save(page);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.transactions WHERE schedule_id='${id(62)}';`,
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
  await save(page);
  await expect(
    page.locator(
      `.report-sankey-legend [aria-label="${commonEn.plannerPaid}"]`,
    ),
  ).toHaveCount(1);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('status',patch->>'status','paidDate',patch->>'paidDate') FROM public.occurrence_changes WHERE schedule_id='${id(62)}';`,
    ),
  ).toEqual({ status: "pending", paidDate: null });
  await action(page, commonEn.resolveOccurrence);
  await expect(page.locator(".report-sankey-history")).toHaveCount(2);
  await eventNode(page, 61).press("Enter");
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
  await expect(nodes(page, "event")).toHaveCount(7);
  expect(
    await state!.query(
      `SELECT jsonb_agg(status ORDER BY schedule_id) FROM public.history WHERE schedule_id IN ('${id(61)}','${id(62)}');`,
    ),
  ).toEqual(["deleted", "resolved"]);
});

test("Sankey account, category and flow controls publish committed shared edits", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  for (const [kind, name, field, updated] of [
    ["account", "Checking", commonEn.accountName, "Updated checking"],
    ["category", "Expenses", commonEn.categoryName, "Updated expenses"],
    ["flow", "Rent", commonEn.flowName, "Updated rent"],
  ] as const) {
    const selected =
      kind === "category"
        ? page
            .locator(
              '.report-sankey-nodes > g[data-node-kind="category"][data-node-key*="Updated checking"]',
            )
            .getByRole("button", { name: /^Expenses/ })
        : namedNode(page, kind, name);
    await expect(selected).toHaveCount(1);
    await selected.press("Enter");
    await action(page, commonEn.reportOpenSelection);
    await modal(page)
      .getByRole("textbox", { name: field, exact: true })
      .fill(updated);
    await save(page);
    await expect(namedNode(page, kind, updated)).toHaveCount(1);
  }
  expect(
    await state!.query(
      `SELECT jsonb_build_object('account',(SELECT name FROM public.accounts WHERE id='${id(30)}'),'category',(SELECT name FROM public.categories WHERE id='${id(40)}'),'flow',(SELECT name FROM public.flows WHERE id='${id(50)}'));`,
    ),
  ).toEqual({
    account: "Updated checking",
    category: "Updated expenses",
    flow: "Updated rent",
  });
  await expect(total(page)).toContainText("$93.00");
});

test("Sankey settings keep one-column, fully hidden and extreme-width views finite and recoverable", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSettings);
  for (const name of [
    commonEn.reportCashflowIncome,
    commonEn.reportCashflowExpense,
  ]) {
    const section = modal(page).getByRole("group", { name, exact: true });
    for (const label of [
      commonEn.reportShowCategories,
      commonEn.reportShowSubcategories,
      commonEn.reportShowFlows,
      commonEn.reportShowEvents,
    ]) {
      await check(section, label, false);
    }
  }
  const width = modal(page).getByRole("slider", { name: /^Node Width:/ });
  for (let percent = 15; percent <= 100; percent += 5) {
    await width.press("ArrowRight");
    await expect(width).toHaveAttribute("aria-valuenow", String(percent));
  }
  await close(page);
  await expect(nodes(page, "account")).toHaveCount(2);
  await expect(nodes(page)).toHaveCount(2);
  await expect(page.locator(".report-sankey-links path")).toHaveCount(0);
  await expect(namedNode(page, "account", "Checking")).toHaveAttribute(
    "width",
    "200",
  );
  expect(
    await nodes(page).evaluateAll((elements) =>
      elements.every((element) => {
        const rect = element.querySelector("rect")!;
        return ["x", "y", "width", "height"].every((name) =>
          Number.isFinite(Number(rect.getAttribute(name))),
        );
      }),
    ),
  ).toBe(true);
  await action(page, commonEn.reportSettings);
  await check(modal(page), commonEn.reportShowAccounts, false);
  await close(page);
  await expect(nodes(page)).toHaveCount(0);
  await expect(
    page.getByText(commonEn.reportCategoryHidden, { exact: true }),
  ).toBeVisible();
  await action(page, commonEn.reportSettings);
  await check(
    modal(page).getByRole("group", {
      name: commonEn.reportCashflowIncome,
      exact: true,
    }),
    commonEn.reportShowSubcategories,
    true,
  );
  await close(page);
  await expect(
    page.getByText(commonEn.reportSankeyNoLevels, { exact: true }),
  ).toBeVisible();
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetSankey, exact: true })
    .click();
  await check(modal(page), "Checking", false);
  await check(modal(page), "Savings", false);
  await close(page);
  await expect(
    page.getByText(commonEn.reportCashflowEmpty, { exact: true }),
  ).toBeVisible();
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetSankey, exact: true })
    .click();
  await close(page);
  await expect(nodes(page, "event")).toHaveCount(8);
  await expect(total(page)).toContainText("$93.00");
});
