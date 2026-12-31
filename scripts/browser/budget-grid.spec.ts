import { expect, type Locator } from "@playwright/test";
import { preferencesSchema } from "../../packages/core/src/localization.js";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl, closeToolbarOverflow } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, id } from "../tests/mutation-fixture.js";

declare function requestAnimationFrame(
  callback: (time: number) => void,
): number;

async function settingsReady(modal: Locator) {
  // The visible dialog can precede Ionic's asynchronous reorder-gesture import.
  await expect
    .poll(() =>
      modal
        .locator("ion-reorder-group")
        .evaluate((group) => Boolean(Reflect.get(group, "gesture"))),
    )
    .toBe(true);
}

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
for (const language of ["en", "es"] as const) {
  test(`${language} grouped grid keeps sole-owner Shared state and persists column visibility, sizing and reset`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await state.query(
      `INSERT INTO public.budgets(id,name,currency,sharing_mode) VALUES ('${id(31)}','Synthetic shared','USD','shared');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(31)}','${id(1)}','owner');SELECT to_jsonb(true);`,
    );
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await state.connect(page, origins.get(context)!);
    const grid = page.getByTestId("budgets-data-grid");
    await expect(
      grid.getByText(labels.gridPersonal, { exact: true }),
    ).toBeVisible();
    await expect(
      grid.getByText(labels.gridShared, { exact: true }),
    ).toBeVisible();
    await expect(
      grid.getByRole("button", { name: "Synthetic shared", exact: true }),
    ).toBeVisible();
    expect(
      await state.query(
        `SELECT count(*) FROM public.budget_access WHERE budget_id='${id(31)}';`,
      ),
    ).toBe(1);
    await grid
      .getByRole("button", { name: "Synthetic original", exact: true })
      .click();
    await expect(
      await toolbarControl(page, labels.editBudget, labels.moreOptions),
    ).toBeEnabled();
    await closeToolbarOverflow(page, labels.close);
    await grid
      .getByRole("button", { name: "Synthetic original", exact: true })
      .click();
    await expect(
      await toolbarControl(page, labels.editBudget, labels.moreOptions),
    ).toBeDisabled();
    await closeToolbarOverflow(page, labels.close);
    await (
      await toolbarControl(page, labels.gridSettings, labels.moreOptions)
    ).click();
    const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
    await settingsReady(modal);
    await expect(
      modal.getByRole("radio", {
        name:
          language === "en" ? labels.gridFixedColumns : labels.gridFlexColumns,
        exact: true,
      }),
    ).toBeChecked();
    await modal
      .getByRole("checkbox", { name: labels.gridTheme, exact: true })
      .click();
    await expect(
      modal.getByRole("checkbox", { name: labels.gridTheme, exact: true }),
    ).not.toBeChecked();
    await page.screenshot({ path: info.outputPath("grid-settings.png") });
    await modal
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(page.locator("ion-modal.grid-settings-dialog")).toHaveCount(0);
    await expect(
      grid.getByRole("columnheader", { name: labels.gridTheme, exact: true }),
    ).toHaveCount(0);
    await expect(
      grid.getByRole("button", { name: "Synthetic shared", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      grid.getByRole("button", { name: "Synthetic shared", exact: true }),
    ).toBeVisible();
    await expect(
      grid.getByRole("columnheader", { name: labels.gridTheme, exact: true }),
    ).toHaveCount(0);
    await (
      await toolbarControl(page, labels.gridSettings, labels.moreOptions)
    ).click();
    await settingsReady(modal);
    await modal
      .getByRole("radio", { name: labels.gridFixedColumns, exact: true })
      .click();
    await modal
      .getByRole("button", { name: labels.gridAutoSize, exact: true })
      .click();
    await modal
      .getByRole("button", { name: labels.gridReset, exact: true })
      .click();
    await expect(
      modal.getByRole("checkbox", { name: labels.gridTheme, exact: true }),
    ).toBeChecked();
    await modal
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(page.locator("ion-modal.grid-settings-dialog")).toHaveCount(0);
    await expect(
      grid.getByRole("columnheader", { name: labels.gridTheme, exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath("grouped-grid.png") });
    expect(errors).toEqual([]);
    expect(
      await state.query(
        `SELECT to_jsonb(sharing_mode='personal') FROM public.budgets WHERE id='${budget}';`,
      ),
    ).toBe(true);
  });
}

test("budget dragging stays within its group and a lost reorder response replays the exact request", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `INSERT INTO public.budgets(id,name,currency,sharing_mode) VALUES ('${id(31)}','Second personal','USD','personal'),('${id(32)}','Shared trip','USD','shared');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(31)}','${id(1)}','owner'),('${id(32)}','${id(1)}','owner');SELECT to_jsonb(true);`,
  );
  await page.setViewportSize({ width: 1024, height: 852 });
  await state.connect(page, origins.get(context)!);
  const grid = page.getByTestId("budgets-data-grid");
  const row = (name: string) =>
    grid
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name, exact: true }) });
  await expect(row("Second personal").locator(".drag-handle")).not.toHaveClass(
    /disabled/,
  );
  const drag = async (from: string, to: string) => {
    const source = await row(from).locator(".drag-handle").boundingBox();
    const destination = await row(to).boundingBox();
    if (!source || !destination)
      throw new Error("Visible synthetic drag targets required");
    await page.mouse.move(
      source.x + source.width / 2,
      source.y + source.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      source.x + source.width / 2,
      destination.y + destination.height / 2,
      { steps: 12 },
    );
    await page.mouse.up();
  };
  const visibleOrder = () =>
    grid
      .locator(".ag-row:not(.header-row)")
      .evaluateAll((rows) =>
        [...rows]
          .sort(
            (a, b) =>
              a.getBoundingClientRect().top - b.getBoundingClientRect().top,
          )
          .map((row) => row.querySelector(".budget-name-cell")?.textContent),
      );
  const writes = () =>
    state!.requests.filter(
      (value) => value.name === "fn_budget_navigation_mutate",
    );
  await drag("Second personal", "Shared trip");
  expect(writes()).toHaveLength(0);
  await expect
    .poll(visibleOrder)
    .toEqual(["Synthetic original", "Second personal", "Shared trip"]);
  state.loseNext("fn_budget_navigation_mutate");
  await drag("Second personal", "Synthetic original");
  const uncertain = page
    .getByRole("status")
    .filter({ hasText: commonEn.budgetUnconfirmed });
  await expect(uncertain).toBeVisible();
  expect(writes()).toHaveLength(1);
  const original = writes()[0]!.request;
  state.holdNext("fn_budget_navigation_mutate");
  await uncertain
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect.poll(state.waiting).toBe(true);
  expect(writes()).toHaveLength(2);
  expect(writes()[1]!.request).toEqual(original);
  await expect(row("Second personal").locator(".drag-handle")).toHaveClass(
    /disabled/,
  );
  state.release();
  await expect(row("Second personal").locator(".drag-handle")).not.toHaveClass(
    /disabled/,
  );
  await expect(uncertain).toHaveCount(0);
  expect(writes()).toHaveLength(2);
  expect(writes()[1]!.request).toEqual(original);
  await expect
    .poll(visibleOrder)
    .toEqual(["Second personal", "Synthetic original", "Shared trip"]);
  await page.reload();
  await expect
    .poll(visibleOrder)
    .toEqual(["Second personal", "Synthetic original", "Shared trip"]);
  const first = grid.getByRole("button", {
    name: "Second personal",
    exact: true,
  });
  await first.focus();
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-pressed", "false");
});

test("grid settings show storage failures inside the dialog and retry without losing other preferences", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await page.setViewportSize({ width: 1024, height: 852 });
  await state.connect(page, origins.get(context)!);
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  const original = await page.evaluateHandle(() => Storage.prototype.setItem);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("preferences:v1:"))
        throw new DOMException(
          "Synthetic unavailable storage",
          "QuotaExceededError",
        );
      write.call(this, key, value);
    };
  });
  await page
    .getByRole("button", { name: commonEn.gridSettings, exact: true })
    .click();
  const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await modal
    .getByRole("checkbox", { name: commonEn.gridTheme, exact: true })
    .click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(
    modal.getByRole("checkbox", { name: commonEn.gridTheme, exact: true }),
  ).toBeChecked();
  await page.evaluate((write) => {
    Storage.prototype.setItem = write;
  }, original);
  await original.dispose();
  await modal
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal.getByRole("alert")).toHaveCount(0);
  await expect(
    modal.getByRole("checkbox", { name: commonEn.gridTheme, exact: true }),
  ).not.toBeChecked();
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await page.reload();
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("columnheader", { name: commonEn.gridTheme, exact: true }),
  ).toHaveCount(0);
});

test("a dropped column keeps its place when the budgets redraw in the same instant", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await page.setViewportSize({ width: 1024, height: 852 });
  await state.connect(page, origins.get(context)!);
  const grid = page.getByTestId("budgets-data-grid");
  const budget = grid.getByRole("button", {
    name: "Synthetic original",
    exact: true,
  });
  await expect(budget).toBeVisible();
  await expect(budget).toHaveAttribute("aria-pressed", "false");
  const savedOrder = () =>
    page.evaluate(() => {
      const value = Object.entries(localStorage).find(([key]) =>
        key.startsWith("preferences:v1:"),
      )?.[1];
      const layout = value
        ? (
            JSON.parse(value) as {
              gridLayouts?: { budgets?: { columns: { colId: string }[] } };
            }
          ).gridLayouts?.budgets
        : undefined;
      return layout?.columns.map((column) => column.colId);
    });
  const [from, to] = await Promise.all(
    [commonEn.gridBudget, commonEn.gridSharing].map((name) =>
      grid.getByRole("columnheader", { name, exact: true }).boundingBox(),
    ),
  );
  if (!from || !to) throw new Error("Visible header drag targets required");
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 10, to.y + to.height / 2, {
    steps: 16,
  });
  // Selecting the budget redraws the grid before it reports the drop.
  await budget.evaluate((button) => {
    (
      globalThis as unknown as {
        addEventListener(
          type: string,
          listener: () => void,
          options: { once: boolean },
        ): void;
      }
    ).addEventListener(
      "mouseup",
      () => (button as unknown as { click(): void }).click(),
      { once: true },
    );
  });
  await page.mouse.up();
  await expect(budget).toHaveAttribute("aria-pressed", "true");
  const moved = ["theme", "iconSet", "sharing", "name"];
  await expect.poll(savedOrder).toEqual(moved);
  await page.reload();
  await expect(budget).toBeVisible();
  await expect
    .poll(() =>
      grid.getByRole("columnheader").evaluateAll((headers) =>
        headers
          .map((header) => ({
            id: header.getAttribute("col-id"),
            left: header.getBoundingClientRect().left,
          }))
          .filter((header) => header.id !== "icon")
          .sort((a, b) => a.left - b.left)
          .map((header) => header.id),
      ),
    )
    .toEqual(moved);
});
test("native column widths, header dragging and settings ordering survive reload", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await page.setViewportSize({ width: 1024, height: 852 });
  await state.connect(page, origins.get(context)!);
  const grid = page.getByTestId("budgets-data-grid");
  await expect(
    grid.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toBeVisible();
  const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
  const settings = page.getByRole("button", {
    name: commonEn.gridSettings,
    exact: true,
  });
  await settings.click();
  await modal
    .getByRole("radio", { name: commonEn.gridFixedColumns, exact: true })
    .click();
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal).toBeHidden();
  const savedLayout = async () => {
    const value = await page.evaluate(
      () =>
        Object.entries(localStorage).find(([key]) =>
          key.startsWith("preferences:v1:"),
        )?.[1],
    );
    return value
      ? preferencesSchema.parse(JSON.parse(value)).gridLayouts?.budgets
      : undefined;
  };
  await expect
    .poll(async () => (await savedLayout())?.autoSizedOnce)
    .toBe(true);
  const header = grid.getByRole("columnheader", {
    name: commonEn.gridBudget,
    exact: true,
  });
  const before = await header.boundingBox();
  const grip = await header.locator(".ag-header-cell-resize").boundingBox();
  if (!before || !grip)
    throw new Error("Visible column resize handle required");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    grip.x + grip.width / 2 + 70,
    grip.y + grip.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await header.boundingBox())!.width))
    .toBe(Math.round(before.width + 70));
  await expect
    .poll(
      async () =>
        (await savedLayout())?.columns.find((column) => column.colId === "name")
          ?.width,
    )
    .toBe(Math.round(before.width + 70));
  await page.reload();
  await expect(header).toBeVisible();
  await expect
    .poll(async () => Math.round((await header.boundingBox())!.width))
    .toBe(Math.round(before.width + 70));
  const names = () =>
    grid.getByRole("columnheader").evaluateAll((headers) =>
      [...headers]
        .filter((element) => element.getAttribute("col-id") !== "icon")
        .sort(
          (a, b) =>
            a.getBoundingClientRect().left - b.getBoundingClientRect().left,
        )
        .map(
          (element) =>
            element.querySelector(".ag-header-cell-text")?.textContent,
        ),
    );
  await expect(
    grid.getByText(commonEn.gridPersonal, { exact: true }),
  ).toBeVisible();
  type Box = NonNullable<Awaited<ReturnType<typeof header.boundingBox>>>;
  const targets: { value: { from: Box; to: Box } | null } = { value: null };
  await expect
    .poll(async () => {
      const [from, to] = await Promise.all([
        header.locator(".ag-header-cell-text").boundingBox(),
        grid
          .getByRole("columnheader", {
            name: commonEn.gridSharing,
            exact: true,
          })
          .boundingBox(),
      ]);
      if (!from || !to) return false;
      // Columns slide into place after a resize, so wait until two readings agree.
      const settled =
        JSON.stringify(targets.value) === JSON.stringify({ from, to });
      targets.value = { from, to };
      return settled;
    })
    .toBe(true);
  if (!targets.value) throw new Error("Visible header drag targets required");
  const { from, to } = targets.value;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 10, to.y + to.height / 2, {
    steps: 16,
  });
  await page.mouse.up();
  const moved = [
    commonEn.gridTheme,
    commonEn.gridIconSet,
    commonEn.gridSharing,
    commonEn.gridBudget,
  ];
  await expect.poll(names).toEqual(moved);
  await expect
    .poll(async () =>
      (await savedLayout())?.columns.map((column) => column.colId),
    )
    .toEqual(["theme", "iconSet", "sharing", "name"]);
  await page.reload();
  await expect.poll(names).toEqual(moved);
  await settings.click();
  await modal
    .getByRole("checkbox", { name: commonEn.gridBudget, exact: true })
    .click({ trial: true });
  const source = await modal.locator("ion-reorder").last().boundingBox();
  const destination = await modal.locator("ion-reorder").first().boundingBox();
  if (!source || !destination)
    throw new Error("Visible settings reorder targets required");
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await expect(modal.locator("ion-item.reorder-selected")).toHaveCount(1);
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(
      destination.x + destination.width / 2,
      source.y +
        source.height / 2 +
        ((destination.y +
          destination.height / 2 -
          source.y -
          source.height / 2) *
          step) /
          8,
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  }
  await expect(
    modal.locator("ion-reorder-group > ion-item").first(),
  ).toHaveAttribute("style", /translateY\([1-9]/);
  await page.mouse.up();
  for (const name of [
    commonEn.gridBudget,
    commonEn.gridTheme,
    commonEn.gridIconSet,
    commonEn.gridSharing,
  ])
    await expect(
      modal.getByRole("checkbox", { name, exact: true }),
    ).toBeChecked();
  await expect(modal.locator("ion-reorder-group ion-label")).toHaveText([
    commonEn.gridBudget,
    commonEn.gridTheme,
    commonEn.gridIconSet,
    commonEn.gridSharing,
  ]);
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await page.reload();
  await expect
    .poll(names)
    .toEqual([
      commonEn.gridBudget,
      commonEn.gridTheme,
      commonEn.gridIconSet,
      commonEn.gridSharing,
    ]);
});
