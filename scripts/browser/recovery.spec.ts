import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import {
  recoveryKeyEnrollmentSchema,
  recoveryKeyReadResultSchema,
  type RecoveryKeyEnrollment,
} from "../../packages/core/src/recovery-enrollment.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import {
  id,
  budget,
  json,
  fixture,
  claims,
} from "../tests/mutation-fixture.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";

const connection = {
  id: id(900),
  name: "Synthetic recovery group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = `https://${connection.projectReference}.supabase.co`;
const rpcName = z.enum([
  "fn_session_bootstrap",
  "fn_budgets_read",
  "fn_home_dashboard_read",
  "fn_notifications_read",
  "fn_budget_navigation_read",
  "fn_changes_read",
  "fn_recovery_key_read",
  "fn_recovery_key_enroll",
]);
const sqlResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
let database: DisposableDatabase;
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
test.beforeEach(async () => {
  await database.sql(`DELETE FROM eb_private.budget_recovery_keys; DELETE FROM public.mutation_receipts WHERE command='recovery.enroll';
    DELETE FROM public.change_delivery; DELETE FROM public.scope_changes; UPDATE public.scope_revisions SET revision=0;
    UPDATE public.budget_access SET role='owner' WHERE budget_id='${budget}' AND user_id='${id(1)}';
    UPDATE public.user_settings SET interface_language='en';`);
});
test.afterAll(async () => {
  if (database) await database.dispose();
});
async function rpc(
  name: z.infer<typeof rpcName>,
  request: unknown = {},
  actor = 1,
) {
  const output =
    await database.sql(`BEGIN; CREATE TEMP TABLE rpc_response(value jsonb) ON COMMIT DROP;
    GRANT INSERT,SELECT ON rpc_response TO authenticated; ${claims(actor)}
    DO $boundary$ BEGIN INSERT INTO rpc_response VALUES(jsonb_build_object('ok',true,'result',public.${name}(${name === "fn_session_bootstrap" ? "" : json(request)})));
    EXCEPTION WHEN OTHERS THEN INSERT INTO rpc_response VALUES(jsonb_build_object('ok',false,'error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM))); END $boundary$;
    SELECT value FROM rpc_response; COMMIT;`);
  return sqlResult.parse(JSON.parse(output.split("\n").at(-2) ?? ""));
}
async function connect(page: Page, actor = 1, language: "en" | "es" = "en") {
  await database.sql(
    `UPDATE public.user_settings SET interface_language='${language}' WHERE user_id='${id(actor)}';`,
  );
  const realtime = await routeSyntheticRealtime(page);
  const accessToken =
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
    ".synthetic";
  const session = {
    access_token: accessToken,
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
  const writes: RecoveryKeyEnrollment[] = [];
  const requests: string[] = [];
  const unexpected: string[] = [];
  let drop = false,
    deny = false;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:18476") {
      await route.continue();
      return;
    }
    if (url.origin !== origin || !url.pathname.startsWith("/rest/v1/rpc/")) {
      unexpected.push(url.origin + url.pathname);
      await route.abort();
      return;
    }
    const name = rpcName.parse(url.pathname.slice("/rest/v1/rpc/".length));
    expect(route.request().headers()["authorization"]).toBe(
      "Bearer " + accessToken,
    );
    requests.push(route.request().postData() ?? "");
    const body = z
      .object({ request: z.unknown().optional() })
      .parse(route.request().postDataJSON());
    if (name === "fn_recovery_key_enroll")
      writes.push(recoveryKeyEnrollmentSchema.parse(body.request));
    const result =
      deny && name === "fn_recovery_key_read"
        ? { ok: false as const, error: { code: "42501", message: "EB_DENIED" } }
        : await rpc(name, body.request, actor);
    if (name === "fn_recovery_key_enroll" && result.ok && drop) {
      drop = false;
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: result.ok ? 200 : 400,
      contentType: "application/json",
      body: JSON.stringify(result.ok ? result.result : result.error),
    });
  });
  await page.goto("/budgets");
  await expect(
    page.getByRole("grid", {
      name: language === "en" ? "Budgets" : "Presupuestos",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Synthetic original/ }).click();
  return {
    realtime,
    writes,
    requests,
    unexpected,
    dropNext: () => {
      drop = true;
    },
    denyRead: () => {
      deny = true;
    },
  };
}
async function open(page: Page, language: "en" | "es" = "en") {
  await page
    .getByRole("button", {
      name: language === "en" ? "Backup Passphrase" : "Frase de respaldo",
      exact: true,
    })
    .click();
  const modal = page.locator("ion-modal.show-modal");
  await expect(modal).toBeVisible();
  return modal;
}
for (const language of ["en", "es"] as const)
  test(`@mutation-smoke ${language} owner setup and verification use the production Worker and committed SQL`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: language === "en" ? 360 : 1280,
      height: 900,
    });
    const state = await connect(page, 1, language);
    const modal = await open(page, language);
    const labels =
      language === "en"
        ? {
            pass: "Backup passphrase",
            confirm: "Confirm backup passphrase",
            independent: /I can retrieve this passphrase/,
            enroll: "Set backup passphrase",
            verify: "Verify passphrase",
            verified: /Passphrase verified/,
            sheet: "Show recovery sheet",
            close: "Close",
          }
        : {
            pass: "Frase de acceso al respaldo",
            confirm: "Confirma la frase de respaldo",
            independent: /Puedo recuperar esta frase/,
            enroll: "Establecer frase de respaldo",
            verify: "Verificar frase",
            verified: /Frase verificada/,
            sheet: "Mostrar hoja de recuperación",
            close: "Cerrar",
          };
    const passphrase = "  synthetic <b>maple river</b> silver lantern  ";
    await modal.getByLabel(labels.pass, { exact: true }).fill(passphrase);
    await modal.getByLabel(labels.confirm, { exact: true }).fill(passphrase);
    await expect(
      modal.getByRole("button", { name: labels.enroll, exact: true }),
    ).toBeDisabled();
    const popupPromise = page.waitForEvent("popup");
    await modal
      .getByRole("button", { name: labels.sheet, exact: true })
      .click();
    const popup = await popupPromise;
    await expect(popup.locator("pre")).toBeVisible();
    expect(await popup.locator("pre").textContent()).toBe(passphrase);
    await expect(popup.locator("b")).toHaveCount(0);
    expect(await popup.evaluate("window.opener === null")).toBe(true);
    await popup
      .getByRole("button", { name: labels.close, exact: true })
      .click();
    const acknowledgment = modal.getByRole("checkbox", {
      name: labels.independent,
    });
    await acknowledgment.click();
    await expect(acknowledgment).toBeChecked();
    await modal
      .getByLabel(labels.pass, { exact: true })
      .fill(passphrase + " changed");
    await expect(acknowledgment).not.toBeChecked();
    await expect(
      modal.getByRole("button", { name: labels.enroll, exact: true }),
    ).toBeDisabled();
    await modal.getByLabel(labels.pass, { exact: true }).fill(passphrase);
    await acknowledgment.click();
    await expect(acknowledgment).toBeChecked();
    await page.screenshot({
      path: `.local/recovery-setup-${language}.png`,
      fullPage: true,
    });
    await expect(modal).toBeVisible();
    await modal
      .getByRole("button", { name: labels.enroll, exact: true })
      .click();
    await expect(modal.getByRole("status")).toContainText(labels.verified, {
      timeout: 30000,
    });
    await expect(modal.getByLabel(labels.pass, { exact: true })).toHaveValue(
      "",
    );
    expect(state.writes).toHaveLength(1);
    const stored = await rpc("fn_recovery_key_read", { budgetId: budget });
    expect(stored.ok).toBe(true);
    if (!stored.ok) throw new Error("Expected authorized recovery material");
    const parsed = recoveryKeyReadResultSchema.parse(stored.result);
    expect(parsed.state).toBe("ready");
    await modal
      .getByLabel(labels.pass, { exact: true })
      .fill(passphrase.trim());
    await modal
      .getByRole("button", { name: labels.verify, exact: true })
      .click();
    await expect(modal.getByRole("alert")).toHaveText(
      language === "en"
        ? "This recovery material could not be verified. Check the passphrase and files."
        : "No se pudo verificar este material de recuperación. Comprueba la frase y los archivos.",
      { timeout: 30000 },
    );
    await expect(modal.getByLabel(labels.pass, { exact: true })).toHaveValue(
      "",
    );
    await modal.getByLabel(labels.pass, { exact: true }).fill(passphrase);
    await modal
      .getByRole("button", { name: labels.verify, exact: true })
      .click();
    await expect(modal.getByRole("status")).toContainText(labels.verified, {
      timeout: 30000,
    });
    expect(state.requests.join("\n")).not.toContain(passphrase);
    const storage = await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    );
    expect(storage).not.toContain(passphrase);
    expect(storage).not.toContain(state.writes[0]?.material.encryptedIdentity);
    expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await page.reload();
    await page.getByRole("button", { name: /Synthetic original/ }).click();
    const reopened = await open(page, language);
    await expect(
      reopened.getByRole("button", { name: labels.verify, exact: true }),
    ).toBeVisible();
    await expect(
      reopened.getByRole("button", { name: labels.enroll, exact: true }),
    ).toHaveCount(0);
    expect(state.writes).toHaveLength(1);
    expect(state.unexpected).toEqual([]);
  });
test("@mutation-smoke recovery save reply loss retries the same key and request", async ({
  page,
}) => {
  const state = await connect(page);
  state.dropNext();
  const modal = await open(page);
  const passphrase = "synthetic granite river dawn meadow";
  await modal.getByLabel("Backup passphrase", { exact: true }).fill(passphrase);
  await modal
    .getByLabel("Confirm backup passphrase", { exact: true })
    .fill(passphrase);
  const acknowledgment = modal.getByRole("checkbox", {
    name: /I can retrieve this passphrase/,
  });
  await acknowledgment.click();
  await expect(acknowledgment).toBeChecked();
  await modal
    .getByRole("button", { name: "Set backup passphrase", exact: true })
    .click();
  await expect(modal.getByRole("status")).toContainText(
    "This save is not confirmed",
    { timeout: 30000 },
  );
  await modal.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(modal.getByRole("status")).toContainText("Passphrase verified");
  expect(state.writes).toHaveLength(2);
  expect(state.writes[0]).toEqual(state.writes[1]);
  expect(
    await database.sql("SELECT count(*) FROM eb_private.budget_recovery_keys;"),
  ).toBe("1");
  expect(
    await database.sql(
      "SELECT count(*) FROM public.mutation_receipts WHERE command='recovery.enroll';",
    ),
  ).toBe("1");
});
test("@mutation-smoke recovery read denial stays distinct from missing setup", async ({
  page,
}) => {
  const state = await connect(page);
  state.denyRead();
  const modal = await open(page);
  await expect(modal.getByRole("alert")).toContainText(
    "You do not have permission",
  );
  await expect(
    modal.getByRole("button", { name: "Set backup passphrase", exact: true }),
  ).toHaveCount(0);
  await expect(
    modal.getByRole("button", { name: "Try again", exact: true }),
  ).toBeVisible();
  expect(state.writes).toEqual([]);
});
test("@mutation-smoke viewer rights disable recovery enrollment", async ({
  page,
}) => {
  await connect(page, 6);
  await expect(
    page.getByRole("button", { name: "Backup Passphrase", exact: true }),
  ).toBeDisabled();
});

async function fillEnrollment(page: Page) {
  const modal = await open(page);
  const passphrase = "synthetic meadow river sunrise copper";
  await modal.getByLabel("Backup passphrase", { exact: true }).fill(passphrase);
  await modal
    .getByLabel("Confirm backup passphrase", { exact: true })
    .fill(passphrase);
  const acknowledgment = modal.getByRole("checkbox", {
    name: /I can retrieve this passphrase/,
  });
  await acknowledgment.click();
  await expect(acknowledgment).toBeChecked();
  return modal;
}
test("@mutation-smoke cancel terminates recovery preparation and leaves no key or secret input", async ({
  page,
}) => {
  const state = await connect(page);
  const modal = await fillEnrollment(page);
  const worker = page.waitForEvent("worker");
  await modal
    .getByRole("button", { name: "Set backup passphrase", exact: true })
    .click();
  await worker;
  await modal.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    modal.getByRole("button", { name: "Set backup passphrase", exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByLabel("Backup passphrase", { exact: true }),
  ).toHaveValue("");
  await expect(
    modal.getByLabel("Confirm backup passphrase", { exact: true }),
  ).toHaveValue("");
  await expect(
    modal.getByRole("checkbox", { name: /I can retrieve this passphrase/ }),
  ).not.toBeChecked();
  await expect.poll(() => page.workers().length).toBe(0);
  expect(state.writes).toEqual([]);
  expect(
    await database.sql("SELECT count(*) FROM eb_private.budget_recovery_keys;"),
  ).toBe("0");
});
test("@mutation-smoke another tab signing out closes recovery setup and terminates its Worker", async ({
  page,
}) => {
  const state = await connect(page);
  const modal = await fillEnrollment(page);
  const other = await page.context().newPage();
  try {
    await other.route("**/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>Synthetic storage fixture</title>",
      }),
    );
    await other.goto("http://127.0.0.1:18476/synthetic-storage-fixture");
    const worker = page.waitForEvent("worker");
    await modal
      .getByRole("button", { name: "Set backup passphrase", exact: true })
      .click();
    await worker;
    await other.evaluate(
      (key) => localStorage.removeItem(key),
      `essential-budget:auth:${connection.projectReference}`,
    );
    await expect(page.getByRole("grid", { name: "Budgets" })).toHaveCount(0);
    await expect(modal).not.toBeVisible();
    await expect(page.locator("ion-router-outlet")).not.toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(page.locator("body")).not.toHaveClass(/backdrop-no-scroll/);
    await expect.poll(() => page.workers().length).toBe(0);
    expect(state.writes).toEqual([]);
    expect(state.unexpected).toEqual([]);
  } finally {
    await other.close();
  }
});
test("@mutation-smoke owner revocation closes the recovery form and its transient sheet", async ({
  page,
}) => {
  const state = await connect(page);
  await expect.poll(state.realtime.count).toBe(1);
  const modal = await open(page);
  await modal
    .getByLabel("Backup passphrase", { exact: true })
    .fill("synthetic river copper morning forest");
  const popupPromise = page.waitForEvent("popup");
  await modal
    .getByRole("button", { name: "Show recovery sheet", exact: true })
    .click();
  const popup = await popupPromise;
  await expect(popup.locator("pre")).toBeVisible();
  await database.sql(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
  );
  state.realtime.broadcast(`eb:v1:personal:${id(1)}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "personal", id: id(1) },
    reason: "queue-overflow",
  });
  await expect(modal).not.toBeVisible();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("ion-router-outlet")).not.toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(page.locator("body")).not.toHaveClass(/backdrop-no-scroll/);
  await expect(page.getByRole("grid", { name: "Budgets" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Backup Passphrase", exact: true }),
  ).toBeDisabled();
  expect(state.writes).toEqual([]);
  expect(await rpc("fn_recovery_key_read", { budgetId: budget })).toMatchObject(
    { ok: false, error: { message: "EB_DENIED" } },
  );
});
test("@mutation-smoke blocked recovery previews show a translated error without saving material", async ({
  page,
}) => {
  const state = await connect(page);
  const modal = await open(page);
  await modal
    .getByLabel("Backup passphrase", { exact: true })
    .fill("synthetic river copper morning forest");
  for (const behavior of [
    "window.open = () => null",
    "window.open = () => { throw new Error('synthetic browser refusal'); }",
  ]) {
    await page.evaluate(behavior);
    await modal
      .getByRole("button", { name: "Show recovery sheet", exact: true })
      .click();
    await expect(modal.getByRole("alert")).toHaveText(
      "Allow popups to open your recovery sheet, then try again.",
    );
  }
  expect(state.writes).toEqual([]);
});
