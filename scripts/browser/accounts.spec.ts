import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { accountCommandSchema } from "../../packages/core/src/accounts.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";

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
  page.locator("ion-modal.account-form-dialog.show-modal");
const grid = (page: Page) => page.getByTestId("accounts-data-grid");
const accountPage = (page: Page) =>
  page.locator("ion-router-outlet > .ion-page").filter({
    has: page.getByRole("heading", { name: commonEn.accounts, exact: true }),
  });
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_account_mutate")
    .map((value) => accountCommandSchema.parse(value.request));
async function action(page: Page, label: string, language: "en" | "es" = "en") {
  await (
    await toolbarControl(
      page,
      label,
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
    language === "en" ? commonEn.accounts : commonEs.accounts,
    language,
  );
  await expect(page).toHaveURL(origin + `/budgets/${budget}/accounts`);
}
async function seed(currency = "USD") {
  await state!.query(
    `UPDATE public.budgets SET currency='${currency}' WHERE id='${budget}';INSERT INTO public.accounts(id,budget_id,name,type,balance,icon_name) VALUES ('${id(40)}','${budget}','Cash','checking',1234,'Landmark');SELECT to_jsonb(true);`,
  );
}
async function edit(page: Page) {
  await grid(page)
    .getByRole("gridcell", { name: "Cash", exact: true })
    .dblclick();
  await expect(form(page)).toBeVisible();
}
async function otherWrite(
  expectedVersion: number,
  name: string,
  balance = 800,
) {
  return state!.query(
    `BEGIN;${claims()}SELECT public.fn_account_mutate(${json({ command: "account.edit", requestId: id(500 + expectedVersion), expectedVersion, budgetId: budget, accountId: id(40), input: { name, balance, description: "Server detail", iconName: "Wallet", type: "savings" } })});COMMIT;`,
  );
}
for (const language of ["en", "es"] as const) {
  test(`${language} account setup creates and atomically edits exact currency amounts through the actual route`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await state.query(
      `UPDATE public.budgets SET currency='${language === "en" ? "JPY" : "BHD"}' WHERE id='${budget}';SELECT to_jsonb(true);`,
    );
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    await open(page, origins.get(context)!, language);
    await expect(
      page.getByRole("heading", {
        name: labels.accountsEmptyTitle,
        exact: true,
      }),
    ).toBeVisible();
    await action(page, labels.createAccount, language);
    const modal = form(page),
      save = modal.getByRole("button", { name: labels.save, exact: true });
    await expect(save).toBeDisabled();
    await expect(
      modal.getByRole("textbox", { name: labels.accountName, exact: true }),
    ).toBeFocused();
    await modal
      .getByRole("textbox", { name: labels.accountName, exact: true })
      .fill("Everyday cash");
    const amount = modal.getByRole("textbox", {
      name: labels.accountBalance,
      exact: true,
    });
    await amount.fill(language === "en" ? "1.5" : "1,2345");
    await expect(save).toBeDisabled();
    await expect(modal.getByRole("alert")).toBeVisible();
    await amount.fill(language === "en" ? "-125" : "-1,234");
    await modal
      .getByRole("textbox", { name: labels.accountDescription, exact: true })
      .fill("Daily spending");
    await save.click();
    await expect(modal).toHaveCount(0);
    await expect(
      grid(page).getByRole("gridcell", { name: "Everyday cash", exact: true }),
    ).toBeVisible();
    await grid(page)
      .getByRole("gridcell", { name: "Everyday cash", exact: true })
      .dblclick();
    await amount.fill(language === "en" ? "150" : "2,345");
    await modal
      .getByRole("textbox", { name: labels.accountName, exact: true })
      .fill("Updated cash");
    await modal
      .getByRole("textbox", { name: labels.accountDescription, exact: true })
      .fill("Updated detail");
    await save.click();
    await expect(modal).toHaveCount(0);
    expect(
      await state.query(
        `SELECT jsonb_build_object('name',name,'description',description,'balance',balance,'version',version) FROM public.accounts WHERE budget_id='${budget}';`,
      ),
    ).toEqual({
      name: "Updated cash",
      description: "Updated detail",
      balance: language === "en" ? 150 : 2345,
      version: 2,
    });
    expect(
      await state.query(
        `SELECT to_jsonb(last_selected_budget_id) FROM public.user_settings WHERE user_id='${id(1)}';`,
      ),
    ).toBe(budget);
    expect(commands()).toHaveLength(2);
    expect(commands()[1]).toMatchObject({
      command: "account.edit",
      expectedVersion: 1,
    });
    await page.screenshot({ path: info.outputPath("accounts.png") });
  });
}
test("two conflicts preserve the draft while each reviewed retry uses the latest version", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.accountName, exact: true })
    .fill("My draft");
  await form(page)
    .getByRole("textbox", { name: commonEn.accountBalance, exact: true })
    .fill("5.00");
  await otherWrite(1, "Other writer");
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  const conflict = page.locator("ion-modal.version-conflict-dialog.show-modal");
  await expect(conflict).toContainText("Other writer");
  await expect(conflict).toContainText(commonEn.accountChangedSinceOpen);
  await otherWrite(2, "Another write", 900);
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(conflict).toContainText("Another write");
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(
    commands().map((value) =>
      value.command === "account.edit" ? value.expectedVersion : null,
    ),
  ).toEqual([1, 2, 3]);
  expect(new Set(commands().map((value) => value.requestId)).size).toBe(3);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'balance',balance,'version',version) FROM public.accounts WHERE id='${id(40)}';`,
    ),
  ).toEqual({ name: "My draft", balance: 500, version: 4 });
});
for (const reload of [false, true]) {
  test(`a lost account response is confirmed exactly once ${reload ? "after browser reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    state = await createOnboardingFixture("en", true);
    await seed();
    await open(page, origins.get(context)!);
    await edit(page);
    await form(page)
      .getByRole("textbox", { name: commonEn.accountName, exact: true })
      .fill("Saved once");
    state.loseNext("fn_account_mutate");
    await form(page)
      .getByRole("button", { name: commonEn.save, exact: true })
      .click();
    await expect(form(page).getByRole("status")).toContainText(
      "needs confirmation",
    );
    if (reload) {
      await page.reload();
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: commonEn.accountUnconfirmed }),
      ).toBeVisible();
      await page
        .getByRole("status")
        .filter({ hasText: commonEn.accountUnconfirmed })
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
    } else {
      await expect(
        form(page).getByRole("textbox", {
          name: commonEn.accountName,
          exact: true,
        }),
      ).toBeDisabled();
      await form(page)
        .getByRole("button", { name: commonEn.save, exact: true })
        .click();
      await expect(form(page)).toHaveCount(0);
    }
    await expect(
      page.getByRole("status").filter({ hasText: commonEn.accountUnconfirmed }),
    ).toHaveCount(0);
    await expect(
      grid(page).getByRole("gridcell", { name: "Saved once", exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(2);
    expect(commands()[0]).toEqual(commands()[1]);
    expect(
      await state.query(
        `SELECT jsonb_build_object('version',version,'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='account.edit')) FROM public.accounts WHERE id='${id(40)}';`,
      ),
    ).toEqual({ version: 2, receipts: 1 });
  });
}
test("icon choice cancels cleanly, resets its search and commits only an explicit selection", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  const field = form(page).getByRole("button", {
    name: commonEn.accountIcon,
    exact: true,
  });
  await field.click();
  const picker = page.locator("ion-modal.icon-picker-modal.show-modal");
  await picker
    .getByRole("searchbox", { name: commonEn.searchIcons, exact: true })
    .fill("plastic");
  await picker
    .getByRole("button", { name: "Credit Card", exact: true })
    .click();
  await picker
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(field).toContainText("Bank");
  await field.click();
  await expect(
    picker.getByRole("searchbox", { name: commonEn.searchIcons, exact: true }),
  ).toHaveValue("");
  await expect(
    picker.getByRole("button", { name: "Bank", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Savings", exact: true }).click();
  await picker
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(
    await state.query(
      `SELECT to_jsonb(icon_name) FROM public.accounts WHERE id='${id(40)}';`,
    ),
  ).toBe("PiggyBank");
});
test("column settings survive reload independently of budgets and name search uses the retained header", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await state.query(
    `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(41)}','${budget}','Reserve','savings',4000);SELECT to_jsonb(true);`,
  );
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await expect(
    grid(page).getByRole("gridcell", { name: "Reserve", exact: true }),
  ).toBeVisible();
  await action(page, commonEn.gridSettings);
  const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await settings
    .getByRole("checkbox", { name: commonEn.accountDescription, exact: true })
    .click();
  await settings
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    grid(page).getByRole("columnheader", {
      name: commonEn.accountDescription,
      exact: true,
    }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    grid(page).getByRole("gridcell", { name: "Reserve", exact: true }),
  ).toBeVisible();
  await expect(
    grid(page).getByRole("columnheader", {
      name: commonEn.accountDescription,
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: commonEn.search, exact: true })
    .click();
  const search = page.getByRole("searchbox", {
    name: commonEn.searchBar,
    exact: true,
  });
  await search.fill("RESERVE");
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toHaveCount(0);
  await expect(
    grid(page).getByRole("gridcell", { name: "Reserve", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: commonEn.search, exact: true })
      .locator("ion-badge"),
  ).toHaveText("1");
  await search.fill("absent");
  await expect(page.getByTestId("empty-account-results")).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: commonEn.search, exact: true })
      .locator("ion-badge"),
  ).toHaveText("0");
  await search.fill("");
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: commonEn.goHome, exact: true })
    .click();
  await page
    .locator(".home-card")
    .getByRole("button", { name: commonEn.budgets, exact: true })
    .click();
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("columnheader", { name: commonEn.gridTheme, exact: true }),
  ).toBeVisible();
});
test("a current viewer can inspect accounts while mutation controls stay disabled", async ({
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
      name: commonEn.accountName,
      exact: true,
    }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: commonEn.createAccount, exact: true }),
  ).toBeDisabled();
  expect(commands()).toHaveLength(0);
});
test("leaving an opening route drains its reads and never renders the old budget on return", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.holdNext("fn_accounts_read");
  await open(page, origins.get(context)!);
  await expect.poll(state.waiting).toBe(true);
  await page
    .getByRole("button", { name: commonEn.goHome, exact: true })
    .click();
  await expect(page).toHaveURL(origins.get(context)! + "/");
  state.release();
  await page
    .locator(".home-card")
    .getByRole("button", { name: commonEn.budgets, exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Synthetic original", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await action(page, commonEn.accounts);
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toBeVisible();
  expect(commands()).toHaveLength(0);
});

test("a lost navigation response must be confirmed before accounts open", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.loseNext("fn_budget_navigation_mutate");
  await open(page, origins.get(context)!);
  const pending = accountPage(page)
    .getByRole("status")
    .filter({ hasText: commonEn.budgetUnconfirmed });
  await expect(pending).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
  await pending
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toBeVisible();
  const writes = state.requests.filter(
    (value) => value.name === "fn_budget_navigation_mutate",
  );
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect(
    await state.query(
      `SELECT count(*) FROM public.mutation_receipts WHERE command='budget.select';`,
    ),
  ).toBe(1);
});
test("an account read failure offers bounded retry and never presents an empty setup as success", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.loseNext("fn_accounts_read");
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
      name: commonEn.accountsEmptyTitle,
      exact: true,
    }),
  ).toHaveCount(0);
  await failure
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toBeVisible();
});
test("a live permission downgrade closes an account conflict and retains only the view capability", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  const realtime = await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await action(page, commonEn.accounts);
  await edit(page);
  await form(page)
    .getByRole("textbox", { name: commonEn.accountName, exact: true })
    .fill("Unsaved draft");
  await otherWrite(1, "Other writer");
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(
    page.locator("ion-modal.version-conflict-dialog.show-modal"),
  ).toBeVisible();
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  await grid(page)
    .getByRole("gridcell", { name: "Other writer", exact: true })
    .dblclick();
  await expect(
    form(page).getByRole("textbox", {
      name: commonEn.accountName,
      exact: true,
    }),
  ).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: commonEn.save, exact: true }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});
test("an offline save leaves the draft editable and reconnecting submits the corrected value", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  await open(page, origins.get(context)!);
  await edit(page);
  const name = form(page).getByRole("textbox", {
    name: commonEn.accountName,
    exact: true,
  });
  await name.fill("Offline draft");
  await page
    .locator("body")
    .evaluate((root) =>
      Object.defineProperty(
        root.ownerDocument.defaultView!.navigator,
        "onLine",
        { get: () => false, configurable: true },
      ),
    );
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(name).toBeEnabled();
  await name.fill("Corrected draft");
  await page
    .locator("body")
    .evaluate((root) =>
      Object.defineProperty(
        root.ownerDocument.defaultView!.navigator,
        "onLine",
        { get: () => true, configurable: true },
      ),
    );
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state.query(
      `SELECT to_jsonb(name) FROM public.accounts WHERE id='${id(40)}';`,
    ),
  ).toBe("Corrected draft");
});

test("retrying a selection conflict refreshes its version before reopening the budget", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await seed();
  state.holdNext("fn_budget_navigation_read");
  await state.connect(page, origins.get(context)!);
  await expect.poll(state.waiting).toBe(true);
  await state.query(
    `UPDATE public.user_settings SET version=version+1 WHERE user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await action(page, commonEn.accounts);
  state.release();
  const failure = accountPage(page)
    .getByRole("alert")
    .filter({
      has: page.getByRole("button", {
        name: commonEn.backToBudgets,
        exact: true,
      }),
    });
  await expect(failure).toBeVisible();
  await failure
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    grid(page).getByRole("gridcell", { name: "Cash", exact: true }),
  ).toBeVisible();
  const writes = state.requests
    .filter((value) => value.name === "fn_budget_navigation_mutate")
    .map((value) => value.request);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({
    command: "budget.select",
    expectedVersion: 1,
  });
  expect(writes[1]).toMatchObject({
    command: "budget.select",
    expectedVersion: 2,
  });
});
