import { expect, type Locator, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budgetCommandSchema } from "../../packages/core/src/budgets.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";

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
  page.locator("ion-modal.budget-form-dialog.show-modal");
async function chooseCurrency(
  page: Page,
  modal: Locator,
  code: string,
  label: string,
) {
  await modal.locator("ion-select").click();
  const alert = page.locator("ion-alert");
  await alert.getByRole("radio", { name: code, exact: true }).click();
  await alert.getByRole("button", { name: label, exact: true }).click();
  await expect(modal.locator("ion-select")).toHaveJSProperty("value", code);
}
for (const language of ["en", "es"] as const) {
  test(`${language} retained manual create, edit and delete use committed versions and the selected currency`, async ({
    page,
    context,
  }, info) => {
    const labels = language === "en" ? commonEn : commonEs;
    const name = language === "en" ? "Household plan" : "Plan del hogar";
    const currency = language === "en" ? "JPY" : "BHD";
    state = await createOnboardingFixture(language, true);
    await page.setViewportSize({
      width: language === "en" ? 393 : 1024,
      height: 852,
    });
    await state.connect(page, origins.get(context)!);
    await (
      await toolbarControl(page, labels.createBudget, labels.moreOptions)
    ).click();
    const modal = form(page);
    await expect(
      modal.getByRole("button", { name: labels.save, exact: true }),
    ).toBeDisabled();
    await modal
      .getByRole("textbox", { name: labels.budgetName, exact: true })
      .fill("Synthetic original");
    await expect(modal.getByRole("alert")).toContainText("Synthetic original");
    await expect(
      modal.getByRole("textbox", { name: labels.budgetName, exact: true }),
    ).toHaveAttribute("aria-invalid", "true");
    await expect(
      modal.getByRole("textbox", { name: labels.budgetName, exact: true }),
    ).toHaveAttribute(
      "aria-describedby",
      (await modal.getByRole("alert").getAttribute("id")) ?? "",
    );
    await expect(
      modal.getByRole("button", { name: labels.save, exact: true }),
    ).toBeDisabled();
    await modal
      .getByRole("textbox", { name: labels.budgetName, exact: true })
      .fill(name);
    await chooseCurrency(page, modal, currency, labels.welcomeContinue);
    await expect(
      modal.locator('ion-segment-button[value="ai"]'),
    ).toHaveJSProperty("disabled", true);
    await expect(
      modal.locator('ion-segment-button[value="receipts"]'),
    ).toHaveJSProperty("disabled", true);
    await page.screenshot({ path: info.outputPath("manual-create.png") });
    await modal.getByRole("button", { name: labels.save, exact: true }).click();
    await expect(modal).toHaveCount(0);
    const committedName = page.getByRole("button", { name, exact: true });
    await expect(committedName).toBeEnabled();
    await committedName.click();
    await expect(committedName).toHaveAttribute("aria-pressed", "true");
    await (
      await toolbarControl(page, labels.editBudget, labels.moreOptions)
    ).click();
    await expect(modal.locator("ion-select")).toHaveCount(0);
    await modal
      .getByRole("textbox", { name: labels.budgetName, exact: true })
      .fill(name + " 2");
    await modal.getByRole("button", { name: labels.save, exact: true }).click();
    await expect(modal).toHaveCount(0);
    expect(
      await state.query(
        `SELECT jsonb_build_object('name',name,'currency',currency,'version',version) FROM public.budgets WHERE name=${json(name + " 2")} #>> '{}';`,
      ),
    ).toEqual({ name: name + " 2", currency, version: 2 });
    const commands = state.requests
      .filter((request) => request.name === "fn_budget_mutate")
      .map((request) => budgetCommandSchema.parse(request.request));
    expect(commands).toHaveLength(2);
    expect(commands[1]).toMatchObject({
      command: "budget.update",
      expectedVersion: 1,
      patch: { name: name + " 2" },
    });
    await (
      await toolbarControl(page, labels.editBudget, labels.moreOptions)
    ).click();
    await modal
      .getByRole("button", { name: labels.deleteBudget, exact: true })
      .click();
    const confirmation = page.locator("ion-modal.show-modal");
    await confirmation
      .getByRole("button", { name: labels.deleteBudget, exact: true })
      .click();
    await expect(confirmation).toHaveCount(0);
    expect(
      await state.query(
        `SELECT to_jsonb(count(*)) FROM public.budgets WHERE name=${json(name + " 2")} #>> '{}';`,
      ),
    ).toBe(0);
  });
}

test("currency-only changes require discard confirmation and remain intact when editing continues", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: commonEn.createBudget, exact: true })
    .click();
  const modal = form(page);
  await chooseCurrency(page, modal, "JPY", commonEn.welcomeContinue);
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  const warning = modal.getByRole("alertdialog");
  await expect(warning).toBeVisible();
  await warning
    .getByRole("button", { name: commonEn.keepEditing, exact: true })
    .click();
  await expect(modal.locator("ion-select")).toHaveJSProperty("value", "JPY");
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await warning
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  expect(
    state.requests.filter((request) => request.name === "fn_budget_mutate"),
  ).toEqual([]);
});

test("a pending manual save blocks further input and dismissal until its committed response", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await page
    .getByRole("button", { name: commonEn.createBudget, exact: true })
    .click();
  const modal = form(page);
  await modal
    .getByRole("textbox", { name: commonEn.budgetName, exact: true })
    .fill("Held manual save");
  state.holdNext("fn_budget_mutate");
  await modal.getByRole("button", { name: commonEn.save, exact: true }).click();
  await expect.poll(state.waiting).toBe(true);
  await expect(modal.locator("fieldset")).toHaveJSProperty("inert", true);
  await expect(
    modal.getByRole("button", { name: commonEn.close, exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(modal).toBeVisible();
  state.release();
  await expect(modal).toHaveCount(0);
  expect(
    state.requests.filter((request) => request.name === "fn_budget_mutate"),
  ).toHaveLength(1);
});

async function openEdit(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .getByRole("row")
    .filter({ hasText: "Synthetic original" })
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await page
    .getByRole("button", { name: labels.editBudget, exact: true })
    .click();
  await form(page)
    .getByRole("textbox", { name: labels.budgetName, exact: true })
    .fill("Retained draft");
}
async function changeElsewhere(version: number, name: string) {
  const command = {
    command: "budget.update",
    requestId: crypto.randomUUID(),
    budgetId: budget,
    expectedVersion: version,
    patch: { name },
  };
  await state!.query(
    `BEGIN;${claims(4)}SELECT to_jsonb(public.fn_budget_mutate(${json(command)}));COMMIT;`,
  );
}
const conflictDialog = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const sentCommands = () =>
  state!.requests
    .filter((request) => request.name === "fn_budget_mutate")
    .map((request) => budgetCommandSchema.parse(request.request));

test("edit conflicts preserve the draft and require a new explicit choice for each newer version", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await openEdit(page);
  await changeElsewhere(1, "First server name");
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  const conflict = conflictDialog(page);
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("First server name");
  await changeElsewhere(2, "Second server name");
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("Second server name");
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Second server name", version: 3 });
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version,'currency',currency) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Retained draft", version: 4, currency: "JPY" });
  const commands = sentCommands();
  expect(commands).toHaveLength(3);
  expect(new Set(commands.map((command) => command.requestId)).size).toBe(3);
  commands.forEach((command, index) =>
    expect(command).toMatchObject({
      command: "budget.update",
      expectedVersion: index + 1,
      patch: { name: "Retained draft" },
    }),
  );
});

test("Spanish conflict dismissal keeps the draft and accepting the server sends no replacement write", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("es", true);
  await state.connect(page, origins.get(context)!);
  await openEdit(page, "es");
  await changeElsewhere(1, "Nombre del servidor");
  await form(page)
    .getByRole("button", { name: commonEs.save, exact: true })
    .click();
  const conflict = conflictDialog(page);
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("Nombre del servidor");
  await conflict
    .getByRole("button", { name: commonEs.close, exact: true })
    .click();
  await expect(conflict).toHaveCount(0);
  await expect(
    form(page).getByRole("textbox", { name: commonEs.budgetName, exact: true }),
  ).toHaveValue("Retained draft");
  await form(page)
    .getByRole("button", { name: commonEs.conflictReview, exact: true })
    .click();
  await conflict
    .getByRole("button", { name: commonEs.conflictUseServer, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  expect(sentCommands()).toHaveLength(1);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Nombre del servidor", version: 2 });
});

test("a lost conflict-retry response retains the exact command and blocks dismissal while saving", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await openEdit(page);
  await changeElsewhere(1, "Server before lost response");
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  const conflict = conflictDialog(page);
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("Server before lost response");
  state.holdNext("fn_budget_mutate");
  state.loseNext("fn_budget_mutate");
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect.poll(state.waiting).toBe(true);
  await expect(conflict.locator("fieldset")).toHaveJSProperty("inert", true);
  await expect(
    conflict.getByRole("button", { name: commonEn.close, exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(conflict).toBeVisible();
  state.release();
  await expect(conflict).toHaveCount(0);
  await expect(form(page).getByRole("status")).toHaveText(
    commonEn.budgetUnconfirmed,
  );
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  const commands = sentCommands();
  expect(commands).toHaveLength(3);
  expect(commands[2]).toEqual(commands[1]);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Retained draft", version: 3 });
});

test("conflict reads have a retry path and revoked ownership closes both dialogs without saving the draft", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.connect(page, origins.get(context)!);
  await openEdit(page);
  await changeElsewhere(1, "Authorized current name");
  state.withholdChanges();
  state.beforeNext("fn_budget_mutate", async () => {
    state!.loseNext("fn_budgets_read");
  });
  await form(page)
    .getByRole("button", { name: commonEn.save, exact: true })
    .click();
  const conflict = conflictDialog(page);
  await expect(conflict.getByRole("alert")).toBeVisible();
  await expect(
    conflict.getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeDisabled();
  await conflict
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("Authorized current name");
  await state.query(
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT 'null'::jsonb;`,
  );
  await conflict
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(page.locator("ion-modal.show-modal")).toHaveCount(0);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Authorized current name", version: 2 });
});

for (const language of ["en", "es"] as const) {
  test(`${language} multiple owners receive the retained warning without dispatching deletion`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    state = await createOnboardingFixture(language, true);
    await state.connect(page, origins.get(context)!);
    await page
      .getByRole("row")
      .filter({ hasText: "Synthetic original" })
      .getByRole("button", { name: "Synthetic original", exact: true })
      .click();
    await page
      .getByRole("button", { name: labels.deleteBudget, exact: true })
      .click();
    const modal = page.locator("ion-modal.budget-delete-dialog.show-modal");
    await expect(
      modal.getByRole("heading", {
        name: labels.cannotDeleteBudget,
        exact: true,
      }),
    ).toBeVisible();
    await expect(modal.locator(".budget-delete-warning")).toContainText(
      labels.budgetOwnerCount.replace("{{count}}", "2"),
    );
    await expect(
      modal.getByRole("button", { name: labels.deleteBudget, exact: true }),
    ).toHaveCount(0);
    expect(sentCommands()).toHaveLength(0);
    await modal
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    await expect(modal).toHaveCount(0);
  });
}

test("owner-count failures can be retried and a newly added owner prevents deletion after preflight", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';SELECT 'null'::jsonb;`,
  );
  await state.connect(page, origins.get(context)!);
  await page
    .getByRole("row")
    .filter({ hasText: "Synthetic original" })
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  state.loseNext("fn_budget_deletion_read");
  await page
    .getByRole("button", { name: commonEn.deleteBudget, exact: true })
    .click();
  const modal = page.locator("ion-modal.budget-delete-dialog.show-modal");
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(
    modal.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toBeDisabled();
  await modal
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(
    modal.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toBeEnabled();
  await state.query(
    `UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(4)}';SELECT 'null'::jsonb;`,
  );
  await modal
    .getByRole("button", { name: commonEn.deleteBudget, exact: true })
    .click();
  await expect(
    modal.getByRole("heading", {
      name: commonEn.cannotDeleteBudget,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    modal.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toHaveCount(0);
  expect(sentCommands()).toHaveLength(1);
  expect(
    await state.query(
      `SELECT jsonb_build_object('name',name,'version',version,'owners',(SELECT count(*) FROM public.budget_access WHERE budget_id='${budget}' AND role='owner'),'receipts',(SELECT count(*) FROM public.mutation_receipts)) FROM public.budgets WHERE id='${budget}';`,
    ),
  ).toEqual({ name: "Synthetic original", version: 1, owners: 2, receipts: 0 });
});

test("a lost delete response replays the original command without rereading a deleted budget", async ({
  page,
  context,
}) => {
  state = await createOnboardingFixture("en", true);
  await state.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';SELECT 'null'::jsonb;`,
  );
  await state.connect(page, origins.get(context)!);
  await page
    .getByRole("row")
    .filter({ hasText: "Synthetic original" })
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await page
    .getByRole("button", { name: commonEn.deleteBudget, exact: true })
    .click();
  const modal = page.locator("ion-modal.budget-delete-dialog.show-modal");
  await expect(
    modal.getByRole("button", { name: commonEn.deleteBudget, exact: true }),
  ).toBeEnabled();
  state.loseNext("fn_budget_mutate");
  await modal
    .getByRole("button", { name: commonEn.deleteBudget, exact: true })
    .click();
  await expect(modal.getByRole("status")).toHaveText(
    commonEn.budgetUnconfirmed,
  );
  await modal
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  const commands = sentCommands();
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
  expect(
    state.requests.filter(
      (request) => request.name === "fn_budget_deletion_read",
    ),
  ).toHaveLength(1);
  expect(
    await state.query(
      `SELECT jsonb_build_object('budgets',(SELECT count(*) FROM public.budgets),'receipts',(SELECT count(*) FROM public.mutation_receipts));`,
    ),
  ).toEqual({ budgets: 0, receipts: 1 });
});
