import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import {
  flowCommandSchema,
  flowEntitySchema,
  flowMutationResultSchema,
  scheduleEntityToProjection,
} from "../../packages/core/src/flows.js";
import { scheduleDeletionRequestSchema } from "../../packages/core/src/schedule-deletion.js";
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
const form = (page: Page) =>
  page.locator("ion-modal.flow-form-dialog.show-modal");
const modal = (page: Page) =>
  page.locator("ion-modal.schedule-delete-dialog.show-modal");
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_flow_mutate")
    .map((value) => flowCommandSchema.parse(value.request));
const confirm = (page: Page, language: "en" | "es" = "en") =>
  modal(page).getByRole("button", {
    name: (language === "en" ? commonEn : commonEs).scheduleRemove,
    exact: true,
  });
const save = (page: Page, language: "en" | "es" = "en") =>
  form(page)
    .getByRole("button", {
      name: (language === "en" ? commonEn : commonEs).save,
      exact: true,
    })
    .click();
async function setup(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${seed}${schedules}${dependencies}${relations}${references}SELECT to_jsonb(true);COMMIT;`,
  );
}
async function open(page: Page, origin: string, language: "en" | "es" = "en") {
  const realtime = await state!.connect(
    page,
    origin,
    `/budgets/${budget}/flows`,
  );
  await page
    .getByTestId("flows-data-grid")
    .getByText("Synthetic source", { exact: true })
    .dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("textbox", {
      name: (language === "en" ? commonEn : commonEs).flowName,
      exact: true,
    }),
  ).toBeFocused();
  return realtime;
}
async function review(page: Page, schedule = 60, language: "en" | "es" = "en") {
  await form(page)
    .locator(`ion-accordion[data-schedule-key="${id(schedule)}"]`)
    .getByRole("button", {
      name: (language === "en" ? commonEn : commonEs).scheduleRemove,
      exact: true,
    })
    .click();
  await expect(modal(page)).toBeVisible();
}
async function stage(page: Page, schedule = 60, language: "en" | "es" = "en") {
  await review(page, schedule, language);
  await expect(confirm(page, language)).toBeEnabled();
  await confirm(page, language).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(
    form(page).locator(`ion-accordion[data-schedule-key="${id(schedule)}"]`),
  ).toHaveCount(0);
}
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
const preservation = `SELECT jsonb_build_object(${["accounts", "categories", "source_identities", "bank_transactions", "import_batches", "product_mappings", "receipt_sync_rules", "history", "transactions", "receipts", "receipt_postings"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['live_schedule_id','change_id','version','updated_at']${table === "transactions" ? "-ARRAY['history_id']" : ""} ORDER BY id) FROM public.${table} r${table === "history" ? ` WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')` : ""})`).join(",")},'neighbors',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.schedules s WHERE flow_id<>'${id(50)}'));`;
const reconcile = {
  protocolVersion: 1,
  scope: { kind: "budget", id: budget },
  reason: "queue-overflow",
};

for (const language of ["en", "es"] as const) {
  for (const multiple of [false, true]) {
    test(`${language} ${multiple ? "multiple removals" : "one removal"} stage current impact and preserve financial records on complete save`, async ({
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
      await open(page, origins.get(context)!, language);
      await review(page, 60, language);
      await expect(confirm(page, language)).toBeEnabled();
      await expect(modal(page)).toContainText(
        labels.scheduleDeleteChanges_one.replace("{{count}}", "1"),
      );
      await expect(modal(page)).toContainText(
        labels.scheduleDeletePayments_one.replace("{{count}}", "1"),
      );
      await expect(modal(page)).toContainText(
        labels.scheduleDeleteReceipts_one.replace("{{count}}", "1"),
      );
      await expect(modal(page)).toContainText(labels.scheduleDeleteStaged);
      await page.screenshot({ path: info.outputPath("schedule-review.png") });
      await confirm(page, language).click();
      await expect(modal(page)).toHaveCount(0);
      if (multiple) {
        await review(page, 66, language);
        await expect(modal(page)).toContainText(
          labels.scheduleDeleteHistory_one.replace("{{count}}", "1"),
        );
        await confirm(page, language).click();
        await expect(modal(page)).toHaveCount(0);
      }
      expect(commands()).toHaveLength(0);
      expect(
        await state!.query(
          `SELECT to_jsonb(count(*)) FROM public.schedules WHERE flow_id='${id(50)}';`,
        ),
      ).toBe(4);
      await save(page, language);
      await expect(form(page)).toHaveCount(0);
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
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        command: "flow.update",
        expectedVersion: 1,
        scheduleRemovals: {
          expectedScopeRevision: 0,
          schedules: (multiple ? [60, 66] : [60]).map((number) => ({
            scheduleId: id(number),
            expectedVersion: 1,
          })),
        },
      });
      expect(
        await state!.query(
          `SELECT jsonb_build_object('schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.update' AND scope_id='${budget}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'links',(SELECT jsonb_build_array(t.flow_id,t.live_schedule_id,t.schedule_id,p.flow_id,p.live_schedule_id,p.transaction_id=t.id) FROM public.transactions t JOIN public.receipt_postings p ON p.transaction_id=t.id WHERE t.id='${id(80)}'));`,
        ),
      ).toEqual({
        schedules: multiple ? 2 : 3,
        receipts: 1,
        revision: 1,
        links: [id(50), null, id(60), id(50), null, true],
      });
    });
  }
}
test("canceling either the review or the dirty editor sends no removal command", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await review(page);
  await expect(confirm(page)).toBeEnabled();
  await modal(page)
    .getByRole("button", { name: commonEn.cancel, exact: true })
    .click();
  await expect(form(page).locator("ion-accordion")).toHaveCount(4);
  await stage(page);
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.schedules WHERE flow_id='${id(50)}';`,
    ),
  ).toBe(4);
});
test("failed impact remains unknown until an explicit online retry", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await online(page, false);
  await review(page);
  await expect(modal(page)).toContainText(commonEn.scheduleDeleteReadHelp);
  await expect(confirm(page)).toBeDisabled();
  expect(commands()).toHaveLength(0);
  await online(page, true);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(confirm(page)).toBeEnabled();
});
test("closing a held review ignores its late response and frees the next review", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_deletion_read");
  await review(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.scheduleDeleteAnalyzing);
  await expect(confirm(page)).toBeDisabled();
  await expect(
    form(page).getByRole("button", {
      name: commonEn.save,
      exact: true,
      includeHidden: true,
    }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("button", { name: commonEn.cancel, exact: true })
    .click();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await stage(page, 66);
  await expect(
    form(page).locator(`ion-accordion[data-schedule-key="${id(60)}"]`),
  ).toHaveCount(1);
  expect(commands()).toHaveLength(0);
});
test("a timed-out review refuses confirmation and offers bounded retry", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_deletion_read");
  await review(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(modal(page)).toContainText(commonEn.scheduleDeleteReadHelp, {
    timeout: 15000,
  });
  await expect(confirm(page)).toBeDisabled();
  state!.release();
  await expect.poll(() => state!.waiting()).toBe(false);
  await modal(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(confirm(page)).toBeEnabled();
  expect(commands()).toHaveLength(0);
});
test("a stale financial review rereads current consequences before explicit retry", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page, 68);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_transaction_mutate(${json({ command: "transaction.create", requestId: id(9950), budgetId: budget, flowId: id(50), scheduleId: id(68), position: 1, expectedFlowVersion: 1, input: { amount: 1, date: "2026-10-04" } })});COMMIT;`,
  );
  await save(page);
  await expect(conflict(page)).toBeVisible();
  await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
  await expect(conflict(page)).toContainText(
    commonEn.scheduleDeletePayments_one.replace("{{count}}", "1"),
  );
  expect(commands()).toHaveLength(1);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toMatchObject({
    expectedVersion: 2,
    scheduleRemovals: {
      expectedScopeRevision: 1,
      schedules: [{ scheduleId: id(68), expectedVersion: 1 }],
    },
  });
  expect(
    await state!.query(
      `SELECT jsonb_build_array((SELECT balance FROM public.accounts WHERE id='${id(30)}'),(SELECT count(*) FROM public.transactions WHERE schedule_id='${id(68)}' AND flow_id='${id(50)}' AND live_schedule_id IS NULL));`,
    ),
  ).toEqual([-126, 1]);
});
test("mixed review revisions require one coherent refreshed review before the first save", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9951), budgetId: budget, flowId: id(51), expectedVersion: 1, patch: { description: "Synthetic changed budget revision" } })});COMMIT;`,
  );
  await stage(page, 66);
  await save(page);
  await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
  expect(commands()).toHaveLength(0);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleRemovals: {
      expectedScopeRevision: 1,
      schedules: [
        { scheduleId: id(60), expectedVersion: 1 },
        { scheduleId: id(66), expectedVersion: 1 },
      ],
    },
  });
});
for (const reload of [false, true]) {
  test(`uncertain complete removal retries the original command ${reload ? "after reload" : "in the editor"}`, async ({
    page,
    context,
  }) => {
    await setup();
    const before = await state!.query(preservation);
    await open(page, origins.get(context)!);
    await stage(page);
    state!.loseNext("fn_flow_mutate");
    await save(page);
    const notice = page
      .locator('.budget-notice[role="status"]')
      .filter({ hasText: commonEn.flowUnconfirmed });
    await expect(notice).toBeVisible();
    if (reload) {
      await page.reload();
      await expect(notice).toBeVisible();
      await notice
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
    } else {
      await expect(form(page)).toContainText(commonEn.flowUnconfirmed);
      await save(page);
    }
    await expect.poll(() => commands().length).toBe(2);
    await expect(notice).toHaveCount(0);
    await expect(form(page)).toHaveCount(0);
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
        "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='flow.update';",
      ),
    ).toBe(1);
  });
}
test("a held complete save disables repeated actions and commits once", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page);
  state!.holdNext("fn_flow_mutate");
  await save(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  const button = form(page).getByRole("button", {
    name: commonEn.saving,
    exact: true,
  });
  await expect(button).toBeDisabled();
  await button.dispatchEvent("click");
  expect(commands()).toHaveLength(1);
  state!.release();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});
test("view permission exposes the schedule without a deletion control", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await state!.connect(page, origins.get(context)!, `/budgets/${budget}/flows`);
  await page
    .getByTestId("flows-data-grid")
    .getByText("Synthetic source", { exact: true })
    .dblclick();
  await expect(form(page)).toBeVisible();
  await expect(
    form(page).getByRole("button", {
      name: commonEn.scheduleRemove,
      exact: true,
    }),
  ).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("edit permission can save a reviewed schedule removal", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await stage(page);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});
test("live writer revocation retires both the review and its editor", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await review(page);
  await expect(confirm(page)).toBeEnabled();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", reconcile);
  await expect(modal(page)).toHaveCount(0);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
test("sign-out retires a held schedule review and ignores its late reply", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  state!.holdNext("fn_schedule_deletion_read");
  await review(page);
  await expect.poll(() => state!.waiting()).toBe(true);
  const subscriptions = realtime.count();
  const second = await context.newPage();
  try {
    await second.goto(origins.get(context)! + "/preferences");
    await expect.poll(realtime.count).toBeGreaterThan(subscriptions);
    await second.evaluate(
      (reference) =>
        localStorage.removeItem(`essential-budget:auth:${reference}`),
      browserConnection.projectReference,
    );
    await expect(modal(page)).toHaveCount(0);
    await expect(form(page)).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(0);
  } finally {
    await second.close();
  }
});
test("offline save retains the reviewed draft and writes once after reconnection", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page);
  await online(page, false);
  await save(page);
  await expect(form(page).getByRole("alert")).toBeVisible();
  expect(commands()).toHaveLength(0);
  await expect(
    form(page).locator(`ion-accordion[data-schedule-key="${id(60)}"]`),
  ).toHaveCount(0);
  await online(page, true);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
});

test("a newly observed child is explicitly included in the conflict removal review", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page);
  const current = flowEntitySchema.parse(
    await state!.query(
      `SELECT eb_private.fn_flow_json('${budget}','${id(50)}');`,
    ),
  );
  const retained = current.schedules.map((schedule) => ({
    id: schedule.id,
    amount: schedule.amount,
    timing: scheduleEntityToProjection(schedule).timing,
  }));
  const result = flowMutationResultSchema.parse(
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9952), budgetId: budget, flowId: id(50), expectedVersion: 1, patch: { schedules: [...retained, { amount: 3, timing: { kind: "one-time", oneTimeDate: "2026-10-05", startingPosition: 1, endDate: null } }] } })});COMMIT;`,
    ),
  );
  const added = result.entities[0]!.entity.schedules.find(
    (schedule) =>
      !current.schedules.some((original) => original.id === schedule.id),
  )!;
  await save(page);
  await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
  await expect(conflict(page).locator("dd.readable-fonts > div")).toHaveCount(
    2,
  );
  const reads = state!.requests
    .filter((request) => request.name === "fn_schedule_deletion_read")
    .map(
      (request) =>
        scheduleDeletionRequestSchema.parse(request.request).scheduleId,
    );
  expect(reads).toContain(added.id);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(2);
  const saved = commands()[1];
  expect(saved).toMatchObject({
    command: "flow.update",
    expectedVersion: 2,
    scheduleRemovals: { expectedScopeRevision: 1 },
  });
  if (saved?.command !== "flow.update")
    throw new Error("Expected complete synthetic flow save");
  expect(
    new Set(
      saved.scheduleRemovals?.schedules.map((schedule) => schedule.scheduleId),
    ),
  ).toEqual(new Set([id(60), added.id]));
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.schedules WHERE flow_id='${id(50)}';`,
    ),
  ).toBe(3);
});
test("failed conflict impact cannot authorize retry until a fresh complete review succeeds", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await stage(page);
  await state!.query(
    `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9953), budgetId: budget, flowId: id(51), expectedVersion: 1, patch: { description: "Synthetic concurrent review" } })});COMMIT;`,
  );
  state!.loseNext("fn_schedule_deletion_read", 2);
  await save(page);
  await expect(conflict(page)).toBeVisible();
  await expect(conflict(page).getByRole("alert")).toBeVisible();
  await expect(
    conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    }),
  ).toBeDisabled();
  expect(
    state!.requests.filter(
      (request) => request.name === "fn_schedule_deletion_read",
    ),
  ).toHaveLength(3);
  expect(commands()).toHaveLength(1);
  expect(
    await state!.query(
      `SELECT to_jsonb(count(*)) FROM public.schedules WHERE flow_id='${id(50)}';`,
    ),
  ).toBe(4);
  await conflict(page)
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
  await conflict(page)
    .getByRole("button", { name: commonEn.conflictRetryChanges, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(2);
});
test("deleting a new unsaved child is local and leaves the editor clean", async ({
  page,
  context,
}) => {
  await setup();
  await open(page, origins.get(context)!);
  await form(page)
    .getByRole("button", { name: commonEn.scheduleAdd, exact: true })
    .click();
  await expect(form(page).locator("ion-accordion")).toHaveCount(5);
  await form(page)
    .locator("ion-accordion")
    .last()
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  await expect(confirm(page)).toBeEnabled();
  await expect(modal(page)).toContainText(commonEn.scheduleDeleteStaged);
  await expect(modal(page).locator(".schedule-deletion-summary")).toHaveCount(
    0,
  );
  await confirm(page).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(form(page).locator("ion-accordion")).toHaveCount(4);
  expect(
    state!.requests.filter(
      (request) => request.name === "fn_schedule_deletion_read",
    ),
  ).toHaveLength(0);
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});
