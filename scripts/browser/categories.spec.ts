import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { categoryCommandSchema } from "../../packages/core/src/categories.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

declare function requestAnimationFrame(
  callback: (timestamp: number) => void,
): number;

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
const form = (page: Page) =>
  page.locator("ion-modal.category-form-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_category_mutate")
    .map((value) => categoryCommandSchema.parse(value.request));
async function action(page: Page, name: string, language: "en" | "es" = "en") {
  await (
    await toolbarControl(
      page,
      name,
      language === "en" ? commonEn.moreOptions : commonEs.moreOptions,
    )
  ).click();
}
async function open(page: Page, origin: string, language: "en" | "es" = "en") {
  await state!.connect(page, origin);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await action(
    page,
    language === "en" ? commonEn.categories : commonEs.categories,
    language,
  );
  await expect(page).toHaveURL(origin + `/budgets/${budget}/categories`);
}
async function seed() {
  await state!
    .query(`INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order,icon_name) VALUES
    ('${id(40)}','${budget}','Housing','expense',NULL,10,'Home'),
    ('${id(41)}','${budget}','Rent','expense','${id(40)}',1,'Key'),
    ('${id(42)}','${budget}','Food','expense',NULL,20,'UtensilsCrossed'),
    ('${id(43)}','${budget}','Salary','income',NULL,30,'Wallet'); SELECT to_jsonb(true);`);
}
async function edit(page: Page, name = "Housing") {
  await page.getByRole("treeitem", { name, exact: true }).dblclick();
  await expect(form(page)).toBeVisible();
}
async function type(page: Page, name: string, language: "en" | "es" = "en") {
  await form(page).locator("ion-select").click();
  const alert = page.locator("ion-alert");
  await alert.getByRole("radio", { name, exact: true }).click();
  await alert
    .getByRole("button", {
      name:
        language === "en" ? commonEn.welcomeContinue : commonEs.welcomeContinue,
      exact: true,
    })
    .click();
  // Reopening the picker while it is still closing dismisses the new one.
  await expect(alert).toHaveCount(0);
}
async function save(page: Page, language: "en" | "es" = "en") {
  await form(page)
    .getByRole("button", {
      name: language === "en" ? commonEn.save : commonEs.save,
      exact: true,
    })
    .click();
}
async function editChild(version: number, name: string) {
  await state!.query(
    `BEGIN; ${claims()} SELECT public.fn_category_mutate(${json({ command: "category.update", requestId: id(500 + version), budgetId: budget, categoryId: id(41), expectedVersion: version, patch: { name } })}); COMMIT;`,
  );
}

for (const language of ["en", "es"] as const) {
  test(`${language} category setup creates a root and two-level subcategories through committed SQL`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    await open(page, origins.get(context)!, language);
    await expect(
      page.getByRole("heading", {
        name: labels.categoriesEmptyTitle,
        exact: true,
      }),
    ).toBeVisible();
    await action(page, labels.createCategory, language);
    await expect(
      form(page).getByRole("button", { name: labels.save, exact: true }),
    ).toBeDisabled();
    await expect(
      form(page).getByRole("textbox", {
        name: labels.categoryName,
        exact: true,
      }),
    ).toBeFocused();
    await form(page)
      .getByRole("textbox", { name: labels.categoryName, exact: true })
      .fill("Household");
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    await page
      .getByRole("treeitem", { name: "Household", exact: true })
      .click();
    await action(page, labels.createCategory, language);
    await expect(form(page)).toContainText(labels.categoryInheritedType);
    await expect(
      form(page).getByRole("button", {
        name: labels.categoryParent,
        exact: true,
      }),
    ).toContainText("Household");
    await form(page)
      .getByRole("textbox", { name: labels.categoryName, exact: true })
      .fill("Rent");
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    await page.getByRole("treeitem", { name: "Rent", exact: true }).click();
    await action(page, labels.createCategory, language);
    await expect(
      form(page).getByRole("button", {
        name: labels.categoryParent,
        exact: true,
      }),
    ).toContainText("Household");
    await form(page)
      .getByRole("textbox", { name: labels.categoryName, exact: true })
      .fill("Utilities");
    await save(page, language);
    await expect(form(page)).toHaveCount(0);
    expect(
      await state.query(
        `SELECT jsonb_agg(jsonb_build_object('name',c.name,'parent',p.name,'type',c.type,'version',c.version) ORDER BY c.name) FROM public.categories c LEFT JOIN public.categories p ON p.id=c.parent_id WHERE c.budget_id='${budget}';`,
      ),
    ).toEqual([
      { name: "Household", parent: null, type: "expense", version: 1 },
      { name: "Rent", parent: "Household", type: "expense", version: 1 },
      { name: "Utilities", parent: "Household", type: "expense", version: 1 },
    ]);
    expect(commands()).toHaveLength(3);
  });
}

test("a root type change commits its reviewed children and preserves their metadata", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  await expect(
    form(page).getByRole("button", {
      name: commonEn.categoryParent,
      exact: true,
    }),
  ).toBeDisabled();
  await expect(form(page)).toContainText(commonEn.categoryTypeCascade);
  await type(page, commonEn.categoryIncome);
  await form(page)
    .getByRole("textbox", { name: commonEn.categoryName, exact: true })
    .fill("Household income");
  await save(page);
  await expect(form(page)).toHaveCount(0);
  await expect(
    page
      .getByRole("tree", { name: commonEn.categoryIncomeGroup, exact: true })
      .getByRole("treeitem", { name: "Rent", exact: true }),
  ).toBeVisible();
  expect(commands()[0]).toMatchObject({
    command: "category.edit",
    expectedVersion: 1,
    children: [{ categoryId: id(41), expectedVersion: 1 }],
  });
  expect(
    await state.query(
      `SELECT jsonb_agg(jsonb_build_object('name',name,'type',type,'version',version,'icon',icon_name) ORDER BY id) FROM public.categories WHERE id IN ('${id(40)}','${id(41)}');`,
    ),
  ).toEqual([
    { name: "Household income", type: "income", version: 2, icon: "Home" },
    { name: "Rent", type: "income", version: 2, icon: "Key" },
  ]);
});

test("repeated child conflicts keep the root draft and require each complete current review", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  await type(page, commonEn.categoryIncome);
  await form(page)
    .getByRole("textbox", { name: commonEn.categoryName, exact: true })
    .fill("My retained draft");
  await editChild(1, "Changed child");
  await save(page);
  await expect(conflict(page)).toContainText("Changed child");
  await editChild(2, "Changed again");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict(page)).toContainText("Changed again");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(
    commands().map((command) =>
      command.command === "category.edit"
        ? command.children[0]?.expectedVersion
        : null,
    ),
  ).toEqual([1, 2, 3]);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(
    await state.query(
      `SELECT jsonb_agg(jsonb_build_object('name',name,'type',type,'version',version) ORDER BY id) FROM public.categories WHERE id IN ('${id(40)}','${id(41)}');`,
    ),
  ).toEqual([
    { name: "My retained draft", type: "income", version: 2 },
    { name: "Changed again", type: "income", version: 4 },
  ]);
});

for (const reload of [false, true])
  test(`a lost category subtree response is recovered exactly once ${reload ? "after reload" : "inside the form"}`, async ({
    page,
    context,
  }) => {
    state = await createOnboardingFixture("en", true);
    await seed();
    await open(page, origins.get(context)!);
    await edit(page);
    await type(page, commonEn.categoryIncome);
    state.loseNext("fn_category_mutate");
    await save(page);
    await expect(form(page).getByRole("status")).toContainText(
      commonEn.categoryUnconfirmed,
    );
    if (reload) {
      await page.reload();
      const pending = page
        .getByRole("status")
        .filter({ hasText: commonEn.categoryUnconfirmed });
      await expect(pending).toBeVisible();
      await pending
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
    } else {
      await expect(
        form(page).getByRole("textbox", {
          name: commonEn.categoryName,
          exact: true,
        }),
      ).toBeDisabled();
      await save(page);
      await expect(form(page)).toHaveCount(0);
    }
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: commonEn.categoryUnconfirmed }),
    ).toHaveCount(0);
    await expect.poll(() => commands().length).toBe(2);
    await expect(
      page.getByRole("button", { name: "Select Housing", exact: true }),
    ).toHaveAttribute("aria-roledescription", commonEn.categoryDragRole);
    expect(commands()).toHaveLength(2);
    expect(commands()[0]).toEqual(commands()[1]);
    expect(
      await state.query(
        `SELECT jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories WHERE id IN ('${id(40)}','${id(41)}')),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='category.edit'));`,
      ),
    ).toEqual({ versions: [2, 2], receipts: 1 });
  });

test("search preserves matching ancestors, expands a previously collapsed tree and retains keyboard selection", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Select Housing", exact: true })
    .click();
  await expect(
    page.getByRole("treeitem", { name: "Housing", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("button", { name: "Collapse Housing", exact: true })
    .click();
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.search, exact: true })
    .click();
  const search = page.getByRole("searchbox", {
    name: commonEn.searchBar,
    exact: true,
  });
  await search.fill("rent");
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("treeitem", { name: "Housing", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("treeitem", { name: "Food", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Housing", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(form(page)).toBeVisible();
  await expect(form(page)).toContainText(commonEn.categoryInheritedType);
});

test("parent choices retain same-type top-level scope and detach a child without retyping it", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page, "Rent");
  await form(page)
    .getByRole("button", { name: commonEn.categoryParent, exact: true })
    .click();
  const picker = page.locator("ion-modal.selection-modal.show-modal");
  await expect(picker).toBeVisible();
  await expect(
    picker.getByRole("button", { name: "Salary", exact: true }),
  ).toHaveCount(0);
  await expect(
    picker.getByRole("button", { name: "Rent", exact: true }),
  ).toHaveCount(0);
  await picker
    .getByRole("button", { name: commonEn.categoryNoParent, exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(form(page)).not.toContainText(commonEn.categoryInheritedType);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state.query(
      `SELECT jsonb_build_object('parent',parent_id,'type',type,'version',version) FROM public.categories WHERE id='${id(41)}';`,
    ),
  ).toEqual({ parent: null, type: "expense", version: 2 });
});

test("category read failure stays distinct from empty setup and retries through the shared financial route", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.loseNext("fn_categories_read");
  await open(page, origins.get(context)!);
  const failure = page.getByRole("alert").filter({
    has: page.getByRole("button", {
      name: commonEn.backToBudgets,
      exact: true,
    }),
  });
  await expect(failure).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: commonEn.categoriesEmptyTitle,
      exact: true,
    }),
  ).toHaveCount(0);
  await failure
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    page.getByRole("treeitem", { name: "Housing", exact: true }),
  ).toBeVisible();
  await page.locator('ion-segment-button[value="accounts"]').click();
  await expect(page).toHaveURL(
    origins.get(context)! + `/budgets/${budget}/accounts`,
  );
  await expect(
    page.getByRole("heading", {
      name: commonEn.accountsEmptyTitle,
      exact: true,
    }),
  ).toBeVisible();
  await page.locator('ion-segment-button[value="categories"]').click();
  await expect(
    page.getByRole("treeitem", { name: "Housing", exact: true }),
  ).toBeVisible();
});

test("a viewer can inspect category details without any mutation controls", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await edit(page);
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.categoryName,
      exact: true,
    }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  await expect(
    form(page).getByRole("button", {
      name: commonEn.categoryParent,
      exact: true,
    }),
  ).toBeDisabled();
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: commonEn.createCategory, exact: true }),
  ).toBeDisabled();
  expect(commands()).toHaveLength(0);
});

test("a permission downgrade closes a category conflict and returns only read access", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  const realtime = await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await action(page, commonEn.categories);
  await edit(page);
  await type(page, commonEn.categoryIncome);
  await editChild(1, "Changed child");
  await save(page);
  await expect(conflict(page)).toBeVisible();
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  await edit(page);
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.categoryName,
      exact: true,
    }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state.query(
      `SELECT to_jsonb(type) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toBe("expense");
});

test("leaving a slow category opening drains its reads before returning", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.holdNext("fn_categories_read");
  await open(page, origins.get(context)!);
  await expect.poll(state.waiting).toBe(true);
  const home = page.getByRole("button", { name: commonEn.goHome, exact: true });
  // The previous page keeps its header until the transition ends.
  await expect(home).toHaveCount(1);
  await home.click();
  await expect(page).toHaveURL(origins.get(context)! + "/");
  state.release();
  await page
    .locator(".home-card")
    .getByRole("button", { name: commonEn.budgets, exact: true })
    .click();
  // Home lists the same budget and stays visible while the pages transition.
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("button", { name: "Synthetic original", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await action(page, commonEn.categories);
  await expect(
    page.getByRole("treeitem", { name: "Housing", exact: true }),
  ).toBeVisible();
  expect(commands()).toHaveLength(0);
});

test("a new child requires complete conflict review before the root can change type", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  await type(page, commonEn.categoryIncome);
  const created = await state.query(
    `BEGIN;${claims()}SELECT public.fn_category_mutate(${json({ command: "category.create", requestId: id(800), budgetId: budget, input: { name: "New reviewed child", type: "expense", parentId: id(40) } })});COMMIT;`,
  );
  expect(created).toBeTruthy();
  await save(page);
  await expect(conflict(page)).toContainText("New reviewed child");
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  const writes = commands();
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({
    children: [{ categoryId: id(41), expectedVersion: 1 }],
  });
  expect(
    writes[1]?.command === "category.edit" && writes[1].children,
  ).toHaveLength(2);
  expect(
    await state.query(
      `SELECT jsonb_agg(type ORDER BY id) FROM public.categories WHERE id='${id(40)}' OR parent_id='${id(40)}';`,
    ),
  ).toEqual(["income", "income", "income"]);
});

test("an offline category save keeps the draft editable and reconnecting saves the correction", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  const name = form(page).getByRole("textbox", {
    name: commonEn.categoryName,
    exact: true,
  });
  await name.fill("Offline draft");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "onLine", {
      get: () => false,
      configurable: true,
    }),
  );
  await save(page);
  await expect(name).toBeEnabled();
  await name.fill("Corrected draft");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "onLine", {
      get: () => true,
      configurable: true,
    }),
  );
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state.query(
      `SELECT to_jsonb(name) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toBe("Corrected draft");
});

test("category validation, icon selection and discard preserve the explicit draft", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  const name = form(page).getByRole("textbox", {
    name: commonEn.categoryName,
    exact: true,
  });
  await name.fill("  food  ");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toBeDisabled();
  await expect(form(page).getByRole("alert")).toContainText("food");
  await name.fill("Updated housing");
  await form(page)
    .getByRole("button", { name: commonEn.categoryIcon, exact: true })
    .click();
  const picker = page.locator("ion-modal.icon-picker-modal.show-modal");
  await picker.getByRole("button", { name: "Savings", exact: true }).click();
  await picker
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  const warning = form(page).getByRole("alertdialog");
  await warning
    .getByRole("button", { name: commonEn.keepEditing, exact: true })
    .click();
  await expect(name).toHaveValue("Updated housing");
  await expect(
    form(page).getByRole("button", {
      name: commonEn.categoryIcon,
      exact: true,
    }),
  ).toContainText("Savings");
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await warning
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await edit(page);
  await expect(name).toHaveValue("Housing");
});

test("financial dependencies refuse a subtree type change without losing its editable draft", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await state.query(`INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic account','checking',100);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(50)}','${budget}','${id(30)}','${id(41)}','Synthetic flow');SELECT to_jsonb(true);`);
  await open(page, origins.get(context)!);
  await edit(page);
  await type(page, commonEn.categoryIncome);
  await save(page);
  await expect(form(page).getByRole("alert")).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.categoryName,
      exact: true,
    }),
  ).toBeEnabled();
  expect(
    await state.query(
      `SELECT jsonb_agg(jsonb_build_object('type',type,'version',version) ORDER BY id) FROM public.categories WHERE id IN ('${id(40)}','${id(41)}');`,
    ),
  ).toEqual([
    { type: "expense", version: 1 },
    { type: "expense", version: 1 },
  ]);
  await type(page, commonEn.categoryExpense);
  await form(page)
    .getByRole("textbox", { name: commonEn.categoryName, exact: true })
    .fill("Renamed housing");
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'type',type,'version',version) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toEqual({ name: "Renamed housing", type: "expense", version: 2 });
  expect(commands()).toHaveLength(2);
});

test("the parent picker focuses searchable choices and commits one explicit parent", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await state.query(
    `INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ${[50, 51, 52, 53].map((n) => `('${id(n)}','${budget}','Choice ${n}','expense',${n})`).join(",")};SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await edit(page, "Rent");
  await form(page)
    .getByRole("button", { name: commonEn.categoryParent, exact: true })
    .click();
  const picker = page.locator("ion-modal.selection-modal.show-modal");
  const search = picker.getByRole("searchbox", {
    name: commonEn.searchCategories,
    exact: true,
  });
  await expect(search).toBeFocused();
  await search.fill("absent");
  await expect(picker).toContainText(commonEn.categoryNoParents);
  await search.fill("choice 52");
  await expect(
    picker.getByRole("button", { name: "Housing", exact: true }),
  ).toHaveCount(0);
  await picker.getByRole("button", { name: "Choice 52", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(
    form(page).getByRole("button", {
      name: commonEn.categoryParent,
      exact: true,
    }),
  ).toContainText("Choice 52");
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(
    await state.query(
      `SELECT to_jsonb(parent_id) FROM public.categories WHERE id='${id(41)}';`,
    ),
  ).toBe(id(52));
});

test.describe("touch category tree", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test("a touch double tap opens the selected category without changing its parent", async ({
    page,
    context,
  }) => {
    state = await createOnboardingFixture("en", true);
    await seed();
    await open(page, origins.get(context)!);
    const row = page.getByRole("treeitem", { name: "Rent", exact: true });
    await expect(row).toBeVisible();
    const icon = row.getByRole("button", { name: "Select Rent", exact: true });
    await icon.tap();
    await icon.tap();
    await expect(form(page)).toBeVisible();
    await expect(
      form(page).getByRole("textbox", {
        name: commonEn.categoryName,
        exact: true,
      }),
    ).toHaveValue("Rent");
    await expect(
      form(page).getByRole("button", {
        name: commonEn.categoryParent,
        exact: true,
      }),
    ).toContainText("Housing");
    expect(commands()).toHaveLength(0);
    await form(page)
      .getByRole("button", { name: commonEn.close, exact: true })
      .click();
    await expect(row).toHaveAttribute("aria-selected", "true");
  });
});

async function dragCategory(
  page: Page,
  from: string,
  to: string,
  horizontalOffset = 0,
) {
  const handle = page
    .getByRole("treeitem", { name: from, exact: true })
    .locator(".category-tree-icon");
  await handle.click({ trial: true });
  const source = await handle.boundingBox();
  const target = await page
    .getByRole("treeitem", { name: to, exact: true })
    .boundingBox();
  if (!source || !target)
    throw new Error("Visible synthetic category drag targets required");
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    source.x + source.width / 2 + horizontalOffset,
    target.y + target.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
}

test("category pointer ordering moves a complete subtree and preserves other types after reload", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await dragCategory(page, "Food", "Housing");
  await expect.poll(() => commands().length).toBe(1);
  expect(commands()[0]).toMatchObject({
    command: "category.reorder",
    categoryId: id(42),
    type: "expense",
    order: [
      { categoryId: id(42), expectedVersion: 1, parentId: null },
      { categoryId: id(40), expectedVersion: 1, parentId: null },
      { categoryId: id(41), expectedVersion: 1, parentId: id(40) },
    ],
  });
  await expect
    .poll(() =>
      state!.query(
        `SELECT jsonb_agg(jsonb_build_object('id',id,'parent',parent_id,'version',version,'rank',sort_order::text) ORDER BY sort_order,id) FROM public.categories WHERE type='expense';`,
      ),
    )
    .toEqual([
      { id: id(42), parent: null, version: 2, rank: "1" },
      { id: id(40), parent: null, version: 2, rank: "2" },
      { id: id(41), parent: id(40), version: 2, rank: "3" },
    ]);
  expect(
    await state.query(
      `SELECT jsonb_build_object('version',version,'rank',sort_order::text) FROM public.categories WHERE id='${id(43)}';`,
    ),
  ).toEqual({ version: 1, rank: "30" });
  await page.reload();
  await expect(
    page
      .getByRole("tree", { name: commonEn.categoryExpenseGroup })
      .getByRole("treeitem"),
  ).toHaveText(["Food", "Housing", "Rent"]);
  expect(commands()).toHaveLength(1);
});

test("category keyboard ordering reparents and detaches a leaf and cancels without a write", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  const handle = () =>
    page
      .getByRole("treeitem", { name: "Rent", exact: true })
      .locator(".category-tree-icon");
  await handle().click({ trial: true });
  await handle().focus();
  await page.keyboard.press("Space");
  await expect(handle()).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Rent over Rent." }),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Rent over Food." }),
  ).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect.poll(() => commands().length).toBe(1);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: commonEn.liveUpdatesInterrupted }),
  ).toHaveCount(0);
  await expect
    .poll(() =>
      state!.query(
        `SELECT to_jsonb(parent_id) FROM public.categories WHERE id='${id(41)}';`,
      ),
    )
    .toBe(id(42));
  await expect(handle()).toHaveAttribute(
    "aria-roledescription",
    commonEn.categoryDragRole,
  );
  await handle().focus();
  await page.keyboard.press("Space");
  await expect(handle()).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Rent over Rent." }),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("ArrowLeft");
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toHaveAttribute("aria-level", "1");
  await page.keyboard.press("Space");
  await expect.poll(() => commands().length).toBe(2);
  await expect
    .poll(() =>
      state!.query(
        `SELECT jsonb_build_object('parent',parent_id,'version',version) FROM public.categories WHERE id='${id(41)}';`,
      ),
    )
    .toEqual({ parent: null, version: 3 });
  await expect(handle()).toHaveAttribute(
    "aria-roledescription",
    commonEn.categoryDragRole,
  );
  await expect(handle()).toBeFocused();
  await page.keyboard.press("Space");
  await expect(handle()).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Rent over Rent." }),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(page.locator(".category-dragging")).toHaveCount(0);
  expect(commands()).toHaveLength(2);
});

for (const language of ["en", "es"] as const) {
  test(`${language} category filtered ordering preserves hidden siblings and complete root subtrees`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await seed();
    await state.query(
      `UPDATE public.categories SET name='Group Housing' WHERE id='${id(40)}'; UPDATE public.categories SET name='Group Food' WHERE id='${id(42)}'; INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(44)}','${budget}','Hidden root','expense',15); SELECT to_jsonb(true);`,
    );
    await page.setViewportSize({ width: 1024, height: 852 });
    await open(page, origins.get(context)!, language);
    await page
      .getByRole("button", { name: labels.search, exact: true })
      .click();
    await page
      .getByRole("searchbox", { name: labels.searchBar, exact: true })
      .fill("Group");
    await expect(page.getByRole("treeitem")).toHaveCount(2);
    await dragCategory(page, "Group Food", "Group Housing");
    await expect.poll(() => commands().length).toBe(1);
    expect(commands()[0]).toMatchObject({
      command: "category.reorder",
      order: [
        { categoryId: id(42), expectedVersion: 1, parentId: null },
        { categoryId: id(40), expectedVersion: 1, parentId: null },
        { categoryId: id(41), expectedVersion: 1, parentId: id(40) },
        { categoryId: id(44), expectedVersion: 1, parentId: null },
      ],
    });
    await expect(
      page
        .getByRole("treeitem", { name: "Group Food", exact: true })
        .locator(".category-tree-icon"),
    ).toHaveAttribute("aria-roledescription", labels.categoryDragRole);
    await page.locator("ion-searchbar .searchbar-clear-button").click();
    await expect(
      page.getByRole("searchbox", { name: labels.searchBar, exact: true }),
    ).toHaveValue("");
    await expect(
      page
        .getByRole("tree", { name: labels.categoryExpenseGroup })
        .getByRole("treeitem"),
    ).toHaveText(["Group Food", "Group Housing", "Rent", "Hidden root"]);
    expect(
      await state.query(
        `SELECT jsonb_agg(version ORDER BY id) FROM public.categories WHERE type='expense';`,
      ),
    ).toEqual([2, 2, 2, 2]);
  });
}

test("category ordering lost response survives reload and retries the exact complete transaction", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  state.loseNext("fn_category_mutate");
  await dragCategory(page, "Food", "Housing");
  const uncertain = () =>
    page.getByRole("status").filter({ hasText: commonEn.categoryUnconfirmed });
  await expect(uncertain()).toBeVisible();
  expect(commands()).toHaveLength(1);
  await page.reload();
  await expect(uncertain()).toBeVisible();
  state.holdNext("fn_category_mutate");
  await uncertain()
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect.poll(state.waiting).toBe(true);
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toEqual(commands()[0]);
  const refresh = await toolbarControl(
    page,
    commonEn.refreshCategories,
    commonEn.moreOptions,
  );
  await expect(refresh).toBeDisabled();
  state.release();
  await expect(refresh).toBeEnabled();
  await expect(uncertain()).toHaveCount(0);
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toEqual(commands()[0]);
  expect(
    await state.query(
      `SELECT jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.categories WHERE type='expense'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='category.reorder'),'events',(SELECT count(*) FROM public.scope_changes WHERE entity_kind='category'));`,
    ),
  ).toEqual({ versions: [2, 2, 2], receipts: 1, events: 3 });
});

async function pickUpCategory(page: Page, name: string) {
  const handle = page
    .getByRole("treeitem", { name, exact: true })
    .locator(".category-tree-icon");
  await handle.click({ trial: true });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `Moving ${name} over ${name}.` }),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test("category ordering pins the drag review through a refreshed concurrent edit and requires a new move", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await pickUpCategory(page, "Rent");
  await editChild(1, "Changed rent");
  await action(page, commonEn.refreshCategories);
  await expect(
    page.getByRole("treeitem", { name: "Changed rent", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Moving Changed rent over Food." }),
  ).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: commonEn.categoryOrderConflict }),
  ).toBeVisible();
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    command: "category.reorder",
    order: expect.arrayContaining([
      { categoryId: id(41), expectedVersion: 1, parentId: id(42) },
    ]),
  });
  expect(
    await state.query(
      `SELECT jsonb_build_object('parent',parent_id,'version',version) FROM public.categories WHERE id='${id(41)}';`,
    ),
  ).toEqual({ parent: id(40), version: 2 });
  await dragCategory(page, "Changed rent", "Food");
  await expect.poll(() => commands().length).toBe(2);
  expect(commands()[1]?.requestId).not.toBe(commands()[0]?.requestId);
  expect(commands()[1]).toMatchObject({
    order: expect.arrayContaining([
      { categoryId: id(41), expectedVersion: 2, parentId: id(42) },
    ]),
  });
  await expect
    .poll(() =>
      state!.query(
        `SELECT jsonb_build_object('parent',parent_id,'version',version) FROM public.categories WHERE id='${id(41)}';`,
      ),
    )
    .toEqual({ parent: id(42), version: 3 });
});

test("category ordering cancels an active gesture when refresh revokes write permission", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await pickUpCategory(page, "Rent");
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
  );
  await action(page, commonEn.refreshCategories);
  await expect(page.locator(".category-dragging")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: commonEn.createCategory, exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".category-drag-handle")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  expect(commands()).toHaveLength(0);
  expect(
    await state.query(
      `SELECT jsonb_agg(version ORDER BY id) FROM public.categories;`,
    ),
  ).toEqual([1, 1, 1, 1]);
});

test("category ordering carries collapsed subtrees and refuses nesting and cross-type drops", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Collapse Housing", exact: true })
    .click();
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toHaveCount(0);
  await dragCategory(page, "Housing", "Food");
  await expect.poll(() => commands().length).toBe(1);
  await expect(
    page
      .getByRole("treeitem", { name: "Housing", exact: true })
      .locator(".category-tree-icon"),
  ).toHaveAttribute("aria-roledescription", commonEn.categoryDragRole);
  expect(commands()[0]).toMatchObject({
    categoryId: id(40),
    order: [
      { categoryId: id(42), expectedVersion: 1, parentId: null },
      { categoryId: id(40), expectedVersion: 1, parentId: null },
      { categoryId: id(41), expectedVersion: 1, parentId: id(40) },
    ],
  });
  await dragCategory(page, "Housing", "Housing", 50);
  await expect(page.locator("ion-toast")).toContainText(
    commonEn.categoryDragRefused,
  );
  expect(commands()).toHaveLength(1);
  await dragCategory(page, "Housing", "Salary");
  expect(commands()).toHaveLength(1);
  await page
    .getByRole("button", { name: "Expand Housing", exact: true })
    // The retained sensor suppresses compatibility clicks for 50 ms after release.
    .click({ delay: 75 });
  await expect(
    page
      .getByRole("tree", { name: commonEn.categoryExpenseGroup })
      .getByRole("treeitem"),
  ).toHaveText(["Food", "Housing", "Rent"]);
  expect(
    await state.query(
      `SELECT jsonb_build_object('parent',parent_id,'version',version) FROM public.categories WHERE id='${id(41)}';`,
    ),
  ).toEqual({ parent: id(40), version: 2 });
});

test.describe("touch category ordering", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test("touch dragging reparents a leaf without opening its editor", async ({
    page,
    context,
    browserName,
  }) => {
    state = await createOnboardingFixture("en", true);
    await seed();
    await open(page, origins.get(context)!);
    const handle = page
      .getByRole("treeitem", { name: "Rent", exact: true })
      .locator(".category-tree-icon");
    await handle.click({ trial: true });
    const source = await handle.boundingBox(),
      target = await page
        .getByRole("treeitem", { name: "Food", exact: true })
        .boundingBox();
    if (!source || !target)
      throw new Error("Visible synthetic touch targets required");
    const x = source.x + source.width / 2,
      startY = source.y + source.height / 2,
      endY = target.y + target.height / 2;
    if (browserName === "chromium") {
      const session = await context.newCDPSession(page);
      try {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y: startY }],
        });
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y: startY + 10 }],
        });
        await expect(handle).toHaveAttribute("aria-pressed", "true");
        for (let step = 1; step <= 8; step++)
          await session.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              { x, y: startY + 10 + ((endY - startY - 10) * step) / 8 },
            ],
          });
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      } finally {
        await session.detach();
      }
    } else {
      // WebKit exposes native taps, but no public native swipe API. Exercise its
      // actual TouchSensor with DOM touch events; native double taps are separate.
      const touch = async (
        type: "touchstart" | "touchmove" | "touchend",
        y: number,
      ) =>
        handle.evaluate(
          (element, { type, x, y }) => {
            const point = {
              identifier: 1,
              target: element,
              clientX: x,
              clientY: y,
              pageX: x,
              pageY: y,
              screenX: x,
              screenY: y,
            };
            const event = element.ownerDocument.createEvent("TouchEvent");
            event.initEvent(type, true, true);
            Object.defineProperties(event, {
              touches: { value: type === "touchend" ? [] : [point] },
              targetTouches: { value: type === "touchend" ? [] : [point] },
              changedTouches: { value: [point] },
            });
            element.dispatchEvent(event);
          },
          { type, x, y },
        );
      await touch("touchstart", startY);
      await expect(handle).toHaveAttribute("aria-pressed", "true");
      for (let step = 1; step <= 8; step++)
        await touch("touchmove", startY + ((endY - startY) * step) / 8);
      await touch("touchend", endY);
    }
    await expect.poll(() => commands().length).toBe(1);
    await expect
      .poll(() =>
        state!.query(
          `SELECT jsonb_build_object('parent',parent_id,'version',version) FROM public.categories WHERE id='${id(41)}';`,
        ),
      )
      .toEqual({ parent: id(42), version: 2 });
    await expect(form(page)).toHaveCount(0);
    await expect(
      page.getByRole("treeitem", { name: "Rent", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  });
});

test("category ordering cancels a root gesture when authority changes but remains writable", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await pickUpCategory(page, "Housing");
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Housing over Food." }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toHaveCount(0);
  await state.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}'; SELECT to_jsonb(true);`,
  );
  await action(page, commonEn.refreshCategories);
  await expect(page.locator(".category-dragging")).toHaveCount(0);
  await expect(
    page.getByRole("treeitem", { name: "Rent", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: commonEn.createCategory, exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".category-drag-handle")).toHaveCount(4);
  // Finish the retired sensor after authority changed; it must never submit its review.
  await page.keyboard.press("Space");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(commands()).toHaveLength(0);
  expect(
    await state.query(
      `SELECT jsonb_agg(version ORDER BY id) FROM public.categories;`,
    ),
  ).toEqual([1, 1, 1, 1]);
  await pickUpCategory(page, "Rent");
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("status").filter({ hasText: "Moving Rent over Food." }),
  ).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect.poll(() => commands().length).toBe(1);
  await expect
    .poll(() =>
      state!.query(
        `SELECT to_jsonb(parent_id) FROM public.categories WHERE id='${id(41)}';`,
      ),
    )
    .toBe(id(42));
});
