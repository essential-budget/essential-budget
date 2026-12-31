import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "../tests/account-deletion-fixture.js";
import { references } from "../tests/flow-deletion-fixture.js";

test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
});
test.afterEach(async ({ context }) => {
  try {
    expect(pageErrors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const modal = (page: Page) =>
  page.locator("ion-modal.flow-delete-dialog.show-modal");
const form = (page: Page) =>
  page.locator("ion-modal.flow-form-dialog.show-modal");
const row = (page: Page) =>
  page
    .getByTestId("flows-data-grid")
    .getByText("Synthetic source", { exact: true });
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_flow_mutate")
    .map((value) => flowCommandSchema.parse(value.request));
async function setup(language: "en" | "es" = "en", financial = true) {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${seed}${financial ? schedules + dependencies + relations + references : ""}SELECT to_jsonb(true);COMMIT;`,
  );
}
async function open(page: Page, origin: string) {
  const realtime = await state!.connect(
    page,
    origin,
    `/budgets/${budget}/flows`,
  );
  await expect(row(page)).toBeVisible();
  return realtime;
}
async function deletion(
  page: Page,
  language: "en" | "es" = "en",
  editor = false,
) {
  const labels = language === "en" ? commonEn : commonEs;
  if (editor) {
    await row(page).dblclick();
    await expect(
      form(page)
        .locator("ion-button")
        .filter({ hasText: labels.deleteFlow })
        .locator("svg.lucide-trash"),
    ).toHaveCount(1);
    await form(page)
      .getByRole("button", { name: labels.deleteFlow, exact: true })
      .click();
  } else {
    const selected = await page
      .getByTestId("flows-data-grid")
      .locator(`.ag-row[row-id="${id(50)}"]`)
      .getAttribute("aria-selected");
    if (selected !== "true") await row(page).click();
    const trigger = await toolbarControl(
      page,
      labels.deleteFlow,
      labels.moreOptions,
    );
    await expect(trigger.locator("svg.lucide-trash")).toHaveCount(1);
    await trigger.click();
  }
  await expect(modal(page)).toBeVisible();
}
async function reassign(page: Page, language: "en" | "es" = "en") {
  await modal(page)
    .getByRole("button", {
      name:
        language === "en"
          ? commonEn.flowDeleteReassign
          : commonEs.flowDeleteReassign,
      exact: true,
    })
    .click();
}
async function replacement(page: Page, language: "en" | "es" = "en") {
  const labels = language === "en" ? commonEn : commonEs;
  await modal(page).locator("ion-select").click();
  const alert = page.getByRole("alertdialog", {
    name: labels.flowDeleteReplacement,
    exact: true,
  });
  await expect(
    alert.getByRole("radio", { name: "Synthetic source", exact: true }),
  ).toHaveCount(0);
  await alert
    .getByRole("radio", { name: "Synthetic destination", exact: true })
    .click();
  await alert
    .getByRole("button", { name: labels.welcomeContinue, exact: true })
    .click();
  await expect(alert).toHaveCount(0);
}
const confirm = (page: Page, language: "en" | "es" = "en") =>
  modal(page).getByRole("button", {
    name: language === "en" ? commonEn.deleteFlow : commonEs.deleteFlow,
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
const preservation = `SELECT jsonb_build_object('accounts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.accounts r),'history',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','change_id','version','updated_at'] ORDER BY id) FROM public.history r WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')),'payments',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','history_id','version','updated_at'] ORDER BY id) FROM public.transactions r),'receipts',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['live_schedule_id','version','updated_at'] ORDER BY id) FROM public.receipts r),'postings',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','version','updated_at'] ORDER BY id) FROM public.receipt_postings r),'identities',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.source_identities r),'bank',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.bank_transactions r),'imports',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.import_batches r),'neighbors',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.flows r WHERE id<>'${id(50)}'));`;
for (const language of ["en", "es"] as const) {
  for (const move of [false, true]) {
    test(`${language} ${move ? "reassignment" : "mapping removal"} preserves historical records and balances`, async ({
      page,
      context,
    }, info) => {
      const labels = language === "en" ? commonEn : commonEs;
      await setup(language);
      const before = await state!.query(preservation);
      await page.setViewportSize({
        width: language === "es" ? 393 : 1024,
        height: 852,
      });
      await open(page, origins.get(context)!);
      await deletion(page, language, language === "es");
      await expect(modal(page)).toContainText(
        labels.flowDeleteHistory
          .replace("{{resolved}}", "1")
          .replace("{{deleted}}", "1"),
      );
      await expect(modal(page)).toContainText(labels.flowDeletePayments);
      await expect(modal(page)).toContainText(
        labels.flowDeleteSyncRules_one.replace("{{count}}", "1"),
      );
      for (const label of [
        labels.flowDeleteChangeName_one,
        labels.flowDeleteChangeDescription_one,
        labels.flowDeleteChangePaymentDate_one,
        labels.flowDeleteChangeStatus_one,
        labels.flowDeleteChangeCategory_one,
        labels.flowDeleteChangeAccount_one,
        labels.flowDeleteChangeTransfer_one,
        labels.flowDeleteChangeOrder_one,
        labels.flowDeleteChangePaidDate_one,
      ])
        await expect(modal(page)).toContainText(
          label.replace("{{count}}", "1"),
        );
      await expect(modal(page)).toContainText(
        labels.flowDeleteChangeAmount_other.replace("{{count}}", "2"),
      );
      await expect(confirm(page, language)).toBeEnabled();
      await expect(modal(page).locator("ion-select")).toHaveCount(0);
      if (move) {
        await reassign(page, language);
        await expect(confirm(page, language)).toBeDisabled();
        await replacement(page, language);
        await expect(confirm(page, language)).toBeEnabled();
      }
      await page.screenshot({ path: info.outputPath("flow-deletion.png") });
      await confirm(page, language).click();
      await expect(modal(page)).toHaveCount(0);
      await expect(row(page)).toHaveCount(0);
      expect(await state!.query(preservation)).toEqual(before);
      expect(
        await state!
          .query(`SELECT jsonb_build_array(h.status,h.amount,h.account_snapshot->>'id',h.category_snapshot->>'id',t.amount,t.source,t.receipt_id,t.source_identity)
        FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(80)}';`),
      ).toEqual([
        "deleted",
        -10,
        id(30),
        id(40),
        10,
        "bank-reconciled",
        id(230),
        id(220),
      ]);
      expect(
        await state!.query(
          `SELECT jsonb_build_object('flows',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),'changes',(SELECT count(*) FROM public.occurrence_changes),'positions',(SELECT count(*) FROM public.schedule_positions),'rules',(SELECT count(*) FROM public.receipt_sync_rules),'mapping',(SELECT flow_id FROM public.product_mappings WHERE id='${id(240)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.delete'));`,
        ),
      ).toEqual({
        flows: 5,
        schedules: 5,
        changes: 3,
        positions: 0,
        rules: 0,
        mapping: move ? id(51) : null,
        receipts: 1,
      });
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        command: "flow.delete",
        flowId: id(50),
        expectedVersion: 1,
        expectedScopeRevision: 0,
        replacement: move ? { flowId: id(51), expectedVersion: 1 } : null,
      });
      await page.reload();
      await expect(page.getByTestId("flows-data-grid")).toContainText(
        "Synthetic destination",
      );
      await expect(row(page)).toHaveCount(0);
    });
  }
}
test("the last mapped flow can remove its mappings without inventing a replacement", async ({
  page,
  context,
}) => {
  await setup("en", false);
  await state!.query(
    `DELETE FROM public.flows WHERE id<>'${id(50)}';INSERT INTO public.product_mappings(id,budget_id,product_key,flow_id) VALUES ('${id(240)}','${budget}','synthetic-product','${id(50)}');SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.flowDeleteNoReplacements);
  await expect(
    modal(page).getByRole("button", {
      name: commonEn.flowDeleteReassign,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(confirm(page)).toBeEnabled();
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: commonEn.flowsEmptyTitle, exact: true }),
  ).toBeVisible();
  expect(
    await state!.query(
      "SELECT jsonb_build_array((SELECT count(*) FROM public.flows),(SELECT count(*) FROM public.product_mappings));",
    ),
  ).toEqual([0, 0]);
});
test("an empty flow has no invented history, changes or mapping requirements", async ({
  page,
  context,
}) => {
  await setup("en", false);
  await open(page, origins.get(context)!);
  await deletion(page, "en", true);
  await expect(modal(page)).toContainText(
    commonEn.flowDeleteSchedules_other.replace("{{count}}", "0"),
  );
  await expect(modal(page).locator("ion-select")).toHaveCount(0);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({ replacement: null });
});
test("returning from reassignment to removal clears the selected mapping target", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
  await replacement(page);
  await modal(page)
    .getByRole("button", {
      name: commonEn.flowDeleteRemoveMappings,
      exact: true,
    })
    .click();
  await expect(modal(page).locator("ion-select")).toHaveCount(0);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()[0]).toMatchObject({ replacement: null });
});
test("failed impact stays unknown until a fresh online retry succeeds", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await online(page, false);
  await deletion(page);
  await expect(modal(page)).toContainText(commonEn.flowDeleteAnalysisHelp);
  await expect(confirm(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await online(page, true);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(confirm(page)).toBeEnabled();
});
test("closing a held analysis ignores its late result and permits a fresh review", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_flow_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.flowDeleteAnalyzing);
  await expect(confirm(page)).toHaveCount(0);
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await deletion(page);
  await expect(confirm(page)).toBeEnabled();
});
test("timed-out impact offers a bounded retry without permitting deletion", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_flow_deletion_read");
  await deletion(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.flowDeleteAnalysisHelp, {
    timeout: 15000,
  });
  await expect(confirm(page)).toHaveCount(0);
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(confirm(page)).toBeEnabled();
  expect(commands()).toHaveLength(0);
});
test("repeated replacement conflicts require current impact and a fresh explicit choice", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
  for (const version of [1, 2]) {
    await replacement(page);
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9900 + version), budgetId: budget, flowId: id(51), expectedVersion: version, patch: { description: "Synthetic concurrent review " + version } })});COMMIT;`,
    );
    await confirm(page).click();
    await expect(modal(page)).toContainText(commonEn.flowDeleteChanged);
    await expect(confirm(page)).toBeDisabled();
    await expect(modal(page).locator("ion-select")).toContainText(
      commonEn.flowDeleteSelect,
    );
  }
  await replacement(page);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(3);
  expect(new Set(commands().map((command) => command.requestId)).size).toBe(3);
  expect(
    commands().map((command) =>
      command.command === "flow.delete"
        ? [command.expectedScopeRevision, command.replacement?.expectedVersion]
        : null,
    ),
  ).toEqual([
    [0, 1],
    [1, 2],
    [2, 3],
  ]);
});
test("a refreshed review removes a now-unnecessary mapping choice", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
  await replacement(page);
  await state!.query(
    `BEGIN;DELETE FROM public.product_mappings;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9910), budgetId: budget, flowId: id(50), expectedVersion: 1, patch: { name: "Synthetic updated source" } })});COMMIT;`,
  );
  await confirm(page).click();
  await expect(modal(page)).toContainText(commonEn.flowDeleteChanged);
  await expect(modal(page)).toContainText("Synthetic updated source");
  await expect(modal(page).locator("ion-select")).toHaveCount(0);
  await expect(confirm(page)).toBeEnabled();
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()[1]).toMatchObject({
    expectedVersion: 2,
    expectedScopeRevision: 1,
    replacement: null,
  });
});
for (const reload of [false, true]) {
  test(`uncertain deletion retries the original command ${reload ? "after reload" : "in the same session"}`, async ({
    page,
    context,
  }) => {
    await setup();
    const before = await state!.query(preservation);
    await open(page, origins.get(context)!);
    await deletion(page);
    await reassign(page);
    await replacement(page);
    // The person's own retry is under test, so background sync must not settle it first.
    state!.withholdChanges();
    state!.loseNext("fn_flow_mutate");
    await confirm(page).click();
    const notice = page
      .locator('.budget-notice[role="status"]')
      .filter({ hasText: commonEn.flowDeleteUnconfirmed });
    await expect(notice).toBeVisible();
    if (reload) {
      await page.reload();
      await expect(notice).toBeVisible();
    } else {
      await expect(modal(page)).toContainText(commonEn.flowDeleteUnconfirmed);
      await expect(
        modal(page).locator("ion-select").getByRole("button"),
      ).toBeDisabled();
      await expect(
        modal(page).getByRole("button", {
          name: commonEn.flowDeleteRemoveMappings,
          exact: true,
        }),
      ).toBeDisabled();
    }
    await (reload ? notice : modal(page))
      .getByRole("button", { name: commonEn.retry, exact: true })
      .click();
    await expect.poll(() => commands().length).toBe(2);
    await expect(notice).toHaveCount(0);
    await expect(modal(page)).toHaveCount(0);
    expect(commands()[0]).toEqual(commands()[1]);
    expect(await state!.query(preservation)).toEqual(before);
    expect(
      await state!
        .query(`SELECT jsonb_build_array(h.status,h.amount,h.account_snapshot->>'id',h.category_snapshot->>'id',t.amount,t.source,t.receipt_id,t.source_identity)
        FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(80)}';`),
    ).toEqual([
      "deleted",
      -10,
      id(30),
      id(40),
      10,
      "bank-reconciled",
      id(230),
      id(220),
    ]);
    expect(
      await state!.query(
        "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='flow.delete';",
      ),
    ).toBe(1);
  });
}
test("offline confirmation retains the explicit replacement and writes once when online", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
  await replacement(page);
  await online(page, false);
  await confirm(page).click();
  await expect(modal(page).getByRole("alert")).toBeVisible();
  expect(commands()).toHaveLength(0);
  await expect(modal(page).locator("ion-select")).toContainText(
    "Synthetic destination",
  );
  await online(page, true);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});
test("a pending deletion owns the review and rejects repeated confirmation", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
  await replacement(page);
  state!.holdNext("fn_flow_mutate");
  await confirm(page).click();
  await expect.poll(() => state!.waiting()).toBe(true);
  const pending = modal(page).getByRole("button", {
    name: commonEn.flowDeleting,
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
});
test("view permission prevents both entry points", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await row(page).click();
  await expect(
    await toolbarControl(page, commonEn.deleteFlow, commonEn.moreOptions),
  ).toBeDisabled();
  await row(page).dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("button", { name: commonEn.deleteFlow, exact: true }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("live writer revocation closes the current review", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await deletion(page);
  await reassign(page);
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
      `SELECT to_jsonb(count(*)) FROM public.flows WHERE id='${id(50)}';`,
    ),
  ).toBe(1);
});
test("sign-out retires a held impact request and ignores its late result", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_flow_deletion_read");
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
test("edit permission can confirm a reviewed deletion", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await deletion(page);
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});

test("opening deletion retires an active order gesture and keeps its handles disabled", async ({
  page,
  context,
}) => {
  await setup();
  await page.setViewportSize({ width: 1024, height: 852 });
  await open(page, origins.get(context)!);
  await row(page).click();
  const trigger = await toolbarControl(
    page,
    commonEn.deleteFlow,
    commonEn.moreOptions,
  );
  const grid = page.getByTestId("flows-data-grid");
  const handle = grid.locator(
    `.ag-row[row-id="${id(50)}"] button.flow-order-handle`,
  );
  const source = await handle.boundingBox();
  const target = await grid
    .locator(`.ag-row[row-id="${id(51)}"]`)
    .boundingBox();
  if (!source || !target)
    throw new Error("Visible synthetic flow drag targets required");
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    source.x + source.width / 2,
    target.y + target.height / 2,
    { steps: 12 },
  );
  await expect(grid).toHaveClass(/is-dragging/);
  await trigger.dispatchEvent("click");
  await expect(modal(page)).toBeVisible();
  await expect(grid).not.toHaveClass(/is-dragging/);
  await expect(handle).toBeDisabled();
  await page.mouse.up();
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(handle).toBeEnabled();
  expect(commands()).toHaveLength(0);
});
