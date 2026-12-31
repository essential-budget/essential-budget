import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { occurrenceMoveCommandSchema } from "../../packages/core/src/occurrence-move.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";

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
  await page.clock.setFixedTime(new Date("2026-11-07T12:00:00.000Z"));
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
const eventId = (schedule: number) => `${id(schedule)}:1`;
const grid = (page: Page) => page.locator(".planner-grid");
const row = (page: Page, schedule: number) =>
  grid(page).locator(`.ag-row[row-id="${eventId(schedule)}"]`);
const handle = (page: Page, schedule: number) =>
  row(page, schedule).locator("button.planner-order-handle");
const commands = () =>
  state!.requests
    .filter((entry) => entry.name === "fn_occurrence_move")
    .map((entry) => occurrenceMoveCommandSchema.parse(entry.request));
const visibleIds = (page: Page) =>
  grid(page)
    .locator(".ag-row:not(.header-row)")
    .evaluateAll((rows) =>
      [...rows]
        .sort(
          (a, b) =>
            a.getBoundingClientRect().top - b.getBoundingClientRect().top,
        )
        .map((row) => row.getAttribute("row-id")),
    );
async function setup(
  page: Page,
  origin: string,
  language: "en" | "es" = "en",
  view = "grid",
) {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(30)}','${budget}','Checking','checking',1750);
    INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(40)}','${budget}','Food','expense');
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(40)}','Rent',1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}','Hidden neighbor',2),
    ('${id(52)}','${budget}','${id(30)}','${id(40)}','Rent travel',3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',125,'one-time','2026-11-10'),
    ('${id(61)}','${budget}','${id(51)}',500,'one-time','2026-11-10'),
    ('${id(62)}','${budget}','${id(52)}',42,'one-time','2026-11-10'),
    ('${id(63)}','${budget}','${id(50)}',150,'one-time','2026-11-11'); SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/planner/${view}`,
  );
  if (view === "grid") {
    await expect
      .poll(() => visibleIds(page))
      .toEqual([60, 61, 62, 63].map(eventId));
    await expect(handle(page, 62)).toBeEnabled();
  } else
    await expect(
      page.locator(`[data-planner-event-id="${eventId(62)}"]`),
    ).toBeVisible();
  return realtime;
}
async function startGridDrag(page: Page, from: number, to: number) {
  await expect(handle(page, from)).toBeEnabled();
  const source = await handle(page, from).boundingBox(),
    target = await row(page, to).boundingBox();
  if (!source || !target)
    throw new Error("Visible Planner drag targets required");
  const x = source.x + source.width / 2;
  await page.mouse.move(x, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, target.y + target.height / 2, { steps: 12 });
  await expect(grid(page)).toHaveClass(/is-dragging/);
}
async function dragGrid(page: Page, from: number, to: number) {
  await startGridDrag(page, from, to);
  await page.mouse.up();
}
async function startCalendarDrag(
  page: Page,
  from: number,
  date: string,
  before?: number,
) {
  const locked = page.locator(".planner-calendar.drag-disabled");
  let x = 0;
  let y = 0;
  // A committed move is followed by two reads, and the calendar refuses a press
  // during either one. Start again only when it was locked around the press.
  await expect(async () => {
    await expect(locked).toHaveCount(0);
    const source = await page
      .locator(`[data-planner-event-id="${eventId(from)}"]`)
      .boundingBox();
    const target = await (
      before
        ? page.locator(`[data-planner-event-id="${eventId(before)}"]`)
        : page.locator(`[data-planner-day="${date}"] .fc-daygrid-day-events`)
    ).boundingBox();
    if (!source || !target)
      throw new Error("Visible calendar drop targets required");
    x = target.x + target.width / 2;
    y = target.y + 2;
    await page.mouse.move(
      source.x + source.width / 2,
      source.y + source.height / 2,
    );
    if (await locked.count()) throw new Error("Calendar locked before press");
    await page.mouse.down();
    if (await locked.count()) {
      await page.mouse.up();
      throw new Error("Calendar locked during press");
    }
  }).toPass({ timeout: 10000 });
  await page.mouse.move(x, y, { steps: 15 });
  await expect(page.locator(`[data-planner-day="${date}"]`)).toHaveClass(
    /fc-day-drop-target/,
  );
}
async function dragCalendar(
  page: Page,
  from: number,
  date: string,
  before?: number,
) {
  await startCalendarDrag(page, from, date, before);
  await page.mouse.up();
  await expect(page.locator(".fc-day-drop-target")).toHaveCount(0);
}
async function unchangedFinancials() {
  expect(
    await state!.query(`SELECT jsonb_build_object(
    'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),
    'schedules',(SELECT jsonb_agg(jsonb_build_array(id,version,amount,one_time_date) ORDER BY id) FROM public.schedules),
    'transactions',(SELECT count(*) FROM public.transactions));`),
  ).toEqual({
    balance: 1750,
    transactions: 0,
    schedules: [
      [id(60), 1, 125, "2026-11-10"],
      [id(61), 1, 500, "2026-11-10"],
      [id(62), 1, 42, "2026-11-10"],
      [id(63), 1, 150, "2026-11-11"],
    ],
  });
}
const receipts = () =>
  state!.query(
    "SELECT to_jsonb(count(*)) FROM public.mutation_receipts WHERE command='occurrence.move';",
  );
for (const language of ["en", "es"] as const) {
  test(`${language} Planner grid drag includes hidden neighbors and preserves separate schedules`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, origins.get(context)!, language);
    await page
      .getByRole("button", { name: labels.search, exact: true })
      .click();
    await page
      .getByRole("searchbox", { name: labels.searchBar, exact: true })
      .fill("Rent");
    await expect
      .poll(() => visibleIds(page))
      .toEqual([60, 62, 63].map(eventId));
    await dragGrid(page, 62, 60);
    await expect
      .poll(() => visibleIds(page))
      .toEqual([62, 60, 63].map(eventId));
    await expect(handle(page, 62)).toBeEnabled();
    expect(commands()).toHaveLength(1);
    expect(commands()[0]!.moves).toEqual([
      {
        flowId: id(52),
        scheduleId: id(62),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        payOnDate: "2026-11-10",
        sortOrder: "0",
      },
    ]);
    await page.reload();
    await expect
      .poll(() => visibleIds(page))
      .toEqual([62, 60, 61, 63].map(eventId));
    await expect.poll(receipts).toBe(1);
    await unchangedFinancials();
  });
  test(`${language} Planner keyboard ordering restores focus and the form lists unfiltered peers`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 852 });
    await setup(page, origins.get(context)!, language);
    await expect(handle(page, 62)).toHaveAccessibleName(
      labels.plannerMoveEvent.replace("{{name}}", "Rent travel"),
    );
    await expect(handle(page, 62)).toHaveAccessibleDescription(
      labels.plannerMoveInstructions,
    );
    await handle(page, 62).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect
      .poll(() => visibleIds(page))
      .toEqual([60, 62, 61, 63].map(eventId));
    await expect(handle(page, 62)).toBeFocused();
    await expect(handle(page, 62)).toBeEnabled();
    // At this width the header moves Search into the main menu.
    await page.getByRole("button", { name: labels.menu, exact: true }).click();
    await page
      .locator("ion-modal.main-menu-modal.show-modal")
      .getByRole("button", { name: labels.search, exact: true })
      .click();
    await page
      .getByRole("searchbox", { name: labels.searchBar, exact: true })
      .fill("Rent travel");
    await row(page, 62).click();
    await (
      await toolbarControl(page, labels.plannerMoveAction, labels.moreOptions)
    ).click();
    const modal = page.locator("ion-modal.planner-move-dialog.show-modal");
    await expect(modal).toBeVisible();
    await expect(modal.locator("select option")).toContainText([
      labels.plannerMoveFirst,
      "Rent (",
      "Hidden neighbor (",
    ]);
    await modal.getByLabel(labels.plannerMoveAfter).selectOption(eventId(61));
    await modal
      .getByRole("button", { name: labels.plannerMoveAction, exact: true })
      .click();
    await expect(modal).toHaveCount(0);
    await expect(handle(page, 62)).toBeEnabled();
    expect(commands()).toHaveLength(2);
    await expect.poll(receipts).toBe(2);
    await unchangedFinancials();
  });
  test(`${language} calendar same-day and empty-day drops submit once and keep controlled order`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, origins.get(context)!, language, "calendar");
    await dragCalendar(page, 62, "2026-11-10", 60);
    await expect.poll(() => commands().length).toBe(1);
    await expect.poll(receipts).toBe(1);
    const day = page.locator('[data-planner-day="2026-11-10"]');
    await expect(
      day.locator("[data-planner-event-id]").first(),
    ).toHaveAttribute("data-planner-event-id", eventId(62));
    await expect(page.locator(".planner-calendar")).not.toHaveClass(
      /drag-disabled/,
    );
    await dragCalendar(page, 62, "2026-11-12");
    await expect(
      page.locator(
        `[data-planner-day="2026-11-12"] [data-planner-event-id="${eventId(62)}"]`,
      ),
    ).toBeVisible();
    await expect(page.locator(".planner-calendar")).not.toHaveClass(
      /drag-disabled/,
    );
    expect(commands()).toHaveLength(2);
    expect(commands()[1]!.moves[0]).toMatchObject({
      scheduleId: id(62),
      position: 1,
      payOnDate: "2026-11-12",
      expectedVersion: 1,
      expectedFlowVersion: 2,
    });
    await expect.poll(receipts).toBe(2);
    await unchangedFinancials();
  });
}
for (const reload of [false, true])
  test(`Planner uncertain move retries the exact request ${reload ? "after reload" : "in place"}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    state!.loseNext("fn_occurrence_move");
    await dragGrid(page, 62, 60);
    const notice = page
      .locator('.budget-notice[role="status"]')
      .filter({ hasText: commonEn.occurrenceUnconfirmed });
    await expect(notice).toBeVisible();
    if (reload) {
      await page.reload();
      await expect(notice).toBeVisible();
    }
    await expect(handle(page, 62)).toBeDisabled();
    await notice
      .getByRole("button", { name: commonEn.retry, exact: true })
      .click();
    await expect(notice).toHaveCount(0);
    await expect(handle(page, 62)).toBeEnabled();
    expect(commands()).toHaveLength(2);
    expect(commands()[1]).toEqual(commands()[0]);
    await expect.poll(receipts).toBe(1);
    await unchangedFinancials();
  });
test("a pinned move form requires explicit current review after a concurrent write", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await row(page, 62).click();
  await (
    await toolbarControl(page, commonEn.plannerMoveAction, commonEn.moreOptions)
  ).click();
  const modal = page.locator("ion-modal.planner-move-dialog.show-modal");
  await modal.getByLabel(commonEn.plannerMoveAfter).selectOption("");
  await state!.query(
    `BEGIN;${claims()} SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(990), budgetId: budget, flowId: id(50), expectedVersion: 1, patch: { name: "Rent current" } })});COMMIT;`,
  );
  await modal
    .getByRole("button", { name: commonEn.plannerMoveAction, exact: true })
    .click();
  await expect(modal).toContainText(commonEn.plannerMoveChanged);
  const confirm = modal.getByRole("button", {
    name: commonEn.plannerMoveConfirmCurrent,
    exact: true,
  });
  await expect(confirm).toBeEnabled();
  await expect(modal.locator("select")).toContainText("Rent current");
  expect(commands()).toHaveLength(1);
  expect(await receipts()).toBe(0);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  await expect(handle(page, 62)).toBeEnabled();
  expect(commands()).toHaveLength(2);
  expect(commands()[1]!.requestId).not.toBe(commands()[0]!.requestId);
  expect(commands()[1]!.expectedScopeRevision).toBeGreaterThan(
    commands()[0]!.expectedScopeRevision,
  );
  await expect.poll(receipts).toBe(1);
  await unchangedFinancials();
});

test("outside and canceled grid gestures clean up before the next valid drag", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await startGridDrag(page, 62, 60);
  await page.mouse.move(4, 4, { steps: 8 });
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  expect(commands()).toHaveLength(0);
  expect(await receipts()).toBe(0);
  await startGridDrag(page, 62, 60);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  expect(commands()).toHaveLength(0);
  await dragGrid(page, 62, 60);
  await expect
    .poll(() => visibleIds(page))
    .toEqual([62, 60, 61, 63].map(eventId));
  await expect.poll(receipts).toBe(1);
});

test("calendar pointer-down retains its original through a read before drag activation", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const realtime = await setup(page, origins.get(context)!, "en", "calendar");
  const calendar = page.locator(".planner-calendar");
  await expect(calendar).not.toHaveClass(/drag-disabled/);
  const source = await page
    .locator(`[data-planner-event-id="${eventId(62)}"]`)
    .boundingBox();
  const target = await page
    .locator('[data-planner-day="2026-11-12"] .fc-daygrid-day-events')
    .boundingBox();
  if (!source || !target) throw new Error("Visible calendar targets required");
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  state!.holdNext("fn_budget_occurrences_read");
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect.poll(() => state!.waiting()).toBe(true);
  await expect(calendar).toHaveClass(/drag-disabled/);
  await page.mouse.move(target.x + target.width / 2, target.y + 2, {
    steps: 15,
  });
  await expect(page.locator('[data-planner-day="2026-11-12"]')).toHaveClass(
    /fc-day-drop-target/,
  );
  await page.mouse.up();
  await expect(page.locator(".fc-day-drop-target")).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  state!.release();
  await expect(
    page.locator(
      `[data-planner-day="2026-11-12"] [data-planner-event-id="${eventId(62)}"]`,
    ),
  ).toBeVisible();
  await expect.poll(receipts).toBe(1);
  expect(commands()).toHaveLength(1);
  await unchangedFinancials();
});

for (const boundary of ["read", "permission"] as const)
  test(`calendar pointer-down refuses a ${boundary} boundary and permits a later fresh gesture`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const realtime = await setup(page, origins.get(context)!, "en", "calendar");
    const calendar = page.locator(".planner-calendar");
    await expect(calendar).not.toHaveClass(/drag-disabled/);
    const source = await page
      .locator(`[data-planner-event-id="${eventId(62)}"]`)
      .boundingBox();
    const target = await page
      .locator('[data-planner-day="2026-11-12"] .fc-daygrid-day-events')
      .boundingBox();
    if (!source || !target)
      throw new Error("Visible calendar targets required");
    await page.mouse.move(
      source.x + source.width / 2,
      source.y + source.height / 2,
    );
    if (boundary === "permission") {
      await page.mouse.down();
      await state!.query(
        `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
      );
    } else state!.holdNext("fn_budget_occurrences_read");
    realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "budget", id: budget },
      reason: "queue-overflow",
    });
    if (boundary === "read")
      await expect.poll(() => state!.waiting()).toBe(true);
    else
      await expect(
        page.getByRole("button", {
          name: commonEn.viewOccurrenceAction,
          exact: true,
        }),
      ).toBeVisible();
    await expect(calendar).toHaveClass(/drag-disabled/);
    if (boundary === "read") await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + 2, {
      steps: 15,
    });
    await expect(page.locator(".fc-day-drop-target")).toHaveCount(0);
    await page.mouse.up();
    if (boundary === "read") state!.release();
    else {
      await state!.query(
        `UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
      );
      realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
        protocolVersion: 1,
        scope: { kind: "budget", id: budget },
        reason: "queue-overflow",
      });
    }
    await expect(calendar).not.toHaveClass(/drag-disabled/);
    expect(commands()).toHaveLength(0);
    expect(await receipts()).toBe(0);
    await dragCalendar(page, 62, "2026-11-12");
    await expect(
      page.locator(
        `[data-planner-day="2026-11-12"] [data-planner-event-id="${eventId(62)}"]`,
      ),
    ).toBeVisible();
    await expect.poll(receipts).toBe(1);
    expect(commands()).toHaveLength(1);
    await unchangedFinancials();
  });

test("a grid drop waits for an existing read while retaining its original review", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await startGridDrag(page, 62, 60);
  state!.holdNext("fn_budget_occurrences_read");
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect.poll(() => state!.waiting()).toBe(true);
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  expect(commands()).toHaveLength(0);
  state!.release();
  await expect
    .poll(() => visibleIds(page))
    .toEqual([62, 60, 61, 63].map(eventId));
  await expect(handle(page, 62)).toBeEnabled();
  expect(commands()).toHaveLength(1);
  await expect.poll(receipts).toBe(1);
});

test("revocation cancels an active Planner drag and disables movement actions", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await startGridDrag(page, 62, 60);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(handle(page, 62)).toBeDisabled();
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  await expect(
    await toolbarControl(
      page,
      commonEn.plannerMoveAction,
      commonEn.moreOptions,
    ),
  ).toBeDisabled();
  expect(commands()).toHaveLength(0);
  expect(await receipts()).toBe(0);
});

test("reloaded unknown precommit movement retains its original target for conflict review", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  state!.loseBeforeNext("fn_occurrence_move");
  await dragGrid(page, 62, 60);
  const notice = page
    .locator('.budget-notice[role="status"]')
    .filter({ hasText: commonEn.occurrenceUnconfirmed });
  await expect(notice).toBeVisible();
  expect(await receipts()).toBe(0);
  await state!.query(
    `BEGIN;${claims()} SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(990), budgetId: budget, flowId: id(50), expectedVersion: 1, patch: { name: "Rent current" } })});COMMIT;`,
  );
  await page.reload();
  await expect(notice).toBeVisible();
  await expect(row(page, 60)).toContainText("Rent current");
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  const modal = page.locator("ion-modal.planner-move-dialog.show-modal");
  await expect(modal).toContainText("Original move: Rent travel");
  const confirm = modal.getByRole("button", {
    name: commonEn.plannerMoveConfirmCurrent,
    exact: true,
  });
  await expect(confirm).toBeEnabled();
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toEqual(commands()[0]);
  expect(await receipts()).toBe(0);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  await expect(handle(page, 62)).toBeEnabled();
  expect(commands()).toHaveLength(3);
  expect(commands()[2]!.requestId).not.toBe(commands()[0]!.requestId);
  await expect.poll(receipts).toBe(1);
});

test("calendar cancellation and outside drops leave no marker or mutation", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page, origins.get(context)!, "en", "calendar");
  await startCalendarDrag(page, 62, "2026-11-10", 60);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".fc-day-drop-target")).toHaveCount(0);
  expect(commands()).toHaveLength(0);
  await startCalendarDrag(page, 62, "2026-11-10", 60);
  await page.mouse.move(4, 4, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".fc-day-drop-target")).toHaveCount(0);
  expect(await receipts()).toBe(0);
  await dragCalendar(page, 62, "2026-11-12");
  await expect(
    page.locator(
      `[data-planner-day="2026-11-12"] [data-planner-event-id="${eventId(62)}"]`,
    ),
  ).toBeVisible();
  await expect.poll(receipts).toBe(1);
});

test("calendar edge navigation uses the actual pointer day after changing months", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page, origins.get(context)!, "en", "calendar");
  await startCalendarDrag(page, 62, "2026-11-10", 60);
  const bounds = await page.locator(".planner-calendar").boundingBox();
  if (!bounds) throw new Error("Visible calendar required");
  await page.mouse.move(bounds.x + bounds.width - 2, bounds.y + 200, {
    steps: 12,
  });
  await expect(page.locator(".planner-calendar-title")).toContainText(
    "Dec 2026",
  );
  const day = page.locator('[data-planner-day="2026-12-10"]');
  const target = await day.boundingBox();
  if (!target) throw new Error("Visible December day required");
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 12 },
  );
  await expect(day).toHaveClass(/fc-day-drop-target/);
  await page.mouse.up();
  await expect(
    day.locator(`[data-planner-event-id="${eventId(62)}"]`),
  ).toBeVisible();
  await expect(page.locator(".planner-calendar")).not.toHaveClass(
    /drag-disabled/,
  );
  expect(commands()).toHaveLength(1);
  expect(commands()[0]!.moves[0]!.payOnDate).toBe("2026-12-10");
  await expect.poll(receipts).toBe(1);
  await unchangedFinancials();
});

test("sign-out retires a held Planner move response and its visible scope", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  state!.holdNext("fn_occurrence_move");
  await dragGrid(page, 62, 60);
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
    await expect(grid(page)).toHaveCount(0);
    state!.release();
    await expect(
      page.getByRole("button", { name: commonEn.signIn, exact: true }),
    ).toBeVisible();
    expect(commands()).toHaveLength(1);
  } finally {
    await second.close();
  }
});

test("a peer-only rank repair keeps the dragged event selected after recovery", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await state!
    .query(`UPDATE public.flows SET sort_order=CASE id WHEN '${id(52)}' THEN 2 ELSE 1 END,
    name=CASE id WHEN '${id(51)}' THEN 'Rent second' ELSE name END;SELECT to_jsonb(true);`);
  await page.reload();
  await expect
    .poll(() => visibleIds(page))
    .toEqual([60, 61, 62, 63].map(eventId));
  state!.loseNext("fn_occurrence_move");
  await dragGrid(page, 62, 61);
  const notice = page
    .locator('.budget-notice[role="status"]')
    .filter({ hasText: commonEn.occurrenceUnconfirmed });
  await expect(notice).toBeVisible();
  expect(commands()[0]!.moves).toEqual([
    {
      flowId: id(51),
      scheduleId: id(61),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: null,
      payOnDate: "2026-11-10",
      sortOrder: "3",
    },
  ]);
  await page.reload();
  await expect(notice).toBeVisible();
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(notice).toHaveCount(0);
  await expect(handle(page, 62)).toBeEnabled();
  await expect
    .poll(() => visibleIds(page))
    .toEqual([60, 62, 61, 63].map(eventId));
  await expect(row(page, 62)).toHaveAttribute("aria-selected", "true");
  expect(commands()[1]).toEqual(commands()[0]);
  expect(
    await state!.query(
      `SELECT jsonb_agg(version ORDER BY id) FROM public.flows;`,
    ),
  ).toEqual([1, 2, 1]);
  await expect.poll(receipts).toBe(1);
  await unchangedFinancials();
});

test("dropping across a week heading preserves the original schedule date", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await state!.query(
    `UPDATE public.schedules SET one_time_date='2026-11-16' WHERE id='${id(63)}';SELECT to_jsonb(true);`,
  );
  await page.reload();
  await expect(handle(page, 62)).toBeEnabled();
  await (
    await toolbarControl(page, commonEn.gridSettings, commonEn.moreOptions)
  ).click();
  const modal = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await modal.locator('ion-segment-button[value="headers"]').click();
  await modal.getByText(commonEn.plannerHeader_week, { exact: true }).click();
  await modal
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  const header = grid(page).locator('.ag-row[row-id="header:week:2026-11-15"]');
  await expect(header).toBeVisible();
  await expect(header.locator(".planner-order-handle")).toHaveCount(0);
  // Grouping animates row positions; manual coordinates need settled targets.
  await header.hover({ trial: true });
  await handle(page, 62).hover({ trial: true });
  const source = await handle(page, 62).boundingBox(),
    target = await header.boundingBox();
  if (!source || !target)
    throw new Error("Visible heading drag targets required");
  expect(target.y).toBeGreaterThan(source.y);
  const x = source.x + source.width / 2;
  await page.mouse.move(x, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, target.y + target.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(receipts).toBe(1);
  await expect(handle(page, 62)).toBeEnabled();
  expect(commands()).toHaveLength(1);
  expect(commands()[0]!.moves[0]).toMatchObject({
    scheduleId: id(62),
    position: 1,
    payOnDate: "2026-11-16",
  });
  expect(
    await state!
      .query(`SELECT jsonb_build_object('due',s.one_time_date,'payOn',c.patch->>'payOnDate','balance',a.balance)
    FROM public.schedules s JOIN public.occurrence_changes c ON c.schedule_id=s.id JOIN public.accounts a ON a.id='${id(30)}' WHERE s.id='${id(62)}';`),
  ).toEqual({ due: "2026-11-10", payOn: "2026-11-16", balance: 1750 });
});

test("replaying an older successful calendar move focuses the current event date", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page, origins.get(context)!, "en", "calendar");
  state!.loseNext("fn_occurrence_move");
  await dragCalendar(page, 62, "2026-11-12");
  const notice = page
    .locator('.budget-notice[role="status"]')
    .filter({ hasText: commonEn.occurrenceUnconfirmed });
  await expect(notice).toBeVisible();
  const original = commands()[0]!;
  const later = {
    ...original,
    requestId: id(991),
    expectedScopeRevision: original.expectedScopeRevision + 1,
    moves: [
      {
        ...original.moves[0]!,
        expectedFlowVersion: 2,
        expectedVersion: 1,
        payOnDate: "2026-12-10",
      },
    ],
  };
  await state!.query(
    `BEGIN;${claims()} SELECT public.fn_occurrence_move(${json(later)});COMMIT;`,
  );
  await page.reload();
  await expect(notice).toBeVisible();
  await notice
    .getByRole("button", { name: commonEn.retry, exact: true })
    .click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator(".planner-calendar-title")).toContainText(
    "Dec 2026",
  );
  await expect(
    page.locator(
      `[data-planner-day="2026-12-10"] [data-planner-event-id="${eventId(62)}"]`,
    ),
  ).toBeVisible();
  expect(commands()).toHaveLength(2);
  expect(commands()[1]).toEqual(original);
  await expect.poll(receipts).toBe(2);
  await unchangedFinancials();
});
