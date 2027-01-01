import { expect, type Page } from "@playwright/test";
import {
  commonEn,
  commonEs,
  errorsEn,
} from "../../packages/core/src/catalogs.js";
import {
  settingsEn,
  settingsEs,
} from "../../packages/core/src/settings-catalog.js";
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
  page.locator("ion-modal.device-reset-modal.show-modal");
const control = (page: Page) => page.locator("#clear-data").getByRole("button");
async function stored(page: Page) {
  const value = await page.evaluate(() =>
    Object.entries(localStorage).find(
      ([key]) =>
        key.startsWith("preferences:v1:") &&
        key.endsWith(":00000000-0000-4000-8000-000000000001"),
    ),
  );
  if (!value) throw Error("Expected current scoped preferences");
  return {
    key: value[0],
    preferences: preferencesSchema.parse(JSON.parse(value[1])),
  };
}
async function seed(page: Page, origin: string, language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.user_settings SET timezone='Asia/Tokyo' WHERE user_id='${id(1)}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES('${id(30)}','${budget}','Synthetic savings','savings',12345,1);SELECT to_jsonb(true);`);
  await state.connect(page, origin, "/user/settings");
  await expect(control(page)).toBeVisible();
  await page.locator("#theme").getByRole("switch").click();
  await expect
    .poll(async () => (await stored(page)).preferences.theme)
    .toBe("dark");
  const { key } = await stored(page);
  const current = language === "en" ? "es" : "en";
  await page.evaluate(
    ({ key, current }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          language: current,
          formatLocale: current === "en" ? "en-US" : "es-ES",
          theme: "dark",
          fontScale: 1.5,
          dateFormat: "long",
          budgetDestination: { kind: "calendar" },
          plannerPreferences: {},
          chartPreferences: {},
          plannerHeaderType: 3,
          maxEventsPerDay: null,
        }),
      );
    },
    { key, current },
  );
  await page.reload();
  await expect(control(page)).toBeVisible();
  return {
    key,
    current,
    labels: current === "en" ? commonEn : commonEs,
    settings: current === "en" ? settingsEn : settingsEs,
  };
}
async function sqlState() {
  return state!.query(
    `SELECT jsonb_build_object('settings',(SELECT to_jsonb(s) FROM public.user_settings s WHERE user_id='${id(1)}'),'budgets',(SELECT jsonb_agg(b ORDER BY id) FROM public.budgets b),'accounts',(SELECT jsonb_agg(a ORDER BY id) FROM public.accounts a));`,
  );
}
for (const language of ["en", "es"] as const) {
  test(`${language} scoped device reset confirms offline, preserves recovery data and adopts account defaults in place`, async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize({
      width: language === "en" ? 1440 : 393,
      height: 900,
    });
    const f = await seed(page, origins.get(context)!, language),
      before = await stored(page),
      beforeSql = await sqlState();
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
    for (const id of ["notifications", "connected-banks", "support"])
      await expect(page.locator(`#${id}`).getByRole("button")).toBeDisabled();
    await expect(page.locator("#privacy")).toContainText(
      f.labels.sharingBlockHelp,
    );
    await expect(page.locator("#privacy")).toContainText(
      f.labels.sharingBlocksEmpty,
    );
    await expect(page.locator("#privacy").getByRole("button")).toHaveCount(0);
    await expect(page.locator("#community-prices")).toHaveCount(0);
    await control(page).focus();
    await page.keyboard.press("Enter");
    await expect(modal(page)).toContainText(
      f.settings.resetPreferencesPreserved,
    );
    await page.keyboard.press("Escape");
    await expect(modal(page)).toHaveCount(0);
    await expect(control(page)).toBeFocused();
    expect(await stored(page)).toEqual(before);
    await page.locator("html").evaluate(async (html, key) => {
      const view = html.ownerDocument.defaultView!;
      localStorage.setItem(
        key.replace(/:[^:]+$/, ":another-profile"),
        "synthetic other preferences",
      );
      localStorage.setItem(
        "synthetic:pending-intent",
        "unconfirmed financial change",
      );
      localStorage.setItem(
        "synthetic:recovery-information",
        "protected synthetic recovery information",
      );
      sessionStorage.setItem("synthetic:active-job", "owned archive job");
      const cache = await view.caches.open("synthetic-reset-cache");
      await cache.put(
        "/synthetic-preserved",
        new Response("offline app content"),
      );
      const directory = await view.navigator.storage.getDirectory(),
        file = await directory.getFileHandle("synthetic-active-archive", {
          create: true,
        });
      const writer = await file.createWritable();
      await writer.write("retained archive bytes");
      await writer.close();
      html.setAttribute("data-reset-lifetime", "retained");
    }, f.key);
    const held = await page.evaluate(
      (key) =>
        Object.fromEntries(
          Object.entries(localStorage).filter(([name]) => name !== key),
        ),
      f.key,
    );
    const requests = state!.requests.length;
    await context.setOffline(true);
    expect(
      await page
        .locator("html")
        .evaluate((html) => html.ownerDocument.defaultView!.navigator.onLine),
    ).toBe(false);
    await control(page).click();
    await page.screenshot({ path: info.outputPath("reset-confirmation.png") });
    await modal(page)
      .getByRole("button", { name: f.settings.resetPreferences, exact: true })
      .click();
    await expect(modal(page)).toHaveCount(0);
    await expect(control(page)).toBeFocused();
    await expect(page.locator("#clear-data").getByRole("status")).toHaveText(
      language === "en"
        ? settingsEn.devicePreferencesReset
        : settingsEs.devicePreferencesReset,
    );
    const defaults = {
      language,
      formatLocale: language === "en" ? "en-US" : "es-ES",
      theme: "system",
    };
    expect((await stored(page)).preferences).toEqual(defaults);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    await expect(page.locator("html")).toHaveAttribute(
      "data-reset-lifetime",
      "retained",
    );
    expect(
      await page
        .locator("html")
        .evaluate((html) =>
          html.style.getPropertyValue("--user-font-scale-factor"),
        ),
    ).toBe("1");
    expect(
      await page.evaluate(
        (key) =>
          Object.fromEntries(
            Object.entries(localStorage).filter(([name]) => name !== key),
          ),
        f.key,
      ),
    ).toEqual(held);
    expect(
      await page.locator("html").evaluate(async (html) => {
        const view = html.ownerDocument.defaultView!;
        const cache = await view.caches.open("synthetic-reset-cache"),
          root = await view.navigator.storage.getDirectory();
        return {
          job: sessionStorage.getItem("synthetic:active-job"),
          cache: await (await cache.match("/synthetic-preserved"))?.text(),
          archive: await (
            await (
              await root.getFileHandle("synthetic-active-archive")
            ).getFile()
          ).text(),
        };
      }),
    ).toEqual({
      job: "owned archive job",
      cache: "offline app content",
      archive: "retained archive bytes",
    });
    expect(state!.requests).toHaveLength(requests);
    expect(await sqlState()).toEqual(beforeSql);
    await page.screenshot({ path: info.outputPath("reset-complete.png") });
    await context.setOffline(false);
    await page.reload();
    await expect(control(page)).toBeVisible();
    expect((await stored(page)).preferences).toEqual(defaults);
    await expect(page.locator("#timezone")).toContainText(
      language === "en" ? settingsEn.timezoneTokyo : settingsEs.timezoneTokyo,
    );
  });
}
test("device reset storage failure leaves values unchanged and permits one explicit retry", async ({
  page,
  context,
}) => {
  const f = await seed(page, origins.get(context)!, "es"),
    before = await stored(page);
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    let writes = 0;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        original.call(this, "synthetic:reset-writes", String(++writes));
        if (writes === 1) throw Error("Synthetic private failure");
      }
      original.call(this, name, value);
    };
  }, f.key);
  await control(page).click();
  await modal(page)
    .getByRole("button", { name: settingsEn.resetPreferences, exact: true })
    .click();
  await expect(modal(page).getByRole("alert")).toHaveText(
    errorsEn.preferences_save,
  );
  expect(await stored(page)).toEqual(before);
  await expect(page.locator("#clear-data").getByRole("status")).toHaveCount(0);
  await expect(
    page.getByText("Synthetic private failure", { exact: true }),
  ).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: settingsEn.resetPreferences, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect((await stored(page)).preferences).toEqual({
    language: "es",
    formatLocale: "es-ES",
    theme: "system",
  });
  expect(
    await page.evaluate(() => localStorage.getItem("synthetic:reset-writes")),
  ).toBe("2");
});
test("reset preserves an uncertain timezone request and its exact retry", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!, "/user/settings");
  state.loseNext("fn_timezone_mutate");
  await page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezone, exact: true })
    .click();
  const timezone = page.locator("ion-modal.timezone-modal.show-modal");
  await timezone
    .getByRole("button", { name: settingsEn.timezoneTokyo, exact: true })
    .click();
  await timezone
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(
    timezone.getByRole("button", {
      name: settingsEn.timezoneRetry,
      exact: true,
    }),
  ).toBeEnabled();
  const original = state.requests.filter(
    (value) => value.name === "fn_timezone_mutate",
  )[0]!.request;
  await page.reload();
  await expect(control(page)).toBeVisible();
  const journal = () =>
    page.evaluate(() =>
      Object.entries(localStorage).filter(([key]) =>
        key.startsWith("essential-budget:timezone:v1:"),
      ),
    );
  const held = await journal();
  expect(held).toHaveLength(1);
  await control(page).click();
  await modal(page)
    .getByRole("button", { name: settingsEn.resetPreferences, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(await journal()).toEqual(held);
  const retry = page
    .locator("#timezone")
    .getByRole("button", { name: settingsEn.timezoneRetry, exact: true });
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(
    state.requests
      .filter((value) => value.name === "fn_timezone_mutate")
      .map((value) => value.request),
  ).toEqual([original, original]);
  expect(await journal()).toEqual([]);
  expect(
    await state.query(
      `SELECT jsonb_build_array(timezone,version) FROM public.user_settings WHERE user_id='${id(1)}';`,
    ),
  ).toEqual(["Asia/Tokyo", 2]);
});
test("sign-out closes the reset confirmation without changing the previous profile", async ({
  page,
  context,
}) => {
  await seed(page, origins.get(context)!);
  const before = await stored(page);
  await control(page).click();
  await expect(modal(page)).toBeVisible();
  const peer = await context.newPage();
  try {
    await peer.goto(origins.get(context)!);
    await peer.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith("essential-budget:auth:"))
          localStorage.removeItem(key);
    });
    await expect(modal(page)).toHaveCount(0);
    expect(await stored(page)).toEqual(before);
  } finally {
    await peer.close();
  }
});

test("guest settings reset uses browser defaults without an account", async ({
  page,
  context,
}) => {
  await page.goto(origins.get(context)! + "/user/settings");
  await expect(control(page)).toBeVisible();
  await expect(page.locator("#clear-data")).toContainText(
    settingsEn.clearLocalDataDescription,
  );
  await page.locator("#theme").getByRole("switch").click();
  const guestPreferences = () =>
    page.evaluate(() =>
      Object.entries(localStorage)
        .filter(
          ([key]) =>
            key.startsWith("preferences:v1:") && key.endsWith(":guest"),
        )
        .map(([, value]) => JSON.parse(value) as unknown),
    );
  await expect
    .poll(guestPreferences)
    .toEqual([{ language: "en", formatLocale: "en-US", theme: "dark" }]);
  await control(page).click();
  await modal(page)
    .getByRole("button", { name: settingsEn.resetPreferences, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  expect(await guestPreferences()).toEqual([
    { language: "en", formatLocale: "en-US", theme: "system" },
  ]);
  expect(state).toBeUndefined();
});
