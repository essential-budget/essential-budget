import {
  preferenceKey,
  subscriptionRequestSchema,
} from "@essential-budget/platform";
import { expect, test, type Page } from "@playwright/test";
import { routeSyntheticRealtime } from "./realtime-fixture.js";
import { browserTestOrigins } from "./servers.js";
const connection = {
  id: "00000000-0000-4000-8000-000000000010",
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const userId = "00000000-0000-4000-8000-000000000001";
const budgetId = "00000000-0000-4000-8000-000000000002";
const serviceOrigin = `https://${connection.projectReference}.supabase.co`;
const link =
  "https://budget.example.invalid/#connect=" +
  encodeURIComponent(JSON.stringify(connection));
const session = {
  access_token:
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: userId,
        session_id: "00000000-0000-4000-8000-000000000020",
        role: "authenticated",
        aud: "authenticated",
        iss: serviceOrigin + "/auth/v1",
        exp: 4102444800,
      }),
    ).toString("base64url") +
    ".synthetic",
  refresh_token: "synthetic-refresh-token",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: 4102444800,
  user: {
    id: userId,
    email: "member@example.invalid",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
  },
};
const bootstrap = {
  state: "ready",
  mode: "hosted",
  instanceId: "00000000-0000-4000-8000-000000000003",
  user: { id: userId, email: "member@example.invalid" },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: budgetId,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 1,
  budgets: [
    {
      id: budgetId,
      name: "Household",
      currency: "USD",
      permission: "owner",
      version: 1,
    },
  ],
};
async function routeService(
  page: Page,
  options: {
    failure?: boolean;
    required?: boolean;
    logoutFailure?: boolean;
    cursorMode?: "pruned" | "ahead-once" | "ahead-always";
  } = {},
) {
  const realtime = await routeSyntheticRealtime(page);
  const calls: string[] = [];
  const cursors: unknown[] = [];
  let bootstrapReads = 0;
  let budgetReads = 0;
  const unexpected: string[] = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === serviceOrigin) {
      if (
        ![
          "/rest/v1/rpc/fn_budgets_read",
          "/rest/v1/rpc/fn_budget_navigation_read",
          "/rest/v1/rpc/fn_changes_read",
          "/rest/v1/rpc/fn_home_dashboard_read",
          "/rest/v1/rpc/fn_notifications_read",
        ].includes(url.pathname)
      )
        calls.push(url.pathname);
      let body: unknown;
      let status = 200;
      if (url.pathname === "/auth/v1/token") {
        if (options.failure) {
          body = { code: "invalid_credentials", msg: "PRIVATE_DIAGNOSTIC" };
          status = 400;
        } else body = session;
      } else if (url.pathname === "/auth/v1/logout") {
        status = options.logoutFailure ? 503 : 204;
        body = options.logoutFailure
          ? { message: "synthetic service failure" }
          : undefined;
      } else if (url.pathname === "/rest/v1/rpc/fn_session_bootstrap") {
        bootstrapReads += 1;
        body = options.required
          ? {
              state: "membership-required",
              mode: "hosted",
              instanceId: bootstrap.instanceId,
              userId,
            }
          : {
              ...bootstrap,
              scopeRevision:
                options.cursorMode === "ahead-once" && bootstrapReads > 1
                  ? 0
                  : options.cursorMode === "pruned" && bootstrapReads > 1
                    ? 2
                    : 1,
              budgets: bootstrap.budgets.map((budget) => ({
                ...budget,
                name:
                  options.cursorMode === "pruned" && bootstrapReads > 1
                    ? "After retention"
                    : budget.name,
              })),
            };
      } else if (url.pathname === "/rest/v1/rpc/fn_changes_read") {
        const request = subscriptionRequestSchema.parse(
          route.request().postDataJSON().request,
        );
        cursors.push(request);
        const current =
          options.cursorMode === "pruned"
            ? 2
            : options.cursorMode?.startsWith("ahead")
              ? 0
              : 1;
        const floor = options.cursorMode === "pruned" ? 2 : 0;
        body = {
          ...request,
          scopeRevision: current,
          minimumRetainedRevision: floor,
          ...(request.afterRevision < floor
            ? { state: "resync", reason: "history-pruned" }
            : request.afterRevision > current
              ? { state: "resync", reason: "revision-ahead" }
              : { state: "changes", changes: [] }),
        };
      } else if (url.pathname === "/rest/v1/rpc/fn_budget_navigation_read") {
        body = {
          selectedBudgetId: bootstrap.selectedBudgetId,
          orderedBudgetIds: bootstrap.budgets.map((value) => value.id),
          version: 1,
          scopeRevision: 1,
        };
      } else if (url.pathname === "/rest/v1/rpc/fn_budgets_read") {
        budgetReads += 1;
        body = {
          scopeRevision:
            options.cursorMode === "pruned"
              ? 2
              : options.cursorMode === "ahead-once"
                ? 0
                : 1,
          budgets: bootstrap.budgets.map((budget) => ({
            ...budget,
            name:
              options.cursorMode === "pruned" ? "After retention" : budget.name,
            receiptsFirst: false,
            shareDetailsVisibleToAll: false,
            sharingMode: "personal",
            isAiGenerated: false,
            themeId: null,
            iconSetId: null,
            createdAt: "2026-10-31T00:00:00.000Z",
            updatedAt: "2026-10-31T00:00:00.000Z",
          })),
        };
      } else if (url.pathname === "/rest/v1/rpc/fn_home_dashboard_read") {
        body = {
          recentReceipts: [],
          recentShoppingLists: [],
          recentRecipes: [],
          themes: [],
          iconSets: [],
        };
      } else if (url.pathname === "/rest/v1/rpc/fn_notifications_read") {
        body = {
          actorId: userId,
          scopeRevision: 1,
          after: null,
          nextAfter: null,
          totalCount: 0,
          unreadCount: 0,
          items: [],
        };
      } else {
        unexpected.push(url.pathname);
        await route.abort();
        return;
      }
      await route.fulfill({
        status,
        headers: {
          "content-type": "application/json",
          "x-supabase-api-version": "2024-01-01",
          "access-control-expose-headers": "x-supabase-api-version",
        },
        ...(status === 204 ? {} : { body: JSON.stringify(body) }),
      });
    } else if (url.hostname === "127.0.0.1") await route.continue();
    else {
      unexpected.push(url.origin);
      await route.abort();
    }
  });
  return {
    calls,
    unexpected,
    cursors,
    budgetReads: () => budgetReads,
    realtime,
  };
}
async function openGroup(page: Page) {
  await page.goto(browserTestOrigins.web);
  await page.getByRole("button", { name: "Open a group", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Group connection link", exact: true })
    .fill(link);
  await page
    .locator("form")
    .getByRole("button", { name: "Open a group", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.locator("ion-modal").getByRole("heading", { name: "Synthetic group" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page).toHaveURL(browserTestOrigins.web + "/");
  await expect(
    page.getByRole("heading", { name: "Sign in to Synthetic group" }),
  ).toBeVisible();
}
async function signIn(page: Page) {
  await page
    .getByRole("textbox", { name: "Email", exact: true })
    .fill("member@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
test("browser group confirmation, password sign-in, restored bootstrap and sign-out", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { calls, unexpected } = await routeService(page);
  await openGroup(page);
  expect(calls).toEqual([]);
  await signIn(page);
  await expect(
    page.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  expect(calls).toEqual([
    "/auth/v1/token",
    "/rest/v1/rpc/fn_session_bootstrap",
  ]);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  expect(calls).toEqual([
    "/auth/v1/token",
    "/rest/v1/rpc/fn_session_bootstrap",
    "/rest/v1/rpc/fn_session_bootstrap",
  ]);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to Synthetic group" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("essential-budget:auth:" + "a".repeat(20)),
    ),
  ).toBeNull();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Sign in to Synthetic group" }),
  ).toBeVisible();
  expect(
    calls.filter((path) => path === "/rest/v1/rpc/fn_session_bootstrap"),
  ).toHaveLength(2);
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});
test("browser rejects invalid links and sanitizes failed sign-in without retaining password", async ({
  page,
}) => {
  const { calls, unexpected } = await routeService(page, { failure: true });
  await page.goto(browserTestOrigins.web + "/groups");
  await page
    .getByRole("textbox", { name: "Group connection link", exact: true })
    .fill("https://evil.example.invalid/?token=secret");
  await page
    .locator("form")
    .getByRole("button", { name: "Open a group", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "This group link is invalid",
  );
  expect(calls).toEqual([]);
  await openGroup(page);
  await signIn(page);
  await expect(page.getByRole("alert")).toContainText(
    "Sign in again to continue.",
  );
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(page.locator("body")).not.toContainText("PRIVATE_DIAGNOSTIC");
  expect(calls).toEqual(["/auth/v1/token"]);
  expect(unexpected).toEqual([]);
});
test("browser displays missing group membership separately from sign-in errors", async ({
  page,
}) => {
  const { unexpected } = await routeService(page, { required: true });
  await openGroup(page);
  await signIn(page);
  await expect(page.getByRole("status")).toContainText(
    "Your account does not have access to this group.",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test("sign-out invalidates another open tab even when remote revocation fails", async ({
  page,
  context,
}) => {
  await routeService(page, { logoutFailure: true });
  await openGroup(page);
  await signIn(page);
  await expect(
    page.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  const other = await context.newPage();
  const { calls, unexpected } = await routeService(other);
  await other.goto(browserTestOrigins.web);
  await expect(
    other.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    other.getByRole("heading", { name: "Sign in to Synthetic group" }),
  ).toBeVisible();
  expect(calls).toEqual(["/rest/v1/rpc/fn_session_bootstrap"]);
  expect(unexpected).toEqual([]);
  await other.close();
});
for (const width of [360, 1280]) {
  test(`group sign-in retains reachable fields at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 720 });
    const { calls, unexpected } = await routeService(page);
    await openGroup(page);
    const email = page.getByRole("textbox", { name: "Email", exact: true });
    const password = page.getByLabel("Password", { exact: true });
    await email.scrollIntoViewIfNeeded();
    await expect(email).toBeVisible();
    const bounds = await email.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await password.scrollIntoViewIfNeeded();
    await expect(password).toBeVisible();
    await page.screenshot({
      path: info.outputPath("group-sign-in.png"),
      fullPage: true,
    });
    expect(calls).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}

test("incoming connection fragments are cleared before group confirmation", async ({
  page,
}) => {
  const { calls, unexpected } = await routeService(page);
  await page.goto(browserTestOrigins.web + "/" + new URL(link).hash);
  await expect(page).toHaveURL(browserTestOrigins.web + "/groups");
  await page
    .locator("form")
    .getByRole("button", { name: "Open a group", exact: true })
    .click();
  await expect(
    page.locator("ion-modal").getByRole("heading", { name: "Synthetic group" }),
  ).toBeVisible();
  expect(calls).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("a pruned cursor reloads the complete authorized collection", async ({
  page,
}) => {
  const f = await routeService(page, { cursorMode: "pruned" });
  await openGroup(page);
  await signIn(page);
  await expect(
    page.getByRole("button", { name: "After retention", exact: true }),
  ).toBeVisible();
  expect(f.cursors).toContainEqual({
    scope: { kind: "personal", id: userId },
    afterRevision: 1,
  });
  await expect.poll(f.budgetReads).toBeGreaterThan(0);
  expect(
    f.calls.filter((path) => path.endsWith("fn_session_bootstrap")),
  ).toHaveLength(2);
  expect(f.unexpected).toEqual([]);
});

test("a future cursor resets the scoped baseline once without another sign-in", async ({
  page,
}) => {
  const f = await routeService(page, { cursorMode: "ahead-once" });
  await openGroup(page);
  const command = {
    command: "budget.create",
    requestId: "00000000-0000-4000-8000-000000000099",
    input: { name: "Unconfirmed synthetic budget", currency: "USD" },
  };
  const key = `essential-budget:budget-mutation:v1:${preferenceKey({ instance: serviceOrigin + ":" + bootstrap.instanceId, user: userId })}:${command.requestId}`;
  await page.evaluate(
    ({ key, command }) => localStorage.setItem(key, JSON.stringify(command)),
    { key, command },
  );
  await signIn(page);
  await expect.poll(() => f.budgetReads()).toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  expect(
    f.calls.filter((path) => path.endsWith("fn_session_bootstrap")),
  ).toHaveLength(2);
  expect(f.calls.filter((path) => path.endsWith("/token"))).toHaveLength(1);
  expect(f.cursors).toContainEqual({
    scope: { kind: "personal", id: userId },
    afterRevision: 0,
  });
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
    JSON.stringify(command),
  );
  expect(
    f.calls.filter((path) => path.endsWith("fn_budget_mutate")),
  ).toHaveLength(0);
  await expect.poll(f.realtime.count).toBe(1);
  expect(f.unexpected).toEqual([]);
});

test("repeated future cursors stop at a visible retry boundary", async ({
  page,
}) => {
  const options: { cursorMode?: "ahead-always" } = {
    cursorMode: "ahead-always",
  };
  const f = await routeService(page, options);
  await openGroup(page);
  await signIn(page);
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toBeVisible();
  expect(
    f.calls.filter((path) => path.endsWith("fn_session_bootstrap")),
  ).toHaveLength(2);
  expect(f.budgetReads()).toBe(0);
  await expect.poll(f.realtime.count).toBe(0);
  delete options.cursorMode;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => f.budgetReads()).toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Household", exact: true }),
  ).toBeVisible();
  expect(
    f.calls.filter((path) => path.endsWith("fn_session_bootstrap")),
  ).toHaveLength(3);
  await expect.poll(f.realtime.count).toBe(1);
  expect(f.unexpected).toEqual([]);
});
