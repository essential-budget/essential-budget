import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { preferencesSchema } from "../../packages/core/src/localization.js";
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
const modal = (page: Page) =>
  page.locator("ion-modal.selection-modal.show-modal");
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
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order)
      VALUES ('${id(30)}','${budget}','Checking','checking',10000,1);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order)
      VALUES ('${id(40)}','${budget}','Food','expense',1);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,spans_period,sort_order)
      VALUES ('${id(50)}','${budget}','${id(30)}','${id(40)}','Synthetic dated flow',false,1);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date)
      VALUES ('${id(60)}','${budget}','${id(50)}',1250,'one-time','2026-01-15');
    SELECT to_jsonb(true);`);
}
for (const language of ["en", "es"] as const) {
  test(`${language} date format stages, saves, survives reload and formats the flow editor`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    const title = language === "en" ? "Date Format" : "Formato de fecha";
    const short = language === "en" ? "Short (1/15/25)" : "Corto (15/1/25)";
    const long =
      language === "en"
        ? "Long (January 15, 2025)"
        : "Largo (15 de enero de 2025)";
    const medium =
      language === "en" ? "Medium (Jan 15, 2025)" : "Medio (15 ene 2025)";
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    await seed(language);
    await state!.connect(page, origins.get(context)!, "/user/settings");
    const card = page.locator("#date-format");
    const control = card.getByRole("button", { name: title, exact: true });
    await expect(control).toBeVisible();
    await expect(card).toContainText(short);
    await expect(control).toHaveAccessibleDescription(short);
    await expect(control).toHaveAttribute("aria-haspopup", "dialog");
    const sections = [
      ...(language === "en" ? ["accessibility"] : []),
      "theme",
      "timezone",
      "notifications",
      "date-format",
      "language",
      "privacy",
      "connected-banks",
      "support",
      "clear-data",
    ];
    await expect
      .poll(() =>
        page.locator(".settings-layout").evaluate((root) => ({
          toc: [...root.querySelectorAll(".settings-toc button")].map((node) =>
            node.getAttribute("data-section-id"),
          ),
          cards: [...root.querySelectorAll(".app-settings-page ion-card")].map(
            (node) => node.id,
          ),
        })),
      )
      .toEqual({ toc: sections, cards: sections });
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(modal(page)).toBeVisible();
    await modal(page).getByRole("button", { name: long, exact: true }).click();
    expect((await stored(page))?.dateFormat).toBeUndefined();
    await page.screenshot({ path: info.outputPath("date-format-dialog.png") });
    await modal(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(control).toBeFocused();
    await expect
      .poll(async () => (await stored(page))?.dateFormat)
      .toBe("long");
    await expect(card).toContainText(long);
    await expect(control).toHaveAccessibleDescription(long);
    await expect(page.locator("#language")).toContainText(
      language === "en" ? "October 17, 2026" : "17 de octubre de 2026",
    );
    await page.reload();
    await expect(card).toContainText(long);
    await control.click();
    await modal(page)
      .getByRole("button", { name: medium, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    const unsaved = modal(page).getByRole("alertdialog", {
      name: labels.unsaved,
    });
    await expect(unsaved).toBeVisible();
    await expect(
      unsaved.getByRole("button", { name: labels.keepEditing, exact: true }),
    ).toBeFocused();
    await unsaved
      .getByRole("button", { name: labels.keepEditing, exact: true })
      .click();
    await expect(unsaved).toHaveCount(0);
    await modal(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await unsaved
      .getByRole("button", { name: labels.discard, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    expect((await stored(page))?.dateFormat).toBe("long");
    await page.screenshot({
      path: info.outputPath("date-format-settings.png"),
    });
    await page.goto(`${origins.get(context)!}/budgets/${budget}/flows`);
    await page
      .getByTestId("flows-data-grid")
      .getByText("Synthetic dated flow", { exact: true })
      .dblclick();
    const flow = page.locator("ion-modal.flow-form-dialog.show-modal");
    await expect(flow).toBeVisible();
    await expect(
      flow
        .locator("ion-datetime-button")
        .first()
        .locator('[slot="date-target"]'),
    ).toHaveText(
      language === "en" ? "January 15, 2026" : "15 de enero de 2026",
    );
    await expect(
      flow.locator("ion-datetime-button").first().getByRole("button"),
    ).toHaveText(
      language === "en" ? "January 15, 2026" : "15 de enero de 2026",
    );
    await expect(flow).toContainText(
      language === "en" ? "January 15, 2026" : "15 de enero de 2026",
    );
    await page.screenshot({ path: info.outputPath("date-format-flow.png") });
    expect(
      state!.requests.filter((request) => request.name === "fn_flow_mutate"),
    ).toEqual([]);
    expect(
      await state!.query(
        `SELECT to_jsonb(one_time_date) FROM public.schedules WHERE id='${id(60)}';`,
      ),
    ).toBe("2026-01-15");
    await page.goto(`${origins.get(context)!}/budgets/${budget}/planner/grid`);
    await expect(
      page
        .locator(".planner-grid")
        .locator(`[row-id="${id(60)}:1"] .planner-due`),
    ).toHaveText(
      language === "en" ? "January 15, 2026" : "15 de enero de 2026",
    );
  });
}
test("date-format storage refusal keeps the dialog and committed value available for retry", async ({
  page,
  context,
}) => {
  await seed();
  await state!.connect(page, origins.get(context)!, "/user/settings");
  const card = page.locator("#date-format");
  await card.getByRole("button", { name: "Date Format", exact: true }).click();
  await modal(page)
    .getByRole("button", { name: "Medium (Jan 15, 2025)", exact: true })
    .click();
  await page.evaluate(() => {
    const prototype = Object.getPrototypeOf(localStorage) as {
      setItem: typeof localStorage.setItem;
    };
    const original = prototype.setItem;
    let writes = 0;
    prototype.setItem = function (key, value) {
      if (key.startsWith("preferences:v1:") && !key.endsWith(":anonymous")) {
        original.call(this, "synthetic:date-format-writes", String(++writes));
        if (writes === 1) throw Error("Synthetic private storage detail");
      }
      return original.call(this, key, value);
    };
  });
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await expect(
    page.getByText("Synthetic private storage detail", { exact: true }),
  ).toHaveCount(0);
  expect((await stored(page))?.dateFormat).toBeUndefined();
  await expect(card).toContainText("Short (1/15/25)");
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(card).toContainText("Medium (Jan 15, 2025)");
  expect((await stored(page))?.dateFormat).toBe("medium");
  expect(
    await page.evaluate(() =>
      localStorage.getItem("synthetic:date-format-writes"),
    ),
  ).toBe("2");
});

test("settings wait for the authenticated preference scope before accepting a draft", async ({
  page,
  context,
}) => {
  await seed();
  state!.holdNext("fn_session_bootstrap");
  await state!.connect(page, origins.get(context)!, "/user/settings");
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(page.locator("#date-format")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("status")).toContainText(
    commonEn.loading,
  );
  state!.release();
  const control = page
    .locator("#date-format")
    .getByRole("button", { name: "Date Format", exact: true });
  await control.click();
  await modal(page)
    .getByRole("button", { name: "Long (January 15, 2025)", exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect((await stored(page))?.dateFormat).toBe("long");
});
