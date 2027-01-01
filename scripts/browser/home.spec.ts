import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferencesSchema } from "../../packages/core/src/localization.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, id } from "../tests/mutation-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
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
const cards = (page: Page) => page.locator(".home-card:visible");
const modal = (page: Page) =>
  page.locator("ion-modal.budget-click-settings.show-modal");
async function stored(page: Page) {
  const raw = await page.evaluate(
    () =>
      Object.entries(localStorage).find(
        ([key]) =>
          key.startsWith("preferences:v1:") && !key.endsWith(":anonymous"),
      )?.[1],
  );
  return raw ? preferencesSchema.parse(JSON.parse(raw)) : undefined;
}
async function seed(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(`
    INSERT INTO public.receipts(id,budget_id,currency,merchant_raw) VALUES
    ('${id(120)}','${budget}','JPY','Synthetic shop'),('${id(121)}','${budget}','JPY',NULL);
    INSERT INTO public.shopping_lists(id,budget_id,name) VALUES ('${id(220)}','${budget}','Synthetic list');
    INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(320)}','${budget}','Synthetic recipe');
    INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES ('${id(401)}','${id(1)}','Synthetic theme','{}'),('${id(402)}','${id(2)}','Hidden theme','{}');
    INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES ('${id(501)}','${id(1)}','Synthetic icons');
    SELECT to_jsonb(true);`);
}
for (const language of ["en", "es"] as const) {
  test(`${language} Home retains seven cards, one scoped aggregate and accessible saved destinations`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await seed(language);
    await state!.connect(page, origins.get(context)!, "/");
    await expect(cards(page)).toHaveCount(7);
    await expect(cards(page).nth(1)).toContainText("Synthetic shop");
    await expect(cards(page).nth(1)).toContainText(labels.homeReceipt);
    await expect(cards(page).nth(1)).toContainText("Synthetic original");
    await expect(cards(page).nth(4)).toContainText("Synthetic theme");
    await expect(page.getByText("Hidden theme", { exact: true })).toHaveCount(
      0,
    );
    await expect(cards(page).locator(".card-title-text")).toHaveText([
      labels.budgets,
      labels.homeRecentReceipts,
      labels.homeRecentShoppingLists,
      labels.homeRecentRecipes,
      labels.homeThemes,
      labels.homeIconSets,
      labels.homeNotifications,
    ]);
    expect(
      state!.requests.filter((r) => r.name === "fn_session_bootstrap"),
    ).toHaveLength(1);
    // Foreground convergence owns its budget refresh; Home adds one aggregate per published snapshot.
    await expect
      .poll(
        () =>
          state!.requests.filter((r) => r.name === "fn_home_dashboard_read")
            .length -
          state!.requests.filter((r) => r.name === "fn_budgets_read").length,
      )
      .toBe(1);
    for (const request of state!.requests.filter(
      (r) => r.name === "fn_home_dashboard_read",
    ))
      expect(request.request).toEqual({ recentLimit: 10 });
    await info.attach("initial-home-requests", {
      body: JSON.stringify(state!.requests),
      contentType: "application/json",
    });
    for (let index = 1; index < 6; index++) {
      await expect(
        cards(page).nth(index).locator(".card-header-arrow"),
      ).toBeDisabled();
      await expect(cards(page).nth(index)).toContainText(
        labels.homeLaterFeature,
      );
    }
    await expect(
      cards(page).nth(6).locator(".card-header-arrow"),
    ).toBeEnabled();
    await expect(cards(page).nth(6)).toContainText(labels.notificationsEmpty);
    await expect(cards(page).nth(6)).not.toContainText(labels.homeLaterFeature);
    await expect(cards(page).nth(6).locator("ion-badge")).toHaveText("0");
    await page.screenshot({
      path: info.outputPath("home.png"),
      fullPage: true,
    });
    const settings = page.getByRole("button", {
      name: labels.homeBudgetSettings,
      exact: true,
    });
    await settings.click();
    await expect(
      modal(page).getByRole("radio", {
        name: labels.homePlannerGrid,
        exact: true,
      }),
    ).toBeChecked();
    await modal(page)
      .getByRole("radio", { name: labels.homePlannerCalendar, exact: true })
      .click();
    await expect
      .poll(async () => (await stored(page))?.budgetDestination)
      .toEqual({ kind: "calendar" });
    await expect(
      modal(page).getByRole("button", { name: labels.save, exact: true }),
    ).toHaveCount(0);
    await modal(page)
      .getByRole("radio", { name: labels.homeCharts, exact: true })
      .click();
    await expect(modal(page).getByRole("radio")).toHaveCount(8);
    await modal(page)
      .getByRole("radio", { name: labels.reportCashflowBars, exact: true })
      .click();
    await expect
      .poll(async () => (await stored(page))?.budgetDestination)
      .toEqual({ kind: "report", report: "cashflow-bars" });
    await page.screenshot({ path: info.outputPath("destination.png") });
    await modal(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(settings).toBeFocused();
    await page.reload();
    await expect(cards(page).nth(1)).toContainText("Synthetic shop");
    await cards(page)
      .first()
      .getByRole("button", { name: "Synthetic original", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/budgets/${budget}/reports/cashflow-bars$`),
    );
    await expect(page.locator(".home-card:visible")).toHaveCount(0);
    await expect(page.getByText("Synthetic shop", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByText("Synthetic theme", { exact: true }),
    ).toHaveCount(0);
  });
}

test("Home storage failure restores the committed radio and permits one explicit retry", async ({
  page,
  context,
}) => {
  await seed();
  await state!.connect(page, origins.get(context)!, "/");
  await page
    .getByRole("button", { name: commonEn.homeBudgetSettings, exact: true })
    .click();
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let writes = 0;
    prototype.setItem = function (key, value) {
      if (key.startsWith("preferences:v1:")) {
        original.call(
          this,
          "synthetic:home-preference-writes",
          String(++writes),
        );
        if (writes === 1)
          throw new Error("Synthetic preference storage failure");
      }
      return original.call(this, key, value);
    };
  });
  const grid = modal(page).getByRole("radio", {
    name: commonEn.homePlannerGrid,
    exact: true,
  });
  const calendar = modal(page).getByRole("radio", {
    name: commonEn.homePlannerCalendar,
    exact: true,
  });
  await calendar.click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await expect(grid).toBeChecked();
  await expect(calendar).not.toBeChecked();
  expect((await stored(page))?.budgetDestination).toBeUndefined();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("synthetic:home-preference-writes"),
    ),
  ).toBe("1");
  await calendar.click();
  await expect(calendar).toBeChecked();
  await expect(modal(page).getByRole("alert")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("synthetic:home-preference-writes"),
    ),
  ).toBe("2");
  expect((await stored(page))?.budgetDestination).toEqual({ kind: "calendar" });
  await calendar.focus();
  await calendar.press("ArrowUp");
  await expect(grid).toBeChecked();
  expect((await stored(page))?.budgetDestination).toEqual({ kind: "planner" });
  await modal(page).getByText(commonEn.homeCharts, { exact: true }).click();
  await modal(page)
    .getByText(commonEn.reportCashflowBars, { exact: true })
    .click();
  expect((await stored(page))?.budgetDestination).toEqual({
    kind: "report",
    report: "cashflow-bars",
  });
  expect(
    await page.evaluate(() =>
      localStorage.getItem("synthetic:home-preference-writes"),
    ),
  ).toBe("5");
});

test("Home aggregate error stays distinct from empty data and retries once", async ({
  page,
  context,
}) => {
  await seed();
  state!.loseBeforeNext("fn_home_dashboard_read");
  // The foreground budget refresh reloads Home and would clear its error first.
  state!.holdNext("fn_budgets_read");
  await state!.connect(page, origins.get(context)!, "/");
  await expect(page.getByTestId("home-card-error")).toHaveCount(5);
  await expect.poll(state!.waiting).toBe(true);
  await expect(cards(page).first()).toContainText("Synthetic original");
  expect(
    state!.requests.filter((r) => r.name === "fn_home_dashboard_read"),
  ).toHaveLength(1);
  await page
    .getByTestId("home-card-error")
    .first()
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  state!.release();
  await expect(page.getByTestId("home-card-error")).toHaveCount(0);
  await expect(cards(page).nth(1)).toContainText("Synthetic shop");
  expect(
    state!.requests.filter((r) => r.name === "fn_home_dashboard_read"),
  ).toHaveLength(2);
});

test("Home drops a delayed private summary after sign-out in another tab", async ({
  page,
  context,
}) => {
  await seed();
  state!.holdNext("fn_home_dashboard_read");
  await state!.connect(page, origins.get(context)!, "/");
  await expect.poll(() => state!.waiting()).toBe(true);
  const second = await context.newPage();
  await second.goto(origins.get(context)! + "/preferences");
  await second.evaluate(
    (reference) =>
      localStorage.removeItem(`essential-budget:auth:${reference}`),
    browserConnection.projectReference,
  );
  await expect(
    page.getByRole("button", { name: commonEn.signIn, exact: true }),
  ).toBeVisible();
  state!.release();
  await expect(page.getByText("Synthetic theme", { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByText("Synthetic shop", { exact: true })).toHaveCount(
    0,
  );
  await expect(cards(page)).toHaveCount(0);
  await second.close();
});

test("Home preserves an unavailable archived destination while opening the Planner fallback", async ({
  page,
  context,
}) => {
  await seed();
  await state!.connect(page, origins.get(context)!, "/");
  await expect(cards(page).nth(1)).toContainText("Synthetic shop");
  await page
    .getByRole("button", { name: commonEn.homeBudgetSettings, exact: true })
    .click();
  await modal(page)
    .getByRole("radio", { name: commonEn.homePlannerCalendar, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await page.evaluate(() => {
    const entry = Object.entries(localStorage).find(
      ([key]) =>
        key.startsWith("preferences:v1:") && !key.endsWith(":anonymous"),
    );
    if (!entry) throw new Error("Expected scoped preferences");
    localStorage.setItem(
      entry[0],
      JSON.stringify({
        ...JSON.parse(entry[1]),
        budgetDestination: { kind: "report", report: "receipt-recap" },
      }),
    );
  });
  await page.reload();
  await expect(cards(page).first().getByRole("status")).toHaveText(
    commonEn.homeDestinationUnavailable,
  );
  await cards(page)
    .first()
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/budgets/${budget}/planner/grid$`));
  expect((await stored(page))?.budgetDestination).toEqual({
    kind: "report",
    report: "receipt-recap",
  });
});

test("Home session refusal retires cached budgets and private summaries", async ({
  page,
  context,
}) => {
  await seed();
  state!.loseBeforeNext("fn_home_dashboard_read");
  // The foreground budget refresh reloads Home and would clear its error first.
  state!.holdNext("fn_budgets_read");
  await state!.connect(page, origins.get(context)!, "/");
  await expect(page.getByTestId("home-card-error")).toHaveCount(5);
  await expect.poll(state!.waiting).toBe(true);
  await state!.query(
    `DELETE FROM auth.sessions WHERE id='${id(101)}'; SELECT to_jsonb(true);`,
  );
  await page
    .getByTestId("home-card-error")
    .first()
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  state!.release();
  await expect(cards(page)).toHaveCount(0);
  await expect(
    page.getByText("Synthetic original", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("Synthetic theme", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: commonEn.switchGroup, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("enlarged Home titles reserve icon space and keep their actions inside each card", async ({
  page,
  context,
}, info) => {
  await seed();
  await state!.connect(page, origins.get(context)!, "/");
  await page
    .getByRole("button", { name: commonEn.homeBudgetSettings, exact: true })
    .click();
  await modal(page)
    .getByRole("radio", { name: commonEn.homePlannerCalendar, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  for (const language of ["en", "es"] as const)
    for (const width of [360, 393])
      for (const fontScale of [1.5, 2]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(
          ({ language, fontScale }) => {
            const entry = Object.entries(localStorage).find(([key]) =>
              key.startsWith("preferences:v1:"),
            );
            if (!entry) throw new Error("Expected scoped preferences");
            localStorage.setItem(
              entry[0],
              JSON.stringify({
                ...JSON.parse(entry[1]),
                language,
                fontScale,
                theme: "dark",
              }),
            );
          },
          { language, fontScale },
        );
        await page.reload();
        await expect(cards(page).nth(1)).toContainText("Synthetic shop");
        await expect(
          cards(page).first().locator(".card-title-text"),
        ).toHaveText(language === "en" ? commonEn.budgets : commonEs.budgets);
        await expect(page.locator("html")).toHaveCSS(
          "--user-font-scale-factor",
          String(fontScale),
        );
        for (const card of await cards(page).all()) {
          const icon = await card.locator(".card-header-icon").boundingBox();
          const title = await card.locator(".card-title-group").boundingBox();
          const bounds = await card.boundingBox();
          if (!icon || !title || !bounds)
            throw new Error("Expected rendered Home heading");
          expect(
            title.x,
            `${language}/${width}/${fontScale} title starts after icon`,
          ).toBeGreaterThanOrEqual(icon.x + icon.width);
          for (const action of await card
            .locator(".card-header-settings, .card-header-arrow")
            .all()) {
            const box = await action.boundingBox();
            if (!box) throw new Error("Expected rendered Home action");
            expect(box.x).toBeGreaterThanOrEqual(bounds.x);
            expect(box.x + box.width).toBeLessThanOrEqual(
              bounds.x + bounds.width,
            );
          }
        }
        if (language === "es" && width === 360 && fontScale === 2)
          await page.screenshot({
            path: info.outputPath("home-spanish-enlarged.png"),
          });
      }
});
