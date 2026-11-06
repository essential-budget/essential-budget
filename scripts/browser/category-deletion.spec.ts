import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { categoryCommandSchema } from "../../packages/core/src/categories.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "../tests/account-deletion-fixture.js";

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
const modal = (page: Page) =>
  page.locator("ion-modal.category-delete-dialog.show-modal");
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_category_mutate")
    .map((value) => categoryCommandSchema.parse(value.request));
const choices = `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(42)}','${budget}','Synthetic replacement','expense'),('${id(43)}','${budget}','Synthetic income','income');`;
async function setup(language: "en" | "es" = "en", financial = true) {
  state = await createOnboardingFixture(language, true);
  await state.query(`BEGIN;${financial ? seed + schedules + dependencies + relations : `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic expense','expense');`}${choices}
 ${financial ? `UPDATE public.flows SET category_id='${id(43)}' WHERE id='${id(54)}';INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"categoryId":"${id(40)}","name":"Synthetic retained override"}'),('${id(74)}','${budget}','${id(54)}','${id(64)}',1,'{"categoryId":"${id(40)}"}');` : ""}SELECT to_jsonb(true);COMMIT;`);
}
async function open(page: Page, origin: string, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  const realtime = await state!.connect(page, origin);
  await page
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await (
    await toolbarControl(page, labels.categories, labels.moreOptions)
  ).click();
  await expect(
    page.getByRole("treeitem", { name: "Synthetic expense", exact: true }),
  ).toBeVisible();
  return realtime;
}
async function deletion(
  page: Page,
  language: "en" | "es" = "en",
  editor = false,
) {
  const labels = language === "en" ? commonEn : commonEs;
  const row = page.getByRole("treeitem", {
    name: "Synthetic expense",
    exact: true,
  });
  if (editor) {
    await row.dblclick();
    const trigger = page
      .locator("ion-modal.category-form-dialog.show-modal")
      .getByRole("button", { name: labels.deleteCategory, exact: true });
    await expect(
      page
        .locator("ion-modal.category-form-dialog.show-modal ion-button")
        .filter({ hasText: labels.deleteCategory })
        .locator("svg.lucide-trash"),
    ).toHaveCount(1);
    await trigger.click();
  } else {
    await row.click();
    const trigger = await toolbarControl(
      page,
      labels.deleteCategory,
      labels.moreOptions,
    );
    await expect(trigger.locator("svg.lucide-trash")).toHaveCount(1);
    await trigger.click();
  }
  await expect(modal(page)).toBeVisible();
}
async function replacement(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await modal(page).locator("ion-select").click();
  const alert = page.getByRole("alertdialog", {
    name: labels.categoryDeleteReplacement,
    exact: true,
  });
  await expect(
    alert.getByRole("radio", { name: "Synthetic income", exact: true }),
  ).toHaveCount(0);
  await expect(
    alert.getByRole("radio", { name: "Synthetic transfer", exact: true }),
  ).toHaveCount(0);
  await expect(
    alert.getByRole("radio", { name: "Synthetic expense", exact: true }),
  ).toHaveCount(0);
  await alert
    .getByRole("radio", { name: "Synthetic replacement", exact: true })
    .click();
  await alert
    .getByRole("button", { name: labels.welcomeContinue, exact: true })
    .click();
}
const confirm = (page: Page, language: "en" | "es" = "en") =>
  modal(page).getByRole("button", {
    name: language === "en" ? commonEn.deleteCategory : commonEs.deleteCategory,
    exact: true,
  });
async function online(page: Page, value: boolean) {
  await page
    .locator("body")
    .evaluate(
      (root, value) =>
        Object.defineProperty(
          root.ownerDocument.defaultView!.navigator,
          "onLine",
          { get: () => value, configurable: true },
        ),
      value,
    );
}
for (const language of ["en", "es"] as const) {
  test(`${language} explicit replacement preserves definitions, historical labels and coherent balances`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(language);
    await page.setViewportSize({
      width: language === "es" ? 393 : 1024,
      height: 852,
    });
    await open(page, origins.get(context)!, language);
    await deletion(page, language, language === "es");
    await expect(modal(page)).toContainText(
      labels.categoryDeleteFlows_other.replace("{{count}}", "2"),
    );
    await expect(modal(page)).toContainText(labels.categoryDeleteHistory);
    await expect(confirm(page, language)).toBeDisabled();
    await expect(modal(page).locator("ion-select")).toContainText(
      labels.categoryDeleteSelect,
    );
    await replacement(page, language);
    await expect(confirm(page, language)).toBeEnabled();
    await page.screenshot({ path: info.outputPath("category-deletion.png") });
    await confirm(page, language).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByRole("treeitem", { name: "Synthetic expense", exact: true }),
    ).toHaveCount(0);
    expect(
      await state!.query(
        `SELECT jsonb_build_object('flows',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),'payments',(SELECT count(*) FROM public.transactions),'balance',(SELECT balance FROM public.accounts WHERE id='${id(32)}'),'moved',(SELECT count(*) FROM public.flows WHERE category_id='${id(42)}'),'overrides',(SELECT count(*) FROM public.occurrence_changes WHERE patch ? 'categoryId'),'history',(SELECT jsonb_build_array(category_id,category_snapshot->>'name',amount) FROM public.history WHERE id='${id(90)}'),'source',(SELECT source_account_key FROM public.source_identities WHERE id='${id(220)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='category.delete'));`,
      ),
    ).toEqual({
      flows: 6,
      schedules: 6,
      payments: 2,
      balance: 120,
      moved: 2,
      overrides: 0,
      history: [null, "Synthetic original category", -10],
      source: "synthetic-original-namespace",
      receipts: 1,
    });
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "category.delete",
      expectedVersion: 1,
      expectedScopeRevision: 0,
      replacement: { categoryId: id(42), expectedVersion: 1 },
    });
    await page.reload();
    await expect(
      page.getByRole("treeitem", {
        name: "Synthetic replacement",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("treeitem", { name: "Synthetic expense", exact: true }),
    ).toHaveCount(0);
  });
  test(`${language} children block category removal`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await setup(language, false);
    await state!.query(
      `INSERT INTO public.categories(id,budget_id,name,type,parent_id) VALUES ('${id(45)}','${budget}','Synthetic child','expense','${id(40)}');SELECT to_jsonb(true);`,
    );
    await open(page, origins.get(context)!, language);
    await deletion(page, language);
    await expect(modal(page)).toContainText(
      labels.categoryDeleteChildren_one.replace("{{count}}", "1"),
    );
    await expect(confirm(page, language)).toHaveCount(0);
    await expect(modal(page).locator("ion-select")).toHaveCount(0);
    expect(commands()).toHaveLength(0);
  });
}
test("no same-type candidate blocks deletion without offering another type", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `DELETE FROM public.categories WHERE id='${id(42)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(
    commonEn.categoryDeleteNoCandidates_other
      .replace("{{count}}", "2")
      .replace("{{type}}", commonEn.categoryExpense),
  );
  await expect(confirm(page)).toHaveCount(0);
  await expect(modal(page).locator("ion-select")).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
for (const mode of ["empty", "override-only", "last"] as const) {
  test(`${mode} category deletion requires no invented replacement`, async ({
    page,
    context,
  }) => {
    await setup("en", mode === "override-only");
    if (mode === "override-only")
      await state!.query(
        `UPDATE public.flows SET category_id='${id(42)}' WHERE category_id='${id(40)}';SELECT to_jsonb(true);`,
      );
    if (mode === "last")
      await state!.query(
        `DELETE FROM public.categories WHERE id<>'${id(40)}';SELECT to_jsonb(true);`,
      );
    await open(page, origins.get(context)!);
    await deletion(page, "en", true);
    await expect(confirm(page)).toBeEnabled();
    await expect(modal(page).locator("ion-select")).toHaveCount(0);
    await confirm(page).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(
      page.getByRole("treeitem", { name: "Synthetic expense", exact: true }),
    ).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({ replacement: null });
    if (mode === "last") {
      await expect(
        page.getByRole("heading", { name: commonEn.categoriesEmptyTitle }),
      ).toBeVisible();
      await expect(
        await toolbarControl(
          page,
          commonEn.createCategory,
          commonEn.moreOptions,
        ),
      ).toBeEnabled();
    }
  });
}
test("failed impact is unknown and retries without permitting deletion", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await online(page, false);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.categoryDeleteAnalysisHelp);
  await expect(confirm(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await online(page, true);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal(page)).toContainText(commonEn.categoryDeleteReassigned);
  await expect(confirm(page)).toBeDisabled();
  await replacement(page);
  await expect(confirm(page)).toBeEnabled();
});
test("closing pending analysis ignores its late result", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_category_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.categoryDeleteAnalyzing);
  await expect(confirm(page)).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("repeated replacement changes require fresh review and another explicit choice", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  for (const version of [1, 2]) {
    await replacement(page);
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_category_mutate(${json({ command: "category.update", requestId: id(9900 + version), budgetId: budget, categoryId: id(42), expectedVersion: version, patch: { description: "Synthetic concurrent review " + version } })});COMMIT;`,
    );
    await confirm(page).click();
    await expect(modal(page)).toContainText(commonEn.categoryDeleteChanged);
    await expect(confirm(page)).toBeDisabled();
    await expect(modal(page).locator("ion-select")).toContainText(
      commonEn.categoryDeleteSelect,
    );
  }
  await replacement(page);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(3);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(
    commands().map((command) =>
      command.command === "category.delete"
        ? [command.expectedScopeRevision, command.replacement?.expectedVersion]
        : null,
    ),
  ).toEqual([
    [0, 1],
    [1, 2],
    [2, 3],
  ]);
  expect(
    await state!.query(
      "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='category.delete';",
    ),
  ).toBe(1);
});
test("a newly added child replaces stale confirmation with the blocking explanation", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_category_mutate(${json({ command: "category.create", requestId: id(9910), budgetId: budget, input: { name: "Synthetic new child", type: "expense", parentId: id(40) } })});COMMIT;`,
  );
  await confirm(page).click();
  await expect(modal(page)).toContainText(
    commonEn.categoryDeleteChildren_one.replace("{{count}}", "1"),
  );
  await expect(confirm(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toBe(1);
});
test("uncertain deletion survives reload and retries the original reviewed command", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  state!.loseNext("fn_category_mutate");
  await confirm(page).click();
  await expect
    .poll(async () =>
      state!.query(
        "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='category.delete';",
      ),
    )
    .toBe(1);
  const notice = page
    .locator('.budget-notice[role="status"]')
    .filter({ hasText: commonEn.categoryDeleteUnconfirmed });
  await expect(notice).toBeVisible();
  await page.reload();
  await expect(notice).toBeVisible();
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect.poll(() => commands().length).toBe(2);
  await expect(notice).toHaveCount(0);
  expect(commands()[0]).toEqual(commands()[1]);
  expect(
    await state!.query(
      `SELECT jsonb_build_array((SELECT count(*) FROM public.categories WHERE id='${id(40)}'),(SELECT balance FROM public.accounts WHERE id='${id(32)}'),(SELECT count(*) FROM public.mutation_receipts WHERE command='category.delete'));`,
    ),
  ).toEqual([0, 120, 1]);
});
test("offline confirmation preserves the selected replacement and sends once after reconnecting", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  await online(page, false);
  await confirm(page).click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  expect(commands()).toHaveLength(0);
  await expect(modal(page).locator("ion-select")).toContainText(
    "Synthetic replacement",
  );
  await online(page, true);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});
test("view permission disables both category deletion entry points", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  const row = page.getByRole("treeitem", {
    name: "Synthetic expense",
    exact: true,
  });
  await row.click();
  await expect(
    await toolbarControl(page, commonEn.deleteCategory, commonEn.moreOptions),
  ).toBeDisabled();
  await row.dblclick();
  await expect(
    page
      .locator("ion-modal.category-form-dialog.show-modal")
      .getByRole("button", { name: commonEn.deleteCategory, exact: true }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("live writer revocation closes the current deletion review", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toBe(1);
});
test("sign-out retires a held impact request and ignores its late result", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_category_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  const primarySubscriptions = realtime.count();
  const second = await context.newPage();
  try {
    await second.goto(origins.get(context)! + "/preferences");
    await expect.poll(realtime.count).toBeGreaterThan(primarySubscriptions);
    await second.evaluate(
      (reference) =>
        localStorage.removeItem(`essential-budget:auth:${reference}`),
      browserConnection.projectReference,
    );
    await expect(modal(page)).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(0);
  } finally {
    await second.close();
  }
});

test("timed-out impact remains unknown and a fresh retry restores the required choice", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_category_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.categoryDeleteAnalysisHelp, {
    timeout: 15000,
  });
  await expect(confirm(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal(page)).toContainText(commonEn.categoryDeleteReassigned);
  await expect(confirm(page)).toBeDisabled();
  expect(commands()).toHaveLength(0);
});
test("a pending deletion owns the review and rejects repeated confirmation", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  state!.holdNext("fn_category_mutate");
  await confirm(page).click();
  await expect.poll(() => state!.waiting()).toBe(true);
  const pending = modal(page).getByRole("button", {
    name: commonEn.categoryDeleting,
    exact: true,
  });
  await expect(pending).toBeDisabled();
  await expect(
    modal(page).locator("ion-select").getByRole("button"),
  ).toBeDisabled();
  await pending.dispatchEvent("click");
  expect(commands()).toHaveLength(1);
  state!.release();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state!.query(
      "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='category.delete';",
    ),
  ).toBe(1);
});
test("an incompatible inherited transfer reports the refusal and retains financial data", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.flows SET category_id='${id(41)}',transfer_to_account_id='${id(31)}' WHERE id='${id(54)}';UPDATE public.occurrence_changes SET patch=patch||'{"transferToAccountId":null}' WHERE id='${id(74)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  await confirm(page).click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await expect(confirm(page)).toBeEnabled();
  expect(
    await state!.query(
      `SELECT jsonb_build_array((SELECT count(*) FROM public.categories WHERE id='${id(40)}'),(SELECT count(*) FROM public.flows),(SELECT balance FROM public.accounts WHERE id='${id(32)}'),(SELECT count(*) FROM public.mutation_receipts WHERE command='category.delete'));`,
    ),
  ).toEqual([1, 6, 100, 0]);
  expect(commands()).toHaveLength(1);
});
test("Edit permission can delete with an explicit reviewed replacement", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await replacement(page);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.categories WHERE id='${id(40)}';`,
    ),
  ).toBe(0);
});
