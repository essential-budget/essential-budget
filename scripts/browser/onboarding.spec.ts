import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import {
  commonEn,
  commonEs,
  errorsEn,
  errorsEs,
} from "../../packages/core/src/catalogs.js";
import { budgetCommandSchema } from "../../packages/core/src/budgets.js";
import { onboardingCommandSchema } from "../../packages/core/src/onboarding.js";
import { claims, id, json } from "../tests/mutation-fixture.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
test.afterEach(async ({ context }) => {
  try {
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const screen = (page: Page) =>
  page.locator("ion-modal.welcome-modal.show-modal");
async function choices(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await screen(page)
    .getByRole("button", { name: labels.welcomeGetStarted, exact: true })
    .click();
  await expect(
    screen(page).getByText(labels.welcomePlanHelp, { exact: true }),
  ).toBeVisible();
  await screen(page)
    .getByRole("button", { name: labels.welcomeContinue, exact: true })
    .click();
  await screen(page)
    .getByRole("button", { name: labels.welcomeBudgetFirst, exact: false })
    .click();
}
async function sample(
  page: Page,
  language: "en" | "es" = "en",
  currency = "USD",
) {
  const labels = language === "en" ? commonEn : commonEs;
  await choices(page, language);
  await screen(page)
    .getByRole("button", { name: labels.welcomeSampleTitle, exact: false })
    .click();
  await screen(page)
    .getByLabel(labels.budgetName, { exact: true })
    .fill(labels.welcomeSampleName);
  if (currency !== "USD") {
    await expect(screen(page).locator("ion-select")).toBeVisible();
    if (language === "en")
      await screen(page)
        .locator("ion-select")
        .getByRole("button")
        .press("Enter");
    else await screen(page).locator("ion-select").click();
    const alert = page.locator("ion-alert");
    await alert
      .getByRole("radio", { name: currency, exact: true })
      .click({ timeout: 5000 });
    await alert
      .getByRole("button", { name: labels.welcomeContinue, exact: true })
      .click({ timeout: 5000 });
  }
  await screen(page)
    .getByLabel(labels.welcomeStartDate, { exact: true })
    .fill("2028-01-31");
  await screen(page)
    .getByRole("button", { name: labels.welcomeCreateSample, exact: true })
    .click();
}

test("welcome Skip persists, returns directly to choices after reload, and manual cancellation creates no budget", async ({
  page,
  context,
}, info) => {
  state = await createOnboardingFixture();
  await page.setViewportSize({ width: 393, height: 852 });
  await state.connect(page, origins.get(context)!);
  await expect(
    screen(page).getByRole("heading", { name: commonEn.welcomeHeading }),
  ).toBeVisible();
  await screen(page).evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations({ subtree: true })
        .map((animation: { finished: Promise<unknown> }) => animation.finished),
    );
  });
  await page.screenshot({ path: info.outputPath("welcome-intro.png") });
  await screen(page)
    .getByRole("button", { name: commonEn.welcomeGetStarted, exact: true })
    .click();
  await expect(screen(page).getByText(commonEn.welcomePlanHelp)).toBeVisible();
  await expect(
    screen(page)
      .locator(".eb-toolbar-right")
      .getByRole("button", { name: commonEn.welcomeBack, exact: true }),
  ).toBeVisible();
  await expect(
    screen(page).getByLabel(commonEn.welcomeRelax, { exact: true }),
  ).toBeVisible();
  expect(
    await screen(page)
      .locator("fieldset")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("welcome-features.png") });
  await screen(page)
    .getByRole("button", { name: commonEn.welcomeBack, exact: true })
    .click();
  await screen(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(screen(page)).toHaveCount(0);
  await expect(page.getByTestId("empty-budgets")).toBeVisible();
  expect(await state.state()).toEqual({
    welcome: true,
    selected: null,
    budgets: 0,
    accounts: 0,
    categories: 0,
    flows: 0,
    schedules: 0,
    completions: 1,
    samples: 0,
  });
  await page.reload();
  await expect(
    screen(page).getByRole("heading", { name: commonEn.welcomeChoose }),
  ).toBeVisible();
  await expect(screen(page).getByText(commonEn.welcomeHeading)).toHaveCount(0);
  await expect(
    screen(page).getByRole("button", {
      name: commonEn.welcomeReceiptsFirst,
      exact: false,
    }),
  ).toBeDisabled();
  await screen(page)
    .getByRole("button", { name: commonEn.welcomeBudgetFirst, exact: false })
    .click();
  await screen(page)
    .getByRole("button", { name: commonEn.welcomeManualTitle, exact: false })
    .click();
  const manual = page.locator("ion-modal.show-modal");
  await expect(
    manual.getByLabel(commonEn.budgetName, { exact: true }),
  ).toBeVisible();
  await manual
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(page.getByTestId("empty-budgets")).toBeVisible();
  expect(await state.state()).toMatchObject({
    budgets: 0,
    completions: 1,
    samples: 0,
  });
});
for (const language of ["en", "es"] as const) {
  test(`${language} explicit sample creates the complete graph in the chosen currency and selects it`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    const currency = language === "en" ? "JPY" : "BHD";
    state = await createOnboardingFixture(language);
    await state.connect(page, origins.get(context)!);
    await test.step("Select sample options and submit", () =>
      sample(page, language, currency));
    await expect(screen(page)).toHaveCount(0);
    const row = page.getByRole("button", {
      name: new RegExp(labels.welcomeSampleName),
    });
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await expect(row).toHaveText(labels.welcomeSampleName);
    const committed = z
      .object({ selected: z.string().uuid() })
      .passthrough()
      .parse(await state.state());
    expect(
      await state.query(
        `SELECT to_jsonb(currency) FROM public.budgets WHERE id='${committed.selected}';`,
      ),
    ).toBe(currency);
    expect(committed).toMatchObject({
      welcome: true,
      budgets: 1,
      accounts: 1,
      categories: 44,
      flows: 30,
      schedules: 31,
      completions: 0,
      samples: 1,
    });
    const request = budgetCommandSchema.parse(
      state.requests.find((value) => value.name === "fn_budget_mutate")
        ?.request,
    );
    expect(request).toMatchObject({
      command: "budget.sample",
      input: {
        currency,
        language,
        startDate: "2028-01-31",
        name: labels.welcomeSampleName,
      },
    });
    await page.screenshot({ path: info.outputPath(`sample-${language}.png`) });
    await page.reload();
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await expect(screen(page)).toHaveCount(0);
    expect(await state.state()).toEqual(committed);
  });
}
test("a lost sample response survives reload and replays the exact request without duplicate data", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture();
  state.loseNext("fn_budget_mutate");
  await state.connect(page, origins.get(context)!);
  await sample(page);
  await expect(screen(page).getByRole("alert")).toHaveText(
    errorsEn.transport_outcome_unknown,
  );
  await expect(
    screen(page).getByText(commonEn.welcomeSamplePending),
  ).toBeVisible();
  await expect(
    screen(page).getByRole("button", { name: commonEn.retry, exact: true }),
  ).toBeEnabled();
  const first = state.requests.find(
    (value) => value.name === "fn_budget_mutate",
  )?.request;
  expect(await state.state()).toMatchObject({
    budgets: 1,
    samples: 1,
    welcome: true,
  });
  await page.reload();
  await expect(screen(page)).toHaveCount(0);
  await expect(page.getByText(commonEn.budgetUnconfirmed)).toBeVisible();
  await page.getByRole("button", { name: commonEn.retry, exact: true }).click();
  await expect(page.getByText(commonEn.budgetUnconfirmed)).toHaveCount(0);
  await expect
    .poll(() =>
      state?.requests
        .filter((value) => value.name === "fn_budget_mutate")
        .map((value) => value.request),
    )
    .toEqual([first, first]);
  expect(await state.state()).toMatchObject({
    budgets: 1,
    accounts: 1,
    categories: 44,
    flows: 30,
    schedules: 31,
    samples: 1,
  });
});
for (const language of ["en", "es"] as const) {
  test(`${language} closing confirms persisted Skip, blocks dismissal while pending, and retries a lost receipt`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    const errors = language === "en" ? errorsEn : errorsEs;
    state = await createOnboardingFixture(language);
    state.withholdChanges();
    state.loseNext("fn_onboarding_complete");
    state.holdNext("fn_onboarding_complete");
    await state.connect(page, origins.get(context)!);
    await screen(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect.poll(() => state?.waiting()).toBe(true);
    await expect(
      screen(page).getByRole("button", { name: labels.close, exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(screen(page)).toBeVisible();
    state.release();
    await expect(screen(page).getByRole("alert")).toHaveText(
      errors.transport_outcome_unknown,
    );
    await screen(page)
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(screen(page)).toHaveCount(0);
    const requests = state.requests
      .filter((value) => value.name === "fn_onboarding_complete")
      .map((value) => onboardingCommandSchema.parse(value.request));
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(await state.state()).toMatchObject({
      welcome: true,
      budgets: 0,
      completions: 1,
      samples: 0,
    });
  });
}
test("existing budgets bypass welcome even before introduction completion", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await expect(
    page.getByRole("grid", { name: commonEn.budgets }),
  ).toBeVisible();
  await expect(screen(page)).toHaveCount(0);
  expect(await state.state()).toMatchObject({
    welcome: false,
    budgets: 1,
    completions: 0,
    samples: 0,
  });
});
test("sign-out in another tab removes a pending welcome and ignores its late response", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture();
  state.holdNext("fn_onboarding_complete");
  await state.connect(page, origins.get(context)!);
  await screen(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect.poll(() => state?.waiting()).toBe(true);
  const second = await context.newPage();
  await second.goto(origins.get(context)! + "/preferences");
  await second.evaluate(
    (reference) =>
      localStorage.removeItem(`essential-budget:auth:${reference}`),
    browserConnection.projectReference,
  );
  await expect(screen(page)).toHaveCount(0);
  state.release();
  await expect(page.getByRole("grid", { name: commonEn.budgets })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: commonEn.signIn, exact: true }),
  ).toBeVisible();
  expect(await state.state()).toMatchObject({
    welcome: true,
    budgets: 0,
    completions: 1,
  });
  await second.close();
});

test("remote welcome completion refreshes settings while preserving the current sample draft and navigation", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture();
  const realtime = await state.connect(page, origins.get(context)!);
  await choices(page);
  await screen(page)
    .getByRole("button", { name: commonEn.welcomeSampleTitle, exact: false })
    .click();
  await screen(page)
    .getByLabel(commonEn.budgetName, { exact: true })
    .fill("Retained synthetic draft");
  await expect.poll(realtime.count).toBeGreaterThan(0);
  const reads = state.requests.filter(
    (value) => value.name === "fn_session_bootstrap",
  ).length;
  await state.query(
    `BEGIN;${claims()}SELECT public.fn_onboarding_complete(${json({ command: "onboarding.complete", requestId: id(799) })});COMMIT;`,
  );
  realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect
    .poll(
      () =>
        state?.requests.filter((value) => value.name === "fn_session_bootstrap")
          .length,
    )
    .toBeGreaterThan(reads);
  await expect(
    screen(page).getByLabel(commonEn.budgetName, { exact: true }),
  ).toHaveValue("Retained synthetic draft");
  for (let index = 0; index < 4; index++)
    await screen(page)
      .getByRole("button", { name: commonEn.welcomeBack, exact: true })
      .click();
  await expect(
    screen(page).getByRole("heading", { name: commonEn.welcomeHeading }),
  ).toBeVisible();
  await expect(
    screen(page).getByRole("button", {
      name: commonEn.welcomeBack,
      exact: true,
    }),
  ).toHaveCount(0);
  await screen(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(screen(page)).toHaveCount(0);
  expect(await state.state()).toMatchObject({
    welcome: true,
    budgets: 0,
    completions: 1,
  });
  expect(
    state.requests.filter((value) => value.name === "fn_onboarding_complete"),
  ).toEqual([]);
});
