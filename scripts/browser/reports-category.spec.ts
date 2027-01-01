import { expect, type Page, type Locator } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { openFromToolbar } from "./toolbar-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { fixedCalendarClock } from "./date-clock-fixture.js";

declare const DOMPoint: {
  new (
    x: number,
    y: number,
  ): {
    x: number;
    y: number;
    matrixTransform(matrix: unknown): { x: number; y: number };
  };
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
const modal = (page: Page) => page.locator("ion-modal.show-modal");
const chart = (page: Page) => page.locator(".report-category-chart");
const segments = (page: Page, kind?: string) =>
  chart(page).locator(
    kind ? `g[data-node-kind="${kind}"]` : "g[data-node-kind]",
  );
type Labels = typeof commonEn | typeof commonEs;
async function action(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
}
async function close(page: Page, labels: Labels = commonEn) {
  await modal(page)
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}
async function doubleClickArc(page: Page, target: Locator) {
  const point = await target.evaluate((element) => {
    const path = element as typeof element & {
      getBBox(): { x: number; y: number; width: number; height: number };
      getScreenCTM(): unknown;
      isPointInFill(point: { x: number; y: number }): boolean;
    };
    const box = path.getBBox(),
      matrix = path.getScreenCTM()!;
    for (let x = 1; x < 20; x++)
      for (let y = 1; y < 20; y++) {
        const local = new DOMPoint(
          box.x + (box.width * x) / 20,
          box.y + (box.height * y) / 20,
        );
        const screen = local.matrixTransform(matrix);
        if (
          path.isPointInFill(local) &&
          path.ownerDocument.elementFromPoint(screen.x, screen.y) === path
        )
          return { x: screen.x, y: screen.y };
      }
    throw new Error("No visible point inside the selected arc");
  });
  await page.mouse.dblclick(point.x, point.y, { delay: 100 });
}
async function setCheckbox(page: Page, name: string, checked: boolean) {
  const control = modal(page).getByRole("checkbox", { name, exact: true });
  if ((await control.isChecked()) !== checked) await control.click();
  await expect(control).toBeChecked({ checked });
}
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  range = false,
  orphan = false,
) {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Recorded checking','checking',10000,1);
    INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order) VALUES
      ('${id(40)}','${budget}','Recorded food','expense',NULL,1),('${id(41)}','${budget}','Meals','expense','${id(40)}',2),('${id(42)}','${budget}','Salary','income',NULL,3);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order) VALUES
      ('${id(50)}','${budget}','${id(30)}','${id(40)}','Groceries',${range},1),
      ('${id(51)}','${budget}','${id(30)}','${id(41)}','Meal budget',true,2),
      ('${id(52)}','${budget}','${id(30)}','${id(40)}','Archived purchase',false,3),
      ('${id(53)}','${budget}','${id(30)}','${id(42)}','Payday',false,4),
      ('${id(54)}','${budget}','${id(30)}','${id(40)}','Prior purchase',false,5);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
      ('${id(60)}','${budget}','${id(50)}',1500,'one-time','2026-11-10'),
      ('${id(61)}','${budget}','${id(51)}',1000,'one-time','2026-11-12'),
      ('${id(62)}','${budget}','${id(52)}',750,'one-time','2026-11-01'),
      ('${id(63)}','${budget}','${id(53)}',5000,'one-time','2026-11-05'),
      ('${id(64)}','${budget}','${id(54)}',500,'one-time','2026-10-01');
    BEGIN;${claims()}
    SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId',v.flow,'scheduleId',v.schedule,'position',1,'expectedFlowVersion',1,'paidDate',NULL))
      FROM (VALUES ('${id(52)}','${id(62)}'),('${id(54)}','${id(64)}')) AS v(flow,schedule);
    COMMIT;
    UPDATE public.accounts SET name='Checking' WHERE id='${id(30)}';
    UPDATE public.categories SET name='Food' WHERE id='${id(40)}';
    UPDATE public.flows SET name='Current archived flow' WHERE id='${id(52)}';
    SELECT to_jsonb(true);`);
  if (orphan)
    await state.query(
      `DELETE FROM public.flows WHERE id='${id(52)}'; SELECT to_jsonb(true);`,
    );
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/reports/category`,
  );
  const labels = language === "en" ? commonEn : commonEs;
  await expect(
    page.getByRole("heading", { name: labels.reportCategory, exact: true }),
  ).toBeVisible();
  await action(page, labels.reportChangePeriod);
  await modal(page)
    .getByText(labels.reportPeriod_monthly, { exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(segments(page, "event")).toHaveCount(3);
  return realtime;
}

for (const language of ["en", "es"] as const) {
  test(`${language} category chart preserves frozen History and commits shared event edits`, async ({
    page,
    context,
  }, testInfo) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(page, origins.get(context)!, language);
    await expect(page.locator(".report-category-total")).toContainText(
      language === "en" ? "$32.50" : "32,50",
    );
    await expect(page.locator(".report-category-legend")).toContainText(
      "Recorded checking",
    );
    const archived = segments(page, "event").getByRole("button", {
      name: /Archived purchase/,
    });
    await archived.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".report-category-center")).toContainText(
      labels.historyResolved,
    );
    await action(page, labels.reportOpenSelection);
    await expect(modal(page)).toContainText("Archived purchase");
    await expect(modal(page)).toContainText("Recorded checking");
    await expect(modal(page)).toContainText("Recorded food");
    await expect(modal(page)).not.toContainText("Current archived flow");
    await close(page, labels);
    await doubleClickArc(
      page,
      segments(page, "event").getByRole("button", { name: /Groceries/ }),
    );
    await expect(modal(page)).toBeVisible();
    await modal(page)
      .getByRole("textbox", { name: labels.scheduleAmount, exact: true })
      .fill(language === "en" ? "$20.00" : "20,00");
    await modal(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page.locator(".report-category-total")).toContainText(
      language === "en" ? "$37.50" : "37,50",
    );
    expect(
      await state!.query(
        `SELECT to_jsonb(patch->'amount') FROM public.occurrence_changes WHERE schedule_id='${id(60)}';`,
      ),
    ).toBe(2000);
    await action(page, labels.plannerPrevious);
    await expect(segments(page, "event")).toHaveCount(1);
    await expect(
      chart(page).getByRole("button", { name: /Prior purchase/ }),
    ).toHaveCount(2);
    await action(page, labels.plannerToday);
    await expect(segments(page, "event")).toHaveCount(3);
    await page.screenshot({
      path: testInfo.outputPath(`category-${language}.png`),
      fullPage: true,
    });
  });
}

test("all level settings retain weights, archived identity and retry inside the active dialog", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  const levels = [
    commonEn.reportShowAccounts,
    commonEn.reportShowCategories,
    commonEn.reportShowSubcategories,
    commonEn.reportShowFlows,
  ];
  await action(page, commonEn.reportSettings);
  for (let mask = 0; mask < 32; mask++) {
    for (let index = 0; index < 4; index++)
      await setCheckbox(page, levels[index]!, Boolean(mask & (1 << index)));
    await setCheckbox(page, commonEn.reportShowEvents, Boolean(mask & 16));
    const kinds = await segments(page).evaluateAll((nodes) =>
      [
        ...new Set(nodes.map((node) => node.getAttribute("data-node-kind"))),
      ].sort(),
    );
    const expected =
      (mask & 15) === 0
        ? []
        : [
            ...["account", "category", "subcategory", "flow"].filter(
              (_, index) => mask & (1 << index),
            ),
            ...(mask & 16 ? ["event"] : []),
          ].sort();
    expect(kinds).toEqual(expected);
    await expect(page.locator(".report-category-total")).toContainText(
      "$32.50",
    );
    if (mask & 15) {
      const totals = await segments(page).evaluateAll(
        (nodes) =>
          nodes.filter((node) => Number(node.getAttribute("data-amount")) > 0)
            .length,
      );
      expect(totals).toBeGreaterThan(0);
    }
  }
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let fail = true;
    prototype.setItem = function (key, value) {
      if (fail && key.startsWith("preferences:v1:")) {
        fail = false;
        throw new Error("Synthetic settings failure");
      }
      return original.call(this, key, value);
    };
  });
  await modal(page)
    .getByRole("checkbox", { name: commonEn.reportShowAccounts, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toHaveCount(0);
  await close(page);
  await expect(segments(page, "account")).toHaveCount(0);
  await page.reload();
  await expect(segments(page, "account")).toHaveCount(0);
  await expect(segments(page, "event")).toHaveCount(3);
});

test("report choice survives generic entry while explicit links choose their own report", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSelect);
  await modal(page)
    .getByText(commonEn.reportAccountBalances, { exact: true })
    .click();
  await expect(page).toHaveURL(/\/reports\/account-balance$/);
  await expect(page.locator(".report-balance-series")).toHaveCount(2);
  await action(page, commonEn.reportSelect);
  await modal(page).getByText(commonEn.reportCategory, { exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/category$/);
  await page.goto(`${origins.get(context)!}/budgets/${budget}/reports`);
  await expect(page).toHaveURL(/\/reports\/category$/);
  await expect(segments(page, "event")).toHaveCount(3);
  await page.goto(
    `${origins.get(context)!}/budgets/${budget}/reports/account-balance`,
  );
  await expect(page.locator(".report-balance-series")).toHaveCount(2);
});

async function selectNode(page: Page, kind: string, name: string) {
  const target = segments(page, kind).getByRole("button", {
    name: new RegExp(`^${name}:`),
  });
  if ((await target.getAttribute("aria-pressed")) !== "true")
    await target.press("Enter");
  await expect(target).toHaveAttribute("aria-pressed", "true");
}
async function save(page: Page) {
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}

test("account, category, parent-flow and new-flow editors publish committed category changes", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  for (const [kind, name, field, updated] of [
    ["account", "Checking", commonEn.accountName, "Updated checking"],
    ["category", "Food", commonEn.categoryName, "Updated food"],
  ]) {
    await selectNode(page, kind!, name!);
    await action(page, commonEn.reportOpenSelection);
    await modal(page)
      .getByRole("textbox", { name: field!, exact: true })
      .fill(updated!);
    await save(page);
    await expect(
      segments(page, kind).getByRole("button", {
        name: new RegExp(`^${updated}:`),
      }),
    ).toBeVisible();
  }
  await doubleClickArc(
    page,
    segments(page, "event").getByRole("button", { name: /Groceries/ }),
  );
  await modal(page)
    .getByRole("button", { name: commonEn.occurrenceParent, exact: true })
    .click();
  await expect(
    page.locator("ion-modal.flow-form-dialog.show-modal"),
  ).toBeVisible();
  await expect(modal(page)).toHaveCount(1);
  await modal(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("Updated groceries");
  await save(page);
  await expect(
    segments(page, "event").getByRole("button", { name: /Updated groceries/ }),
  ).toBeVisible();
  await action(page, commonEn.createFlow);
  await modal(page)
    .getByRole("textbox", { name: commonEn.flowName, exact: true })
    .fill("New report expense");
  for (const [field, name] of [
    [commonEn.gridCategory, "Updated food"],
    [commonEn.gridAccount, "Updated checking"],
  ]) {
    await page
      .locator("ion-modal.flow-form-dialog.show-modal")
      .getByRole("button", { name: field!, exact: true })
      .click();
    const selection = page.locator("ion-modal.selection-modal.show-modal");
    await selection.getByRole("button", { name: new RegExp(name!) }).click();
    await expect(selection).toHaveCount(0);
  }
  await modal(page)
    .getByRole("textbox", { name: commonEn.scheduleAmount, exact: true })
    .fill("$5.00");
  await save(page);
  await expect(
    segments(page, "event").getByRole("button", { name: /New report expense/ }),
  ).toBeVisible();
  await expect(page.locator(".report-category-total")).toContainText("$37.50");
  expect(
    await state!.query(
      `SELECT jsonb_build_object('account',(SELECT name FROM public.accounts WHERE id='${id(30)}'),'category',(SELECT name FROM public.categories WHERE id='${id(40)}'),'flow',(SELECT name FROM public.flows WHERE id='${id(50)}'),'created',(SELECT s.amount FROM public.flows f JOIN public.schedules s ON s.flow_id=f.id WHERE f.name='New report expense'));`,
    ),
  ).toEqual({
    account: "Updated checking",
    category: "Updated food",
    flow: "Updated groceries",
    created: 500,
  });
  await expect(page.locator(".report-category-legend")).toContainText(
    "Recorded checking",
  );
  await expect(page.locator(".report-category-legend")).toContainText(
    "Recorded food",
  );
});

test("resolution Add stages one editor, commits its payment once and preserves resolved and deleted History", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!, "en", true);
  await selectNode(page, "event", "Groceries");
  await action(page, commonEn.addTransaction);
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$15.00");
  await close(page);
  expect(
    state!.requests.filter((row) => row.name === "fn_occurrence_save"),
  ).toEqual([]);
  await action(page, commonEn.resolveOccurrence);
  await expect(modal(page)).toContainText(commonEn.resolveNoTransactionsHelp);
  await modal(page)
    .getByRole("button", { name: commonEn.addTransaction, exact: true })
    .click();
  await expect(
    page.locator("ion-modal.occurrence-form-dialog.show-modal"),
  ).toBeVisible();
  await expect(modal(page)).toHaveCount(1);
  await expect(
    modal(page).getByRole("textbox", {
      name: commonEn.transactionAmount,
      exact: true,
    }),
  ).toHaveValue("$15.00");
  await save(page);
  await selectNode(page, "event", "Groceries");
  await action(page, commonEn.resolveOccurrence);
  await expect(page.locator(".report-category-total")).toContainText("$32.50");
  await expect
    .poll(async () =>
      state!.query(
        `SELECT to_jsonb(count(*)) FROM public.history WHERE schedule_id='${id(60)}';`,
      ),
    )
    .toBe(1);
  await selectNode(page, "event", "Meal budget");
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
  await expect(page.locator(".report-category-total")).toContainText("$22.50");
  expect(
    await state!.query(
      `SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'archived',(SELECT count(*) FROM public.transactions WHERE history_id IS NOT NULL),'open',(SELECT count(*) FROM public.transactions WHERE history_id IS NULL),'history',(SELECT jsonb_agg(jsonb_build_object('status',status,'amount',amount) ORDER BY schedule_id) FROM public.history WHERE schedule_id IN ('${id(60)}','${id(61)}')));`,
    ),
  ).toEqual({
    balance: 7250,
    archived: 1,
    open: 0,
    history: [
      { status: "resolved", amount: -1500 },
      { status: "deleted", amount: -1000 },
    ],
  });
});

test("recorded orphan groups inspect frozen members and retain their handoff through refresh or revocation", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!, "en", false, true);
  await selectNode(page, "flow", "Groceries");
  await openFromToolbar(
    page,
    commonEn.reportDeleteSelection,
    commonEn.moreOptions,
  );
  await expect(
    page.locator("ion-modal.flow-delete-dialog.show-modal"),
  ).toBeVisible();
  await close(page);
  expect(
    await state!.query(`SELECT to_jsonb(count(*)) FROM public.history;`),
  ).toBe(2);
  await selectNode(page, "flow", "Archived purchase");
  await expect(
    page.getByRole("button", {
      name: commonEn.reportDeleteSelection,
      exact: true,
    }),
  ).toBeDisabled();
  const broadcast = () =>
    realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "budget", id: budget },
      reason: "queue-overflow",
    });
  async function openMemberDuringRefresh(revoke: boolean) {
    await action(page, commonEn.reportOpenSelection);
    await expect(modal(page)).toContainText(commonEn.reportRecordedGroup);
    const recordedGroup = modal(page).filter({
      hasText: commonEn.reportRecordedGroup,
    });
    const member = modal(page).getByRole("button", {
      name: /Archived purchase/,
    });
    // Hover waits for presentation to finish. The actual click then precedes
    // the subscription's scheduled read while dismissal remains in flight.
    await member.hover();
    state!.holdNext("fn_budget_occurrences_read", true);
    try {
      broadcast();
      await member.click();
      await expect.poll(() => state!.waiting()).toBe(true);
      await expect(recordedGroup).toHaveCount(0);
      if (revoke) {
        await state!.query(
          `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
        );
        broadcast();
      }
    } finally {
      state!.release();
    }
  }
  await openMemberDuringRefresh(false);
  await expect(
    page.locator("ion-modal.history-detail-dialog.show-modal"),
  ).toBeVisible();
  await expect(modal(page)).toHaveCount(1);
  await expect(modal(page)).toContainText("Recorded checking");
  await expect(modal(page)).toContainText("Recorded food");
  await close(page);
  await openMemberDuringRefresh(true);
  await expect(segments(page)).toHaveCount(0);
  await expect(modal(page)).toHaveCount(0);
});

test("revoked editing leaves category inspection available and full revocation closes scoped dialogs", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await selectNode(page, "event", "Groceries");
  await action(page, commonEn.reportOpenSelection);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(modal(page)).toHaveCount(0);
  await selectNode(page, "event", "Groceries");
  for (const name of [
    commonEn.createFlow,
    commonEn.addTransaction,
    commonEn.resolveOccurrence,
    commonEn.reportDeleteSelection,
  ])
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
  await action(page, commonEn.reportOpenSelection);
  await expect(modal(page)).toContainText("$15.00");
  await expect(
    modal(page).getByRole("button", { name: commonEn.save, exact: true }),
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
  await expect(segments(page)).toHaveCount(0);
  expect(
    state!.requests.filter((row) => row.name === "fn_occurrence_save"),
  ).toEqual([]);
});

test("mobile selection, zoom and returning through financial tabs retain one active report", async ({
  page,
  context,
}, testInfo) => {
  await setup(page, origins.get(context)!);
  await action(page, commonEn.reportSelect);
  await modal(page).getByText(commonEn.reportCategory, { exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await page
    .locator(
      '.financial-navigation:visible ion-segment-button[value="planner"]',
    )
    .click();
  await expect(page).toHaveURL(/\/planner(?:\/grid)?$/);
  await expect(
    page.getByRole("button", { name: commonEn.reportSelect, exact: true }),
  ).toHaveCount(0);
  await page
    .locator(
      '.financial-navigation:visible ion-segment-button[value="reports"]',
    )
    .click();
  await expect(page).toHaveURL(/\/reports\/category$/);
  await expect(
    page.getByRole("button", { name: commonEn.reportSelect, exact: true }),
  ).toHaveCount(1);
  await expect(segments(page, "event")).toHaveCount(3);
  await action(page, commonEn.switchDark);
  await expect(page.locator("html")).toHaveClass(/ion-palette-dark/);
  await page.setViewportSize({ width: 393, height: 900 });
  await expect(page.locator(".report-layout")).toHaveClass(
    /report-layout-mobile/,
  );
  const svg = chart(page).locator('svg[role="group"]');
  await selectNode(page, "event", "Archived purchase");
  await expect(
    page.locator(
      '.report-category-legend [data-node-kind="event"] .report-category-select[aria-pressed="true"]',
    ),
  ).toHaveCount(1);
  await action(page, commonEn.reportOpenSelection);
  await expect(modal(page)).toContainText("Recorded checking");
  await close(page);
  const width = Number(await svg.getAttribute("width"));
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportZoomIn, exact: true })
    .click();
  await close(page);
  await expect
    .poll(async () => Number(await svg.getAttribute("width")))
    .toBeGreaterThan(width);
  await action(page, commonEn.reportSettings);
  await modal(page)
    .getByRole("button", { name: commonEn.reportResetZoom, exact: true })
    .click();
  await close(page);
  await expect
    .poll(async () => Number(await svg.getAttribute("width")))
    .toBe(width);
  await expect(svg.locator("pattern rect")).toHaveAttribute(
    "fill-opacity",
    "0.4",
  );
  await page.screenshot({
    path: testInfo.outputPath("category-mobile-dark.png"),
    fullPage: true,
  });
});
