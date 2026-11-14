import { expect, type Page } from "@playwright/test";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import {
  settingsEn,
  settingsEs,
} from "../../packages/core/src/settings-catalog.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { fixedCalendarClock } from "./date-clock-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let errors: string[];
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
  page.locator("ion-modal.timezone-modal.show-modal");
const writes = () =>
  state!.requests.filter((value) => value.name === "fn_timezone_mutate");
const actual = () =>
  state!.query(
    `SELECT jsonb_build_array(timezone,version) FROM public.user_settings WHERE user_id='${id(1)}';`,
  );
async function competing(
  timezone: string,
  expectedVersion: number,
  requestId = id(19001),
) {
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_timezone_mutate(${json({ command: "timezone.set", requestId, expectedVersion, timezone })});COMMIT;`,
  );
}
for (const language of ["en", "es"] as const) {
  test(`${language} timezone stages, preserves discard focus and commits the accessible account choice`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    const settings = language === "en" ? settingsEn : settingsEs;
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    state = await createOnboardingFixture(language, true);
    await state.connect(page, origins.get(context)!, "/user/settings");
    const control = page
      .locator("#timezone")
      .getByRole("button", { name: settings.timezone, exact: true });
    await expect(control).toBeVisible();
    await expect(control).toHaveAccessibleDescription("UTC");
    await expect(control).toHaveAttribute("aria-haspopup", "dialog");
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(modal(page)).toBeVisible();
    await modal(page)
      .getByRole("button", { name: settings.timezoneTokyo, exact: true })
      .click();
    expect(writes()).toHaveLength(0);
    expect(await actual()).toEqual(["UTC", 1]);
    await page.keyboard.press("Escape");
    const unsaved = modal(page).getByRole("alertdialog");
    await expect(
      unsaved.getByRole("button", { name: labels.keepEditing, exact: true }),
    ).toBeFocused();
    await unsaved
      .getByRole("button", { name: labels.discard, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(control).toBeFocused();
    await control.click();
    await modal(page)
      .getByRole("button", { name: settings.timezoneTokyo, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: labels.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(control).toBeFocused();
    await expect(control).toHaveAccessibleDescription(settings.timezoneTokyo);
    expect(await actual()).toEqual(["Asia/Tokyo", 2]);
    expect(writes()).toHaveLength(1);
    await page.screenshot({ path: info.outputPath("timezone-settings.png") });
    await page.reload();
    await expect(control).toHaveAccessibleDescription(settings.timezoneTokyo);
    expect(writes()).toHaveLength(1);
  });
}
test("conflict refresh keeps the mounted dialog and chosen draft until explicit review", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!, "/user/settings");
  await page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneTokyo, exact: true })
    .click();
  await modal(page).evaluate((element) =>
    element.setAttribute("data-kept-draft", "true"),
  );
  await competing("America/New_York", 1);
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveAttribute("data-kept-draft", "true");
  await expect(modal(page)).toContainText(
    "The current timezone is Eastern Time (ET)",
  );
  await expect(
    modal(page).locator(".selection-modal-item-selected"),
  ).toContainText(settingsEn.timezoneTokyo);
  await expect(
    modal(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  expect(writes()).toHaveLength(1);
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneReview, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(await actual()).toEqual(["Asia/Tokyo", 3]);
  expect(writes()).toHaveLength(2);
  expect(writes()[1]!.request).toMatchObject({
    expectedVersion: 2,
    timezone: "Asia/Tokyo",
  });
  expect(writes()[1]!.request).not.toEqual(writes()[0]!.request);
});
test("lost response survives reload and exact replay cannot replace a later account timezone", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!, "/user/settings");
  state.loseNext("fn_timezone_mutate");
  const control = page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true });
  await control.click();
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneTokyo, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(
    modal(page).getByRole("button", {
      name: settingsEn.timezoneRetry,
      exact: true,
    }),
  ).toBeEnabled();
  const original = writes()[0]!.request;
  expect(await actual()).toEqual(["Asia/Tokyo", 2]);
  await competing("Europe/Paris", 2);
  await page.reload();
  await expect(control).toHaveAccessibleDescription(settingsEn.timezoneParis);
  await expect(control).toBeDisabled();
  state.holdNext("fn_timezone_mutate");
  const retry = page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezoneRetry, exact: true });
  await retry.click();
  await expect.poll(state.waiting).toBe(true);
  await expect(retry).toBeDisabled();
  expect(writes()).toHaveLength(2);
  expect(writes()[1]!.request).toEqual(original);
  state.release();
  await expect(retry).toHaveCount(0);
  await expect(control).toBeEnabled();
  await expect(control).toHaveAccessibleDescription(settingsEn.timezoneParis);
  expect(await actual()).toEqual(["Europe/Paris", 3]);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("essential-budget:timezone:v1:"),
      ),
    ),
  ).toEqual([]);
});
test("journal storage refusal blocks dispatch and explicit recovery keeps the selection", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("synthetic-timezone-storage", "blocked");
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        key.startsWith("essential-budget:timezone:v1:") &&
        localStorage.getItem("synthetic-timezone-storage") === "blocked"
      )
        throw new Error("Synthetic unavailable storage");
      original.call(this, key, value);
    };
  });
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!, "/user/settings");
  await page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneTokyo, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(
    modal(page).getByRole("button", {
      name: settingsEn.timezoneRecover,
      exact: true,
    }),
  ).toBeVisible();
  expect(writes()).toHaveLength(0);
  await page.evaluate(() =>
    localStorage.removeItem("synthetic-timezone-storage"),
  );
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneRecover, exact: true })
    .click();
  await expect(
    modal(page).locator(".selection-modal-item-selected"),
  ).toContainText(settingsEn.timezoneTokyo);
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(writes()).toHaveLength(1);
  expect(await actual()).toEqual(["Asia/Tokyo", 2]);
});
test("sign-out retires a held save and retains its exact journal without showing stale success", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!, "/user/settings");
  state.holdNext("fn_timezone_mutate");
  await page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: settingsEn.timezoneTokyo, exact: true })
    .click();
  await modal(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect.poll(state.waiting).toBe(true);
  const peer = await context.newPage();
  try {
    await peer.goto(origins.get(context)!);
    await peer.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith("essential-budget:auth:"))
          localStorage.removeItem(key);
    });
    await expect(modal(page)).toHaveCount(0);
    state.release();
    await expect(
      page.getByText(settingsEn.timezoneSaved, { exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("essential-budget:timezone:v1:"),
          ).length,
      ),
    ).toBe(1);
  } finally {
    await peer.close();
  }
});
test("an imported timezone remains visible and unchanged until an explicit supported choice", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `UPDATE public.user_settings SET timezone='Asia/Kolkata' WHERE user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await state.connect(page, origins.get(context)!, "/user/settings");
  const control = page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true });
  await expect(control).toHaveAccessibleDescription("Asia/Kolkata");
  await control.click();
  await expect(
    modal(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  expect(writes()).toHaveLength(0);
  expect(await actual()).toEqual(["Asia/Kolkata", 1]);
});

for (const instant of ["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"]) {
  test(`timezone updates today's calendar date across the daylight-saving boundary at ${instant}`, async ({
    page,
    context,
  }) => {
    await fixedCalendarClock(page, new Date(instant));
    await page.setViewportSize({ width: 1440, height: 900 });
    state = await createOnboardingFixture("en", true);
    await state.query(`INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES('${id(30)}','${budget}','Checking','checking',10000,1);
      INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES('${id(40)}','${budget}','Food','expense',1);
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES('${id(50)}','${budget}','${id(30)}','${id(40)}','Boundary flow',1);
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(60)}','${budget}','${id(50)}',1250,'one-time','2026-11-01');SELECT to_jsonb(true);`);
    await competing("America/New_York", 1);
    await state.connect(page, origins.get(context)!, "/user/settings");
    await page
      .locator("#timezone")
      .getByRole("button", { name: settingsEn.timezone, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: settingsEn.timezoneHawaii, exact: true })
      .click();
    await modal(page)
      .getByRole("button", { name: commonEn.save, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await page.goto(`${origins.get(context)!}/budgets/${budget}/planner`);
    await expect(page.locator(".planner-grid")).toContainText("Boundary flow");
    await (
      await toolbarControl(
        page,
        commonEn.plannerCalendarView,
        commonEn.moreOptions,
      )
    ).click();
    await expect(page.locator(".fc-day-today")).toHaveAttribute(
      "data-date",
      "2026-10-31",
    );
    expect(
      await state.query(
        `SELECT jsonb_build_array((SELECT balance FROM public.accounts WHERE id='${id(30)}'),amount,one_time_date) FROM public.schedules WHERE id='${id(60)}';`,
      ),
    ).toEqual([10000, 1250, "2026-11-01"]);
    expect(writes()).toHaveLength(1);
  });
}
