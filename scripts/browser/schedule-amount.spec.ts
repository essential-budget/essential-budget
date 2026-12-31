import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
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
const conflict = (page: Page) =>
  page.locator("ion-modal.version-conflict-dialog.show-modal");
const child = (page: Page, number: number) =>
  form(page).locator(`ion-accordion[data-schedule-key="${id(number)}"]`);
const commands = () =>
  state!.requests
    .filter((value) => value.name === "fn_flow_mutate")
    .map((value) => flowCommandSchema.parse(value.request));
const financial = `SELECT jsonb_build_object(${["accounts", "categories", "schedule_positions", "occurrence_changes", "history", "transactions", "receipts", "receipt_postings", "product_mappings", "receipt_sync_rules", "source_identities", "bank_transactions", "import_batches"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")});`;
async function setup(language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(
    `BEGIN;${seed}${schedules}${dependencies}${relations}${references}SELECT to_jsonb(true);COMMIT;`,
  );
}
async function open(page: Page, origin: string) {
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
  return realtime;
}
async function change(
  page: Page,
  number: number,
  amount: number,
  language: "en" | "es" = "en",
) {
  const schedule = child(page, number);
  if (!(await schedule.getAttribute("class"))?.includes("accordion-expanded"))
    await schedule.locator('[slot="header"]').click();
  const field = schedule.getByRole("textbox", {
    name: (language === "en" ? commonEn : commonEs).scheduleAmount,
    exact: true,
  });
  await field.fill(String(amount));
  await field.press("Tab");
}
const save = (page: Page, language: "en" | "es" = "en") =>
  form(page)
    .getByRole("button", {
      name: (language === "en" ? commonEn : commonEs).save,
      exact: true,
    })
    .click();
async function stageRemoval(page: Page, number: number) {
  await child(page, number)
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  const modal = page.locator("ion-modal.schedule-delete-dialog.show-modal");
  await modal
    .getByRole("button", { name: commonEn.scheduleRemove, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
}
const results = () =>
  state!.query(
    `SELECT jsonb_build_object('amounts',(SELECT jsonb_agg(jsonb_build_array(amount,version) ORDER BY id) FROM public.schedules WHERE flow_id='${id(50)}'),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.update' AND scope_id='${budget}'));`,
  );

for (const language of ["en", "es"] as const) {
  for (const amount of [0, 99]) {
    test(`${language} retained amount ${amount} preserves imported payments, receipts, overrides and closed history`, async ({
      page,
      context,
    }) => {
      await setup(language);
      const before = await state!.query(financial);
      await page.setViewportSize({
        width: language === "es" ? 393 : 1024,
        height: 852,
      });
      await open(page, origins.get(context)!);
      for (const number of [60, 66, 67, 68])
        await change(page, number, amount, language);
      expect(commands()).toHaveLength(0);
      await save(page, language);
      await expect(form(page)).toHaveCount(0);
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        command: "flow.update",
        expectedVersion: 1,
        scheduleAmounts: {
          expectedScopeRevision: 0,
          schedules: [60, 66, 67, 68].map((number) => ({
            scheduleId: id(number),
            expectedVersion: 1,
            amount,
          })),
        },
      });
      expect(await state!.query(financial)).toEqual(before);
      expect(await results()).toEqual({
        amounts: [
          [amount, 2],
          [amount, 2],
          [amount, 2],
          [amount, 2],
        ],
        version: 2,
        revision: 1,
        receipts: 1,
      });
      await page
        .getByTestId("flows-data-grid")
        .getByText("Synthetic source", { exact: true })
        .dblclick();
      await child(page, 66).locator('[slot="header"]').click();
      await expect(
        child(page, 66).getByRole("textbox", {
          name: (language === "en" ? commonEn : commonEs).scheduleAmount,
          exact: true,
        }),
      ).toHaveValue(language === "en" ? `¥${amount}` : `${amount}\u00a0JPY`);
    });
  }
}

test("discarding a changed amount sends no mutation and preserves financial rows", async ({
  page,
  context,
}) => {
  await setup();
  const before = await state!.query(financial);
  await open(page, origins.get(context)!);
  await change(page, 60, 99);
  await form(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await form(page)
    .getByRole("button", { name: commonEn.discard, exact: true })
    .click();
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  expect(await state!.query(financial)).toEqual(before);
});

test("mixed amount and removal use one coherent scope and preserve retained history", async ({
  page,
  context,
}) => {
  await setup();
  const before = await state!.query(
    `SELECT to_jsonb(h) FROM public.history h WHERE id='${id(280)}';`,
  );
  await open(page, origins.get(context)!);
  await change(page, 66, 99);
  await stageRemoval(page, 68);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    scheduleAmounts: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(66), expectedVersion: 1, amount: 99 }],
    },
    scheduleRemovals: {
      expectedScopeRevision: 0,
      schedules: [{ scheduleId: id(68), expectedVersion: 1 }],
    },
  });
  expect(
    await state!.query(
      `SELECT to_jsonb(h) FROM public.history h WHERE id='${id(280)}';`,
    ),
  ).toEqual(before);
  expect(await results()).toEqual({
    amounts: [
      [10, 1],
      [99, 2],
      [13, 1],
    ],
    version: 2,
    revision: 1,
    receipts: 1,
  });
});

for (const changed of ["amount", "root", "scope"] as const) {
  test(`stale ${changed} requires explicit current review before committing the retained amount`, async ({
    page,
    context,
  }) => {
    await setup();
    await open(page, origins.get(context)!);
    await change(page, 60, 77);
    const remote = {
      command: "flow.update",
      requestId: id(9950),
      budgetId: budget,
      flowId: id(changed === "scope" ? 51 : 50),
      expectedVersion: 1,
      patch:
        changed === "amount"
          ? {
              schedules: [60, 66, 67, 68].map((number) => ({
                id: id(number),
                amount: number === 60 ? 88 : number - 54,
                timing: {
                  kind: "one-time",
                  oneTimeDate: `2026-10-0${number === 60 ? 1 : number - 64}`,
                  startingPosition: 1,
                  endDate: null,
                },
              })),
            }
          : { description: "Synthetic concurrent metadata" },
      ...(changed === "amount"
        ? {
            scheduleAmounts: {
              expectedScopeRevision: 0,
              schedules: [
                { scheduleId: id(60), expectedVersion: 1, amount: 88 },
              ],
            },
          }
        : {}),
    };
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json(remote)});COMMIT;`,
    );
    const before = await state!.query(financial);
    await save(page);
    await expect(conflict(page)).toBeVisible();
    const retry = conflict(page).getByRole("button", {
      name: commonEn.conflictRetryChanges,
      exact: true,
    });
    await expect(retry).toBeEnabled();
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      expectedVersion: 1,
      scheduleAmounts: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, amount: 77 }],
      },
    });
    await retry.click();
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(2);
    expect(commands()[1]).toMatchObject({
      expectedVersion: changed === "scope" ? 1 : 2,
      scheduleAmounts: {
        expectedScopeRevision: 1,
        schedules: [
          {
            scheduleId: id(60),
            expectedVersion: changed === "amount" ? 2 : 1,
            amount: 77,
          },
        ],
      },
    });
    expect(commands()[1]!.requestId).not.toBe(commands()[0]!.requestId);
    expect(await state!.query(financial)).toEqual(before);
  });
}

for (const reload of [false, true]) {
  test(`uncertain amount retries its exact original review ${reload ? "after reload" : "inside the editor"}`, async ({
    page,
    context,
  }) => {
    await setup();
    const before = await state!.query(financial);
    await open(page, origins.get(context)!);
    await change(page, 60, 99);
    state!.loseNext("fn_flow_mutate");
    await save(page);
    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: commonEn.flowUnconfirmed }),
    ).toBeVisible();
    await expect(
      child(page, 60).getByRole("textbox", {
        name: commonEn.scheduleAmount,
        exact: true,
      }),
    ).toBeDisabled();
    const original = commands()[0];
    expect(original).toMatchObject({
      scheduleAmounts: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, amount: 99 }],
      },
    });
    if (reload) {
      await page.reload();
      const notice = page
        .getByRole("status")
        .filter({ hasText: commonEn.flowUnconfirmed });
      await expect(notice).toBeVisible();
      await notice
        .getByRole("button", { name: commonEn.retry, exact: true })
        .click();
      await expect(notice).toHaveCount(0);
    } else await save(page);
    await expect(form(page)).toHaveCount(0);
    await expect.poll(commands).toEqual([original, original]);
    expect(await state!.query(financial)).toEqual(before);
    expect(await results()).toEqual({
      amounts: [
        [99, 2],
        [12, 1],
        [13, 1],
        [14, 1],
      ],
      version: 2,
      revision: 1,
      receipts: 1,
    });
  });
}

test("a view-only member cannot change retained amounts", async ({
  page,
  context,
}) => {
  await setup();
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  await open(page, origins.get(context)!);
  await child(page, 60).locator('[slot="header"]').click();
  await expect(
    child(page, 60).getByRole("textbox", {
      name: commonEn.scheduleAmount,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(child(page, 60).getByTestId("schedule-read-amount")).toHaveText(
    "¥10",
  );
  expect(commands()).toHaveLength(0);
});

test("live writer revocation retires the changed amount draft without a save", async ({
  page,
  context,
}) => {
  await setup();
  const realtime = await open(page, origins.get(context)!);
  await change(page, 60, 99);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(form(page)).toHaveCount(0);
  expect(commands()).toHaveLength(0);
});

for (const removal of [false, true]) {
  test(`a newer observed scope ${removal ? "cannot silently upgrade removal review" : "is used by a fresh amount save"}`, async ({
    page,
    context,
  }) => {
    await setup();
    const realtime = await open(page, origins.get(context)!);
    await change(page, 60, 99);
    if (removal) await stageRemoval(page, 68);
    await state!.query(
      `BEGIN;${claims()}SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9951), budgetId: budget, flowId: id(51), expectedVersion: 1, patch: { name: "Synthetic observed revision" } })});COMMIT;`,
    );
    realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "budget", id: budget },
      reason: "queue-overflow",
    });
    await expect(page.getByTestId("flows-data-grid")).toContainText(
      "Synthetic observed revision",
    );
    await save(page);
    if (removal) {
      await expect(conflict(page)).toContainText(commonEn.scheduleDeleteReview);
      expect(commands()).toHaveLength(1);
      expect(commands()[0]).toMatchObject({
        scheduleAmounts: { expectedScopeRevision: 0 },
        scheduleRemovals: { expectedScopeRevision: 0 },
      });
      await conflict(page)
        .getByRole("button", {
          name: commonEn.conflictRetryChanges,
          exact: true,
        })
        .click();
    }
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(removal ? 2 : 1);
    expect(commands().at(-1)).toMatchObject({
      expectedVersion: 1,
      scheduleAmounts: {
        expectedScopeRevision: 1,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, amount: 99 }],
      },
      ...(removal ? { scheduleRemovals: { expectedScopeRevision: 1 } } : {}),
    });
  });
}

test.describe("touch amount entry", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test("an editor member saves a retained amount using touch and keyboard", async ({
    page,
    context,
  }) => {
    await setup();
    await state!.query(
      `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
    );
    const before = await state!.query(financial);
    await open(page, origins.get(context)!);
    await child(page, 60).locator('[slot="header"]').tap();
    const amount = child(page, 60).getByRole("textbox", {
      name: commonEn.scheduleAmount,
      exact: true,
    });
    await amount.tap();
    // Scroll assistance briefly paints a clone; type only after the real control is ready.
    await expect(amount).toHaveCount(1);
    await expect(amount).toBeFocused();
    await amount.fill("99");
    await expect(amount).toHaveValue("99");
    await amount.press("Tab");
    await form(page)
      .getByRole("button", { name: commonEn.save, exact: true })
      .tap();
    await expect(form(page)).toHaveCount(0);
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      scheduleAmounts: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, amount: 99 }],
      },
    });
    expect(await state!.query(financial)).toEqual(before);
  });
});
