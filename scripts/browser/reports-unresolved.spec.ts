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
const hits = (page: Page) => page.locator(".report-unresolved-hit");
const total = (page: Page) =>
  page.locator(".report-unresolved-legend .report-category-total");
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
async function setup(page: Page, origin: string, language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  const rows = [
    ["Rent", 1000, "2026-11-08"],
    ["Other rent", 1000, "2026-11-09"],
    ["Rent (2)", 100000, "2026-11-10"],
    ["Overdue", 500, "2026-10-01"],
    ["Window", 700, "2026-11-12"],
    ["Later", 800, "2026-12-05"],
    ["Recorded", 900, "2026-11-03"],
    ["Zero", 0, "2026-11-11"],
    ["Pay", 5000, "2026-11-05"],
  ] as const;
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Checking','checking',200000,1),('${id(31)}','${budget}','Savings','savings',10000,2);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(40)}','${budget}','Expenses','expense',1),('${id(41)}','${budget}','Salary','income',2);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order) VALUES ${rows.map(([name], i) => `('${id(50 + i)}','${budget}','${id(i === 5 ? 31 : 30)}','${id(i === 8 ? 41 : 40)}','${name}',${i === 4},${i + 1})`).join(",")};
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ${rows.map(([, amount, date], i) => `('${id(60 + i)}','${budget}','${id(50 + i)}',${amount},'one-time','${date}')`).join(",")};
    INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(70)}','${budget}','${id(51)}','${id(61)}',1,'{"name":"Rent"}');
    BEGIN;${claims()}
    SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId','${id(56)}','scheduleId','${id(66)}','position',1,'expectedFlowVersion',1,'paidDate',NULL));COMMIT;SELECT to_jsonb(true);`);
  const live = await state.connect(
    page,
    origin,
    `/budgets/${budget}/reports/unresolved-expenses`,
  );
  const labels = language === "en" ? commonEn : commonEs;
  await expect(
    page.getByRole("heading", {
      name: labels.reportUnresolvedExpenses,
      exact: true,
    }),
  ).toBeVisible();
  await choosePeriod(page, labels.reportPeriod_monthly, labels);
  await expect(hits(page)).toHaveCount(5);
  return live;
}
for (const language of ["en", "es"] as const) {
  test(`${language} unresolved bills retain separate identities, overdue membership and committed edits`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await expect(total(page)).toContainText(
      language === "en" ? "$1,025.00" : "1025,00",
    );
    await expect(page.locator(".report-unresolved-chart clipPath")).toHaveCount(
      1,
    );
    const positions = await hits(page).evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("x")),
    );
    expect(new Set(positions).size).toBe(5);
    await expect(
      page
        .locator(".report-unresolved-chart")
        .getByRole("button", { name: /Recorded/ }),
    ).toHaveCount(0);
    const bill = hits(page).nth(1);
    await bill.focus();
    await page.keyboard.press("Enter");
    await expect(bill).toHaveAttribute("aria-pressed", "true");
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
    await expect(total(page)).toContainText(
      language === "en" ? "$1,035.00" : "1035,00",
    );
    await action(page, labels.resolveOccurrence, labels);
    await expect(modal(page)).toHaveCount(0);
    await expect(hits(page)).toHaveCount(4);
    expect(
      await state!.query(
        `SELECT to_jsonb(count(*)) FROM public.history WHERE schedule_id='${id(60)}';`,
      ),
    ).toBe(1);
    await action(page, labels.plannerNext, labels);
    await expect(hits(page)).toHaveCount(1);
    await expect(total(page)).toContainText(
      language === "en" ? "$8.00" : "8,00",
    );
    await action(page, labels.plannerToday, labels);
    await expect(hits(page)).toHaveCount(4);
    await page.screenshot({
      path: testInfo.outputPath(`unresolved-${language}.png`),
      fullPage: true,
    });
  });
}
test("unresolved settings persist, retry within their modal and filter navigation with displayed membership", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSettings);
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let fail = true;
    prototype.setItem = function (key, value) {
      if (fail && key.startsWith("preferences:v1:")) {
        fail = false;
        throw new Error("Synthetic settings refusal");
      }
      return original.call(this, key, value);
    };
  });
  await modal(page)
    .getByRole("checkbox", {
      name: commonEn.reportShowDateRangeExpenses,
      exact: true,
    })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    modal(page).getByRole("checkbox", {
      name: commonEn.reportShowDateRangeExpenses,
      exact: true,
    }),
  ).toBeChecked();
  await modal(page)
    .getByRole("checkbox", {
      name: commonEn.reportNormalizeHeights,
      exact: true,
    })
    .click();
  await close(page);
  await expect(hits(page)).toHaveCount(6);
  await expect(total(page)).toContainText("$1,032.00");
  await expect(page.locator(".report-unresolved-chart clipPath")).toHaveCount(
    0,
  );
  await expect(page.locator(".report-unresolved-axis")).toBeVisible();
  await page.reload();
  await expect(hits(page)).toHaveCount(6);
  await action(page, commonEn.reportSettings);
  await expect(
    modal(page).getByRole("checkbox", {
      name: commonEn.reportNormalizeHeights,
      exact: true,
    }),
  ).not.toBeChecked();
  for (const account of ["Checking", "Savings"])
    await modal(page)
      .getByRole("checkbox", { name: account, exact: true })
      .click();
  await close(page);
  await expect(hits(page)).toHaveCount(0);
  await expect(
    page.getByText(commonEn.reportCaughtUp, { exact: true }),
  ).toBeVisible();
  await expect(
    await toolbarControl(page, commonEn.plannerNext, commonEn.moreOptions),
  ).toBeDisabled();
  await action(page, commonEn.reportSelect);
  await modal(page).getByText(commonEn.reportCategory, { exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(page.locator(".report-category-chart")).toBeVisible();
  await action(page, commonEn.reportSelect);
  await modal(page)
    .getByText(commonEn.reportUnresolvedExpenses, { exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(hits(page)).toHaveCount(0);
});
test("keyboard, mobile legend, zoom and report tab lifetimes preserve the current selected occurrence", async ({
  page,
  context,
}, testInfo) => {
  await setup(page, origins.get(context)!);
  await hits(page).first().focus();
  await page.keyboard.press("End");
  await expect(hits(page).last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(hits(page).last()).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(
    page.locator(".report-unresolved-legend [data-bill-key]"),
  ).toHaveCount(5);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportZoomIn, exact: true })
    .click();
  await close(page);
  expect(
    await page
      .locator(".report-unresolved-scroll")
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await action(page, commonEn.reportSelect);
  await modal(page)
    .getByText(commonEn.reportUnresolvedExpenses, { exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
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
  await expect(hits(page)).toHaveCount(5);
  await page.screenshot({
    path: testInfo.outputPath("unresolved-mobile.png"),
    fullPage: true,
  });
});
test("unresolved selection commits one transaction, resolves it and deletes through the shared confirmations", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await hits(page).first().click();
  await action(page, commonEn.addTransaction);
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$5.00");
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.transactions WHERE schedule_id='${id(63)}';`,
    ),
  ).toBe(1);
  await expect(page.locator(".report-unresolved-paid")).toHaveCount(0);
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
  await expect(page.locator(".report-unresolved-paid")).toHaveCount(1);
  expect(
    await state!.query(
      `SELECT jsonb_build_object('status',patch->>'status','paidDate',patch->>'paidDate') FROM public.occurrence_changes WHERE schedule_id='${id(63)}';`,
    ),
  ).toEqual({ status: "pending", paidDate: null });
  await action(page, commonEn.resolveOccurrence);
  await expect(hits(page)).toHaveCount(4);
  await hits(page).last().click();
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
  await expect(hits(page)).toHaveCount(3);
  expect(
    await state!.query(
      `SELECT jsonb_agg(status ORDER BY schedule_id) FROM public.history WHERE schedule_id IN ('${id(63)}','${id(67)}');`,
    ),
  ).toEqual(["resolved", "deleted"]);
  await page
    .locator(
      ".report-unresolved-legend [data-account-id] > div > .report-category-select",
    )
    .dblclick({ delay: 100 });
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.accountName,
      exact: true,
    }),
  ).toHaveValue("Checking");
  await close(page);
});
test("current authority closes unresolved editors and disables all financial actions after revocation", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await hits(page).first().dblclick({ delay: 100 });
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
