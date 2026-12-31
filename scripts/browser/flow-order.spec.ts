import { expect, type Page } from "@playwright/test";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { browserConnection } from "../../packages/platform/tests/browser-auth-fixture.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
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
const grid = (page: Page) => page.getByTestId("flows-data-grid");
const row = (page: Page, value: number) =>
  grid(page).locator(`.ag-row[row-id="${id(value)}"]`);
const handle = (page: Page, value: number) =>
  row(page, value).locator("button.flow-order-handle");
const commands = () =>
  state!.requests
    .filter((x) => x.name === "fn_flow_mutate")
    .map((x) => flowCommandSchema.parse(x.request));
const visibleIds = (page: Page) =>
  grid(page)
    .locator(".ag-row")
    .evaluateAll((rows) =>
      [...rows]
        .sort(
          (a, b) =>
            a.getBoundingClientRect().top - b.getBoundingClientRect().top,
        )
        .map((row) => row.getAttribute("row-id")),
    );
async function setup(page: Page, origin: string, language: "en" | "es" = "en") {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${id(30)}','${budget}','Checking','checking',1750);
    INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(40)}','${budget}','Food','expense');
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(40)}','Rent',1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}','Hidden neighbor',2),
    ('${id(52)}','${budget}','${id(30)}','${id(40)}','Rent travel',3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',125,'one-time','2024-02-29'),
    ('${id(61)}','${budget}','${id(51)}',500,'one-time','2024-02-29'),
    ('${id(62)}','${budget}','${id(52)}',42,'one-time','2024-02-29'); SELECT to_jsonb(true);`);
  const realtime = await state.connect(
    page,
    origin,
    `/budgets/${budget}/flows`,
  );
  await expect.poll(() => visibleIds(page)).toEqual([id(50), id(51), id(52)]);
  await expect(handle(page, 52)).toBeEnabled();
  return realtime;
}
async function startDrag(page: Page, from: number, to: number) {
  // A refresh disables the handle, and a press during one starts nothing. Start again
  // only when it was disabled around the press.
  let x = 0;
  let y = 0;
  await expect(async () => {
    await expect(handle(page, from)).toBeEnabled();
    const source = await handle(page, from).boundingBox(),
      target = await row(page, to).boundingBox();
    if (!source || !target)
      throw new Error("Visible synthetic flow drag targets required");
    x = source.x + source.width / 2;
    y = target.y + target.height / 2;
    await page.mouse.move(x, source.y + source.height / 2);
    if (await handle(page, from).isDisabled())
      throw new Error("Handle disabled before press");
    await page.mouse.down();
    if (await handle(page, from).isDisabled()) {
      await page.mouse.up();
      throw new Error("Handle disabled during press");
    }
  }).toPass({ timeout: 10000 });
  await page.mouse.move(x, y, { steps: 12 });
  await expect(grid(page)).toHaveClass(/is-dragging/);
}
async function drag(page: Page, from: number, to: number) {
  await startDrag(page, from, to);
  await page.mouse.up();
}
const snapshot = () =>
  state!.query(`SELECT jsonb_build_object(
  'order',(SELECT jsonb_agg(id ORDER BY sort_order,id) FROM public.flows),
  'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows),
  'children',(SELECT jsonb_agg(jsonb_build_array(id,flow_id,version,amount) ORDER BY id) FROM public.schedules),
  'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),
  'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='flow.reorder'));`);
const children = [
  [id(60), id(50), 1, 125],
  [id(61), id(51), 1, 500],
  [id(62), id(52), 1, 42],
];
for (const language of ["en", "es"] as const) {
  test(`${language} filtered flow dragging preserves hidden neighbors, schedules and balances across reload`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 1024, height: 852 });
    await setup(page, origins.get(context)!, language);
    await page
      .getByRole("button", { name: labels.search, exact: true })
      .click();
    await page
      .getByRole("searchbox", { name: labels.searchBar, exact: true })
      .fill("Rent");
    await expect.poll(() => visibleIds(page)).toEqual([id(50), id(52)]);
    await drag(page, 52, 50);
    await expect.poll(() => visibleIds(page)).toEqual([id(52), id(50)]);
    await expect(handle(page, 52)).toBeEnabled();
    expect(commands()).toHaveLength(1);
    expect(commands()[0]).toMatchObject({
      command: "flow.reorder",
      order: [
        { flowId: id(52), expectedVersion: 1 },
        { flowId: id(50), expectedVersion: 1 },
        { flowId: id(51), expectedVersion: 1 },
      ],
    });
    await page.reload();
    await expect.poll(() => visibleIds(page)).toEqual([id(52), id(50), id(51)]);
    expect(await snapshot()).toEqual({
      order: [id(52), id(50), id(51)],
      versions: [2, 2, 2],
      children,
      balance: 1750,
      receipts: 1,
    });
  });
  test(`${language} keyboard flow ordering names its handle, respects bounds and restores focus`, async ({
    page,
    context,
  }) => {
    const labels = language === "en" ? commonEn : commonEs;
    await page.setViewportSize({ width: 393, height: 852 });
    await setup(page, origins.get(context)!, language);
    await expect(handle(page, 50)).toHaveAccessibleName(
      labels.flowMove.replace("{{name}}", "Rent"),
    );
    await expect(handle(page, 50)).toHaveAccessibleDescription(
      labels.flowMoveInstructions,
    );
    await handle(page, 50).focus();
    await page.keyboard.press("Alt+ArrowUp");
    expect(commands()).toHaveLength(0);
    await expect(handle(page, 50)).toBeFocused();
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(() => visibleIds(page)).toEqual([id(51), id(50), id(52)]);
    await expect(handle(page, 50)).toBeFocused();
    await expect(handle(page, 50)).toBeEnabled();
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(() => visibleIds(page)).toEqual([id(50), id(51), id(52)]);
    await expect(handle(page, 50)).toBeFocused();
    expect(commands()).toHaveLength(2);
    expect(await snapshot()).toEqual({
      order: [id(50), id(51), id(52)],
      versions: [3, 3, 3],
      children,
      balance: 1750,
      receipts: 2,
    });
  });
}
for (const reload of [false, true])
  test(`an uncertain flow order retries the exact request ${reload ? "after reload" : "in the current grid"}`, async ({
    page,
    context,
  }) => {
    await setup(page, origins.get(context)!);
    state!.loseNext("fn_flow_mutate");
    await drag(page, 52, 50);
    const notice = page
      .locator('.budget-notice[role="status"]')
      .filter({ hasText: commonEn.flowUnconfirmed });
    await expect(notice).toBeVisible();
    if (reload) {
      await page.reload();
      await expect(notice).toBeVisible();
    }
    state!.holdNext("fn_flow_mutate");
    await notice
      .getByRole("button", { name: commonEn.retry, exact: true })
      .click();
    await expect.poll(() => state!.waiting()).toBe(true);
    expect(commands()).toHaveLength(2);
    expect(commands()[0]).toEqual(commands()[1]);
    const refresh = await toolbarControl(
      page,
      commonEn.refreshFlows,
      commonEn.moreOptions,
    );
    await expect(refresh).toBeDisabled();
    state!.release();
    await expect(refresh).toBeEnabled();
    await expect(notice).toHaveCount(0);
    expect(await snapshot()).toEqual({
      order: [id(52), id(50), id(51)],
      versions: [2, 2, 2],
      children,
      balance: 1750,
      receipts: 1,
    });
  });
test("a flow drag keeps its complete review through a concurrent refresh and requires a new gesture after conflict", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await startDrag(page, 52, 50);
  await state!.query(
    `BEGIN;${claims()} SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(990), budgetId: budget, flowId: id(50), expectedVersion: 1, patch: { name: "Rent current" } })});COMMIT;`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(row(page, 50)).toContainText("Rent current");
  await page.mouse.up();
  await expect(
    page.getByRole("status").filter({ hasText: commonEn.flowOrderChanged }),
  ).toBeVisible();
  expect(commands()).toHaveLength(1);
  expect(commands()[0]).toMatchObject({
    command: "flow.reorder",
    order: [
      { flowId: id(52), expectedVersion: 1 },
      { flowId: id(50), expectedVersion: 1 },
      { flowId: id(51), expectedVersion: 1 },
    ],
  });
  expect(await snapshot()).toMatchObject({
    order: [id(50), id(51), id(52)],
    versions: [2, 1, 1],
    receipts: 0,
  });
  await drag(page, 52, 50);
  await expect(handle(page, 52)).toBeEnabled();
  await expect.poll(snapshot).toEqual({
    order: [id(52), id(50), id(51)],
    versions: [3, 2, 2],
    children,
    balance: 1750,
    receipts: 1,
  });
});
test("revocation during a flow drag cancels the captured review and disables writer handles", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  await startDrag(page, 52, 50);
  await state!.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(handle(page, 52)).toBeDisabled();
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  expect(commands()).toHaveLength(0);
  expect(await snapshot()).toMatchObject({
    order: [id(50), id(51), id(52)],
    versions: [1, 1, 1],
    receipts: 0,
  });
});
test("leaving the flow grid cancels a drag without changing the stored order", async ({
  page,
  context,
}) => {
  await setup(page, origins.get(context)!);
  await startDrag(page, 52, 50);
  await page.mouse.move(4, 4, { steps: 8 });
  await page.mouse.up();
  await expect(grid(page)).not.toHaveClass(/is-dragging/);
  expect(commands()).toHaveLength(0);
  expect(await snapshot()).toMatchObject({
    order: [id(50), id(51), id(52)],
    versions: [1, 1, 1],
    receipts: 0,
  });
  await drag(page, 52, 50);
  await expect.poll(() => visibleIds(page)).toEqual([id(52), id(50), id(51)]);
  await expect(handle(page, 52)).toBeEnabled();
  expect(commands()).toHaveLength(1);
});
test("sign-out retires a held flow-order response and leaves no financial grid", async ({
  page,
  context,
}) => {
  const realtime = await setup(page, origins.get(context)!);
  state!.holdNext("fn_flow_mutate");
  await drag(page, 52, 50);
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
test.describe("touch flow ordering", () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test("touch dragging preserves the complete flow set without opening an editor", async ({
    page,
    context,
    browserName,
  }) => {
    expect(page.viewportSize()).toEqual({ width: 393, height: 852 });
    await setup(page, origins.get(context)!);
    expect(
      await grid(page).evaluate(
        (element) =>
          element.ownerDocument.defaultView?.matchMedia("(pointer: coarse)")
            .matches,
      ),
    ).toBe(true);
    await grid(page).evaluate((element) => {
      element.addEventListener(
        "touchstart",
        (event: { readonly isTrusted: boolean }) => {
          element.setAttribute("data-native-touch", String(event.isTrusted));
        },
        { once: true },
      );
    });
    await handle(page, 52).tap();
    await expect(grid(page)).toHaveAttribute("data-native-touch", "true");
    await grid(page).evaluate((element) =>
      element.removeAttribute("data-native-touch"),
    );
    const source = await handle(page, 52).boundingBox(),
      target = await row(page, 50).boundingBox();
    if (!source || !target)
      throw new Error("Visible synthetic touch targets required");
    const x = source.x + source.width / 2,
      startY = source.y + 2,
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
          touchPoints: [{ x, y: startY - 10 }],
        });
        await expect(grid(page)).toHaveClass(/is-dragging/);
        for (let step = 1; step <= 8; step++)
          await session.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              { x, y: startY - 10 + ((endY - startY + 10) * step) / 8 },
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
      // No public native swipe API is exposed here; dispatch to the actual hit
      // target and retain it for the gesture, as native TouchEvents do.
      const touchTarget = await handle(page, 52).evaluateHandle(
        (element, { x, y }) => element.ownerDocument.elementFromPoint(x, y),
        { x, y: startY },
      );
      const touch = async (
        type: "touchstart" | "touchmove" | "touchend",
        y: number,
      ) =>
        touchTarget.evaluate(
          (element, { type, x, y }) => {
            if (!element || !element.closest(".flow-order-handle"))
              throw new Error("Expected the visible flow touch handle");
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
      await touch("touchmove", startY - 10);
      await expect(grid(page)).toHaveClass(/is-dragging/);
      for (let step = 1; step <= 8; step++)
        await touch(
          "touchmove",
          startY - 10 + ((endY - startY + 10) * step) / 8,
        );
      await touch("touchend", endY);
      await touchTarget.dispose();
    }
    await expect.poll(() => visibleIds(page)).toEqual([id(52), id(50), id(51)]);
    await expect(handle(page, 52)).toBeEnabled();
    expect(commands()).toHaveLength(1);
    await expect(
      page.locator("ion-modal.flow-form-dialog.show-modal"),
    ).toHaveCount(0);
    expect(await snapshot()).toEqual({
      order: [id(52), id(50), id(51)],
      versions: [2, 2, 2],
      children,
      balance: 1750,
      receipts: 1,
    });
  });
});
