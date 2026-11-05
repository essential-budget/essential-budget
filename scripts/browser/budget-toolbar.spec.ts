import { expect } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, id } from "../tests/mutation-fixture.js";

test.use({
  syntheticGateway: true,
  hasTouch: true,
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
for (const language of ["en", "es"] as const) {
  test(`${language} narrow toolbar keeps actions reachable and dismisses overflow before opening a feature`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await page.setViewportSize({ width: 320, height: 852 });
    await state.connect(page, origins.get(context)!);
    await page
      .getByRole("button", { name: "Synthetic original", exact: true })
      .click();
    const toolbar = page.locator(".eb-toolbar").first();
    const fits = () =>
      toolbar.evaluate((root) => {
        const bounds = root.getBoundingClientRect();
        return [
          ...root.querySelectorAll(
            ".eb-toolbar-left > button, .eb-toolbar-right > button",
          ),
        ].every((button) => {
          const rect = button.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right;
        });
      });
    await expect.poll(fits).toBe(true);
    const more = page.getByRole("button", {
      name: labels.moreOptions,
      exact: true,
    });
    await expect(more).toBeVisible();
    await expect(
      page.getByRole("button", { name: labels.editBudget, exact: true }),
    ).toHaveCount(0);
    await more.focus();
    await page.keyboard.press("Enter");
    const menu = page.locator("ion-modal.eb-toolbar-overflow-modal.show-modal");
    await expect(
      menu.getByRole("heading", { name: labels.moreOptions, exact: true }),
    ).toBeVisible();
    await expect(
      menu.getByRole("button", { name: labels.createBudget, exact: true }),
    ).toBeEnabled();
    await menu
      .getByRole("button", { name: labels.editBudget, exact: true })
      .click();
    const edit = page.locator("ion-modal.budget-form-dialog.show-modal");
    await expect(
      edit.getByRole("textbox", { name: labels.budgetName, exact: true }),
    ).toBeVisible();
    await expect(menu).toBeHidden();
    await edit.getByRole("button", { name: labels.close, exact: true }).click();
    await expect(edit).toBeHidden();
    await more.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    await more.click();
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 852 });
    await expect(menu).toBeHidden();
    await expect(
      page.getByRole("button", { name: labels.budgetBackupTitle, exact: true }),
    ).toBeFocused();
    await expect(more).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: labels.editBudget, exact: true }),
    ).toBeVisible();
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 320, height: 852 });
    await expect(more).toBeVisible();
    await page.locator("html").evaluate((root) => {
      root.style.setProperty("--user-font-scale", "32px");
      root.style.setProperty("--user-font-scale-factor", "2");
    });
    await expect.poll(fits).toBe(true);
    await more.click();
    await expect(
      menu.getByRole("button", { name: labels.gridSettings, exact: true }),
    ).toBeVisible();
    const close = menu.getByRole("button", { name: labels.close, exact: true });
    const closeBounds = await close.boundingBox();
    expect(closeBounds).not.toBeNull();
    expect(closeBounds!.x).toBeGreaterThanOrEqual(0);
    expect(closeBounds!.x + closeBounds!.width).toBeLessThanOrEqual(320);
    await close.click();
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    await more.tap();
    await menu
      .getByRole("button", { name: labels.gridSettings, exact: true })
      .tap();
    const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
    await expect(settings).toBeVisible();
    await expect(menu).toBeHidden();
    await settings
      .getByRole("button", { name: labels.close, exact: true })
      .tap();
    await expect(settings).toBeHidden();
    await page.screenshot({
      path: info.outputPath("narrow-toolbar-large-text.png"),
    });
  });
}
test("viewer actions remain disabled in overflow and its hidden measurement copies cannot receive focus", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await page.setViewportSize({ width: 320, height: 852 });
  await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await page
    .getByRole("button", { name: commonEn.moreOptions, exact: true })
    .click();
  const menu = page.locator("ion-modal.eb-toolbar-overflow-modal.show-modal");
  await expect(
    menu.getByRole("button", { name: commonEn.editBudget, exact: true }),
  ).toBeDisabled();
  await expect(
    menu.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toBeDisabled();
  expect(
    state.requests.filter((request) => request.name === "fn_budget_mutate"),
  ).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.keyboard.press("Tab");
  expect(
    await page
      .locator("body")
      .evaluate((root) =>
        Boolean(
          root.ownerDocument.activeElement?.closest(".eb-toolbar-measure"),
        ),
      ),
  ).toBe(false);
});

test("an open overflow reflects revoked editing rights before any action can run", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await page.setViewportSize({ width: 320, height: 852 });
  const realtime = await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .tap();
  await page
    .getByRole("button", { name: commonEn.moreOptions, exact: true })
    .tap();
  const menu = page.locator("ion-modal.eb-toolbar-overflow-modal.show-modal");
  await expect(
    menu.getByRole("button", { name: commonEn.editBudget, exact: true }),
  ).toBeEnabled();
  await expect.poll(realtime.count).toBe(1);
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(
    menu.getByRole("button", { name: commonEn.editBudget, exact: true }),
  ).toBeDisabled();
  await expect(
    menu.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toBeDisabled();
  await expect(menu).toBeVisible();
  expect(
    state.requests.filter((request) => request.name === "fn_budget_mutate"),
  ).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});
