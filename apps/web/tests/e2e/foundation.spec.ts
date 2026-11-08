import { expect, test } from "@playwright/test";
import { browserTestOrigins } from "./servers.js";

for (const width of [360, 768, 1280]) {
  test(`retained home cards preserve content and controls at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = `${browserTestOrigins.development}/tests/foundation-harness.html`;
    await page.goto(`${fixture}?state=filled&theme=dark&scale=1.5`);
    const card = page.locator(".home-card");
    await expect(card.getByRole("button", { name: "Household" })).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Go to Budgets" }),
    ).toBeInViewport();
    await expect(
      card.getByRole("button", { name: "Settings", exact: true }),
    ).toBeInViewport();
    expect(
      await card.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath("populated.png") });
    await page.goto(`${fixture}?state=empty&theme=light&scale=1.5`);
    await expect(
      card.getByRole("heading", { name: "No budgets yet" }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Create Budget" }),
    ).toBeVisible();
    await page.goto(`${fixture}?state=error&theme=light&scale=1.5`);
    await expect(
      card.getByRole("heading", { name: "Budgets unavailable" }),
    ).toBeVisible();
    await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(
      card.getByRole("heading", { name: "No budgets yet" }),
    ).toHaveCount(0);
    await page.goto(`${fixture}?state=loading`);
    await expect(card.getByRole("status", { name: "Loading…" })).toBeVisible();
    await expect(
      card.getByRole("heading", { name: "No budgets yet" }),
    ).toHaveCount(0);
  });
}

test("settings keep text scale scoped and restore device appearance", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${browserTestOrigins.web}/user/settings`);
  const slider = page.getByRole("slider", { name: "Accessibility" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByText("Text Size: 105%", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("font-size", "16.8px");
  await page.reload();
  await expect(page.locator("html")).toHaveCSS("font-size", "16.8px");
  await page.getByRole("switch", { name: "Light Mode", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/ion-palette-dark/);
  await page
    .getByRole("button", { name: "Use device appearance", exact: true })
    .click();
  await expect(page.locator("html")).not.toHaveClass(/ion-palette-dark/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/ion-palette-dark/);
});

test("200% phone text keeps the original header and card actions separate and reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(
    `${browserTestOrigins.development}/tests/foundation-harness.html?state=filled&scale=2&theme=dark`,
  );
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const settings = page
    .locator(".home-card")
    .getByRole("button", { name: "Settings", exact: true });
  const open = page.getByRole("button", { name: "Go to Budgets" });
  await expect(menu).toBeInViewport();
  await expect(settings).toBeInViewport();
  await expect(open).toBeInViewport();
  const left = await settings.boundingBox();
  const right = await open.boundingBox();
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
  expect(
    await page
      .locator(".home-card")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await menu.click();
  await expect(page.getByRole("dialog", { name: "Main Menu" })).toBeVisible();
  for (const [state, label] of [
    ["empty", "Create Budget"],
    ["error", "Try again"],
  ] as const) {
    await page.goto(
      `${browserTestOrigins.development}/tests/foundation-harness.html?state=${state}&scale=2&theme=dark`,
    );
    const action = page
      .locator(".home-card")
      .getByRole("button", { name: label, exact: true });
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport();
    await action.click();
  }
});

test("comparison fixture presents the standard sheet inside each viewport", async ({
  page,
}, info) => {
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(
      `${browserTestOrigins.development}/tests/foundation-harness.html?view=modal`,
    );
    await page.getByRole("button", { name: "Open comparison modal" }).click();
    const dialog = page.getByRole("dialog", { name: "Budget settings" });
    await expect(dialog).toBeVisible();
    // Ionic slots this light-DOM content into its shadow dialog wrapper.
    await expect(
      page.getByRole("heading", { name: "Budget settings", exact: true }),
    ).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeInViewport();
    await expect(page.getByText("Synthetic settings")).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`modal-${width}.png`) });
  }
});
