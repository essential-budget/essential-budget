import {
  setup as restorePublicationSetup,
  publish as publishRestore,
} from "../tests/restore-publication-fixture.js";
import { auth as restoreAuth } from "../tests/portable-restore-fixture.js";
import {
  changeReadResultSchema,
  type ChangeReadResult,
} from "../../packages/core/src/change-cursor.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";
import { readFileSync, writeFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import {
  budgetCommandSchema,
  budgetMutationResultSchema,
  bootstrapSchema,
} from "../../packages/core/src/index.js";
import {
  id,
  budget,
  json,
  fixture,
  claims,
} from "../tests/mutation-fixture.js";

const connection = {
  id: id(900),
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = `https://${connection.projectReference}.supabase.co`;
let database: DisposableDatabase;
const measurements: Record<string, number> = {};
test.beforeAll(async () => {
  test.setTimeout(120000);
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(fixture);
});
test.afterAll(async () => {
  if (database) await database.dispose();
  writeFileSync(
    ".local/realtime-browser-measurements.json",
    JSON.stringify(measurements, null, 2),
  );
});
async function rpc(
  name:
    | "fn_session_bootstrap"
    | "fn_budgets_read"
    | "fn_home_dashboard_read"
    | "fn_budget_navigation_read"
    | "fn_budget_ownership_read"
    | "fn_budget_deletion_read"
    | "fn_notifications_read"
    | "fn_budget_mutate"
    | "fn_changes_read",
  request: unknown = {},
  actor = 1,
) {
  const argument = name === "fn_session_bootstrap" ? "" : json(request);
  const output = await database.sql(`BEGIN;
 CREATE TEMP TABLE rpc_response(value jsonb) ON COMMIT DROP;
 GRANT INSERT,SELECT ON rpc_response TO authenticated;
 ${claims(actor)}
 DO $boundary$ BEGIN
 INSERT INTO rpc_response VALUES(jsonb_build_object('ok',true,'result',public.${name}(${argument})));
 EXCEPTION WHEN OTHERS THEN
 INSERT INTO rpc_response VALUES(jsonb_build_object('ok',false,'error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM)));
 END $boundary$;
 SELECT value FROM rpc_response;
 COMMIT;`);
  const value: unknown = JSON.parse(output.split("\n").at(-2) ?? "");
  if (
    typeof value !== "object" ||
    value === null ||
    !("ok" in value) ||
    typeof value.ok !== "boolean"
  )
    throw new Error("Invalid synthetic RPC response");
  if (value.ok && "result" in value)
    return { ok: true as const, result: value.result };
  if ("error" in value) return { ok: false as const, error: value.error };
  throw new Error("Missing synthetic RPC result");
}
function authSession(actor: number) {
  return {
    access_token:
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: id(actor),
          session_id: id(100 + actor),
          role: "authenticated",
          aud: "authenticated",
          iss: origin + "/auth/v1",
          exp: 4102444800,
        }),
      ).toString("base64url") +
      ".synthetic",
    refresh_token: "synthetic-refresh",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4102444800,
    user: {
      id: id(actor),
      email: "member@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00.000Z",
    },
  };
}
async function connect(page: Page, actor = 1) {
  const realtime = await routeSyntheticRealtime(page);
  const session = authSession(actor);
  await page.addInitScript(
    ({ connection, session }) => {
      localStorage.setItem(
        "essential-budget:connections:v1",
        JSON.stringify({
          selectedId: connection.id,
          connections: [connection],
        }),
      );
      localStorage.setItem(
        `essential-budget:auth:${connection.projectReference}`,
        JSON.stringify(session),
      );
    },
    { connection, session },
  );
  const mutations: unknown[] = [];
  const cursors: ChangeReadResult[] = [];
  const unexpected: string[] = [];
  let drop = false;
  let reads = 0;
  let bootstraps = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:18476") {
      await route.continue();
      return;
    }
    if (url.origin !== origin) {
      unexpected.push(url.origin);
      await route.abort();
      return;
    }
    const name = url.pathname.slice("/rest/v1/rpc/".length);
    if (
      ![
        "fn_session_bootstrap",
        "fn_budgets_read",
        "fn_home_dashboard_read",
        "fn_budget_navigation_read",
        "fn_budget_ownership_read",
        "fn_budget_deletion_read",
        "fn_notifications_read",
        "fn_budget_mutate",
        "fn_changes_read",
      ].includes(name) ||
      !url.pathname.startsWith("/rest/v1/rpc/")
    ) {
      unexpected.push(url.pathname);
      await route.abort();
      return;
    }
    expect(route.request().headers()["authorization"]).toBe(
      "Bearer " + session.access_token,
    );
    expect(route.request().headers()["apikey"]).toBe(connection.publishableKey);
    const body: unknown = route.request().postDataJSON();
    if (typeof body !== "object" || body === null || Array.isArray(body))
      throw new Error("Invalid RPC request body");
    const request = "request" in body ? body.request : {};
    if (name === "fn_budget_mutate")
      mutations.push(budgetCommandSchema.parse(request));
    const result = await rpc(
      name as
        | "fn_session_bootstrap"
        | "fn_budgets_read"
        | "fn_home_dashboard_read"
        | "fn_budget_navigation_read"
        | "fn_budget_ownership_read"
        | "fn_budget_deletion_read"
        | "fn_notifications_read"
        | "fn_budget_mutate"
        | "fn_changes_read",
      request,
      actor,
    );
    if (name === "fn_changes_read" && result.ok)
      cursors.push(changeReadResultSchema.parse(result.result));
    if (name === "fn_budget_mutate" && result.ok && drop) {
      drop = false;
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: result.ok ? 200 : 400,
      contentType: "application/json",
      body: JSON.stringify(result.ok ? result.result : result.error),
    });
    if (name === "fn_budgets_read") reads += 1;
    if (name === "fn_session_bootstrap") bootstraps += 1;
  });
  await page.goto("/budgets");
  await expect(page.getByRole("grid", { name: "Budgets" })).toBeVisible();
  expect(unexpected).toEqual([]);
  return {
    realtime,
    reads: () => reads,
    bootstraps: () => bootstraps,
    cursors,
    mutations,
    unexpected,
    dropNext: () => {
      drop = true;
    },
  };
}
function row(page: Page, name: string) {
  return page
    .getByRole("grid", { name: /^(Budgets|Presupuestos)$/ })
    .getByRole("row")
    .filter({ hasText: name });
}
async function create(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Create Budget", exact: true })
    .click();
  const modal = page.locator("ion-modal.show-modal");
  await modal
    .getByRole("textbox", { name: "Budget name", exact: true })
    .fill(name);
  await expect(modal.locator("ion-select")).toHaveJSProperty("value", "USD");
  await modal.getByRole("button", { name: "Save", exact: true }).click();
  return modal;
}
test("@mutation-smoke create, rename and delete round trip through the browser and committed PostgreSQL", async ({
  page,
}) => {
  const service = await connect(page);
  const modal = await create(page, "Browser journey");
  await expect(modal).not.toBeVisible();
  // The grid fades the temporary "Saving" row out while the saved row is already in place.
  await expect(row(page, "Browser journey")).toHaveCount(1);
  await expect(row(page, "Browser journey")).toBeVisible();
  const created = await database.sql(
    "SELECT name || ':' || version::text FROM public.budgets WHERE name='Browser journey';",
  );
  expect(created).toBe("Browser journey:1");
  const selectBrowserjourney = row(page, "Browser journey").getByRole(
    "button",
    {
      name: "Browser journey",
      exact: true,
    },
  );
  if ((await selectBrowserjourney.getAttribute("aria-pressed")) !== "true")
    await selectBrowserjourney.click();
  await expect(selectBrowserjourney).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Edit Budget", exact: true }).click();
  const edit = page.locator("ion-modal.show-modal");
  await edit
    .getByRole("textbox", { name: "Budget name", exact: true })
    .fill("Browser renamed");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).not.toBeVisible();
  await expect(row(page, "Browser renamed")).toBeVisible();
  expect(
    await database.sql(
      "SELECT name || ':' || version::text FROM public.budgets WHERE name='Browser renamed';",
    ),
  ).toBe("Browser renamed:2");
  await page.reload();
  const selectBrowserrenamed = row(page, "Browser renamed").getByRole(
    "button",
    {
      name: "Browser renamed",
      exact: true,
    },
  );
  if ((await selectBrowserrenamed.getAttribute("aria-pressed")) !== "true")
    await selectBrowserrenamed.click();
  await expect(selectBrowserrenamed).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Delete Budget", exact: true })
    .click();
  const deletion = page.locator("ion-modal.show-modal");
  await expect(deletion).toContainText("This cannot be undone");
  await deletion
    .getByRole("button", { name: "Delete Budget", exact: true })
    .click();
  await expect(deletion).not.toBeVisible();
  await expect(row(page, "Browser renamed")).toHaveCount(0);
  expect(
    await database.sql(
      "SELECT count(*) FROM public.budgets WHERE name IN ('Browser journey','Browser renamed');",
    ),
  ).toBe("0");
  await page.screenshot({ path: ".local/budgets-desktop.png", fullPage: true });
  expect(service.mutations).toHaveLength(3);
  expect(service.mutations[2]).toMatchObject({
    command: "budget.delete",
    expectedVersion: 2,
    review: {
      scopeRevision: 2,
      resourceToken: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  });
  expect(service.unexpected).toEqual([]);
});
test("@mutation-smoke a committed response lost before reload retries the original request without a duplicate create", async ({
  page,
}) => {
  const service = await connect(page);
  service.dropNext();
  const modal = await create(page, "Recovered journey");
  await expect(modal.getByRole("status")).toContainText("not confirmed");
  expect(
    await database.sql(
      "SELECT count(*) FROM public.budgets WHERE name='Recovered journey';",
    ),
  ).toBe("1");
  await page.reload();
  const pending = page
    .getByRole("main")
    .getByRole("status")
    .filter({ hasText: "not confirmed" });
  await expect(pending).toHaveCount(1);
  await expect(row(page, "Recovered journey")).toHaveCount(1);
  await pending.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(pending).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("essential-budget:budget-mutation:"),
          ).length,
      ),
    )
    .toBe(0);
  expect(
    await database.sql(
      "SELECT count(*) FROM public.budgets WHERE name='Recovered journey';",
    ),
  ).toBe("1");
  expect(service.mutations).toHaveLength(2);
  expect(service.mutations[0]).toEqual(service.mutations[1]);
  expect(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((key) =>
          key.startsWith("essential-budget:budget-mutation:"),
        ).length,
    ),
  ).toBe(0);
  expect(service.unexpected).toEqual([]);
});
test("@mutation-smoke two writers preserve the winning edit and leave the stale modal open for review", async ({
  page,
}) => {
  await connect(page);
  await row(page, "Synthetic original")
    .getByRole("button", { name: "Synthetic original", exact: true })
    .click();
  await page.getByRole("button", { name: "Edit Budget", exact: true }).click();
  const modal = page.locator("ion-modal.budget-form-dialog.show-modal");
  await modal
    .getByRole("textbox", { name: "Budget name", exact: true })
    .fill("Stale edit");
  const outcome = await rpc(
    "fn_budget_mutate",
    {
      command: "budget.update",
      requestId: id(901),
      budgetId: budget,
      expectedVersion: 1,
      patch: { name: "Other writer" },
    },
    4,
  );
  expect(outcome.ok).toBe(true);
  if (outcome.ok) budgetMutationResultSchema.parse(outcome.result);
  await modal.getByRole("button", { name: "Save", exact: true }).click();
  const conflict = page.locator("ion-modal.version-conflict-dialog.show-modal");
  await expect(
    conflict.getByRole("heading", { name: "Update Conflict", exact: true }),
  ).toBeVisible();
  await expect(
    conflict.locator(".version-conflict-modal__preview-content"),
  ).toHaveText("Other writer");
  await expect(
    modal.getByRole("textbox", { name: "Budget name", exact: true }),
  ).toHaveValue("Stale edit");
  await expect(
    page
      .getByTestId("budgets-data-grid")
      .getByRole("row", { includeHidden: true })
      .filter({ hasText: "Other writer" }),
  ).toBeVisible();
  expect(
    await database.sql(`SELECT name FROM public.budgets WHERE id='${budget}';`),
  ).toBe("Other writer");
});
test("@mutation-smoke viewer rights disable budget mutations on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await connect(page, 6);
  const result = await rpc("fn_session_bootstrap", {}, 6);
  expect(result.ok).toBe(true);
  if (result.ok) bootstrapSchema.parse(result.result);
  const firstBudget = page
    .getByRole("grid", { name: "Budgets" })
    .locator(".budget-name-cell")
    .first();
  await expect(firstBudget).toBeVisible();
  await firstBudget.click();
  await expect(firstBudget).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "More Options", exact: true }).click();
  const overflow = page.locator(
    "ion-modal.eb-toolbar-overflow-modal.show-modal",
  );
  await expect(overflow).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit Budget", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Delete Budget", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(overflow).toBeHidden();
  await expect(page.getByRole("grid")).toContainText("Private");
  expect(
    await database.sql(
      `SELECT role FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(6)}';`,
    ),
  ).toBe("view");
  await page.screenshot({ path: ".local/budgets-phone.png", fullPage: true });
});

async function publishLatest(
  service: Awaited<ReturnType<typeof connect>>,
  actor = 1,
) {
  const raw = await database.sql(
    `SELECT jsonb_build_object('topic',topic,'event',event,'payload',payload) FROM realtime.messages WHERE topic='eb:v1:personal:${id(actor)}' ORDER BY id DESC LIMIT 1;`,
  );
  const value: unknown = JSON.parse(raw);
  if (
    typeof value !== "object" ||
    value === null ||
    !("topic" in value) ||
    typeof value.topic !== "string" ||
    !("event" in value) ||
    (value.event !== "change" && value.event !== "reconcile") ||
    !("payload" in value)
  )
    throw new Error("Missing committed notification");
  service.realtime.broadcast(value.topic, value.event, value.payload);
}
test("@mutation-smoke committed identifiers reconcile another writer's new budget within three seconds", async ({
  page,
}) => {
  const service = await connect(page);
  await expect.poll(service.realtime.count).toBe(1);
  await expect.poll(service.reads).toBeGreaterThan(0);
  const outcome = await rpc("fn_budget_mutate", {
    command: "budget.create",
    requestId: id(950),
    input: { name: "Live convergence", currency: "USD" },
  });
  expect(outcome.ok).toBe(true);
  const started = Date.now();
  await publishLatest(service);
  await expect(row(page, "Live convergence")).toBeVisible({ timeout: 3000 });
  measurements.identifierDeliveryMs = Date.now() - started;
  expect(measurements.identifierDeliveryMs).toBeLessThan(3000);
  expect(service.mutations).toEqual([]);
  expect(service.unexpected).toEqual([]);
});
test("@mutation-smoke a silent event loss recovers with the socket still connected", async ({
  page,
}) => {
  const service = await connect(page);
  await expect.poll(service.realtime.count).toBe(1);
  await expect.poll(service.reads).toBeGreaterThan(0);
  const outcome = await rpc("fn_budget_mutate", {
    command: "budget.create",
    requestId: id(951),
    input: { name: "Recovered silent event", currency: "USD" },
  });
  expect(outcome.ok).toBe(true);
  const started = Date.now();
  await expect(row(page, "Recovered silent event")).toBeVisible({
    timeout: 41000,
  });
  measurements.silentRecoveryMs = Date.now() - started;
  expect(measurements.silentRecoveryMs).toBeLessThan(41000);
  expect(service.realtime.count()).toBe(1);
  expect(
    service.realtime.frames.filter((frame) => frame.event === "phx_join"),
  ).toHaveLength(1);
  expect(service.unexpected).toEqual([]);
});
test("@mutation-smoke an authorized refresh removes revoked budget access and closes its edit dialog", async ({
  page,
}) => {
  const service = await connect(page);
  await expect.poll(service.realtime.count).toBe(1);
  await expect.poll(service.reads).toBeGreaterThan(0);
  const selectOtherwriter = row(page, "Other writer").getByRole("button", {
    name: "Other writer",
    exact: true,
  });
  if ((await selectOtherwriter.getAttribute("aria-pressed")) !== "true")
    await selectOtherwriter.click();
  await expect(selectOtherwriter).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Edit Budget", exact: true }).click();
  const modal = page.locator("ion-modal.show-modal");
  await expect(modal).toBeVisible();
  // A privileged fixture transition models access removal; the application still reads as actor 1.
  await database.sql(
    `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
  );
  service.realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(row(page, "Other writer")).toHaveCount(0);
  await expect(modal).not.toBeVisible();
  expect(service.mutations).toEqual([]);
});
test("@mutation-smoke revoked instance membership clears financial state and disposes the private channel", async ({
  page,
}) => {
  const service = await connect(page, 6);
  await expect.poll(service.realtime.count).toBe(1);
  await expect.poll(service.reads).toBeGreaterThan(0);
  await database.sql(
    `DELETE FROM public.instance_members WHERE user_id='${id(6)}';`,
  );
  service.realtime.broadcast(`eb:v1:personal:${id(6)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(6) },
    reason: "queue-overflow",
  });
  await expect(page.getByRole("grid", { name: "Budgets" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect.poll(service.realtime.count).toBe(0);
  expect(service.mutations).toEqual([]);
});

test("@mutation-smoke a pruned cursor requests and applies a complete authorized snapshot", async ({
  page,
}) => {
  const service = await connect(page);
  await expect.poll(service.realtime.count).toBe(1);
  await expect.poll(service.reads).toBeGreaterThan(0);
  const outcome = await rpc("fn_budget_mutate", {
    command: "budget.create",
    requestId: id(952),
    input: { name: "Recovered after retention", currency: "USD" },
  });
  expect(outcome.ok).toBe(true);
  // Synthetic acknowledged history, exclusively inside this owned disposable DB.
  // The browser remains an ordinary authenticated caller throughout recovery.
  await database.sql(`UPDATE public.change_delivery SET delivered_at=clock_timestamp()-interval '8 days'
    WHERE scope_kind='personal' AND scope_id='${id(1)}'; SELECT public.fn_changes_prune('{}');`);
  service.realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(row(page, "Recovered after retention")).toBeVisible({
    timeout: 3000,
  });
  expect(
    service.cursors.some(
      (cursor) =>
        cursor.state === "resync" && cursor.reason === "history-pruned",
    ),
  ).toBe(true);
  expect(service.mutations).toEqual([]);
  expect(service.unexpected).toEqual([]);
});

for (const pruned of [false, true]) {
  test(`@mutation-smoke committed restore refreshes session settings and owned budgets${pruned ? " after cursor history pruning" : ""}`, async ({
    page,
  }) => {
    await database.sql(
      `UPDATE public.user_settings SET interface_language='en',format_locale='en-US',appearance='device' WHERE user_id='${id(1)}';`,
    );
    const service = await connect(page);
    await expect.poll(service.reads).toBeGreaterThan(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    const baseline = service.bootstraps();
    await database.sql(
      `BEGIN;${restoreAuth()}${restorePublicationSetup({ requestOffset: pruned ? 20000 : 10000 })}SELECT ${publishRestore};COMMIT;`,
    );
    if (pruned)
      await database.sql(
        `UPDATE public.change_delivery SET delivered_at=clock_timestamp()-interval '8 days' WHERE scope_kind='personal' AND scope_id='${id(1)}';SELECT public.fn_changes_prune('{}');`,
      );
    service.realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
      protocolVersion: 1,
      scope: { kind: "personal", id: id(1) },
      reason: "queue-overflow",
    });
    await expect(page.locator("html")).toHaveAttribute("lang", "es", {
      timeout: 5000,
    });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(service.bootstraps).toBe(baseline + 1);
    await expect.poll(service.realtime.count).toBe(1);
    await expect(
      page.getByRole("grid", { name: "Presupuestos", exact: true }),
    ).toBeVisible();
    await expect(row(page, "Synthetic source").first()).toBeVisible();
    expect(
      service.cursors.some((cursor) =>
        pruned
          ? cursor.state === "resync" && cursor.reason === "history-pruned"
          : cursor.state === "changes" &&
            cursor.changes.some((change) => change.entityKind === "restore"),
      ),
    ).toBe(true);
    expect(service.mutations).toEqual([]);
    expect(service.unexpected).toEqual([]);
    await database.sql(
      `UPDATE public.user_settings SET interface_language='en',format_locale='en-US',appearance='device' WHERE user_id='${id(1)}';`,
    );
  });
}
