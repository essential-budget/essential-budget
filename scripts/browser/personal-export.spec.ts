import { chartPreferencesFixture } from "../../packages/core/tests/chart-preferences-fixture.js";
import { defaultBudgetGridLayout } from "../../packages/core/src/grid-preferences.js";
import { preferencesSchema } from "../../packages/core/src/localization.js";
import { account as companionAccount } from "../tests/portable-restore-fixture.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type BrowserContext,
  type TestInfo,
  expect,
  type Page,
} from "@playwright/test";
import { z } from "zod";
import {
  test,
  origins,
  gateways,
  replacePwaBrowser,
} from "./pwa-app-fixture.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json } from "../tests/mutation-fixture.js";
import { personalExportSeedWithImage } from "../tests/personal-export-fixture.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";
import { createImageUserHandler } from "../../packages/platform/src/server/image-service-handlers.js";
import {
  personalExportContextSchema,
  personalExportRequestSchema,
  type PersonalExportContext,
} from "../../packages/core/src/personal-export.js";
import { personalPortableKinds } from "../../packages/core/src/portable-manifest.js";
import { scanPortableZip } from "../../packages/platform/src/portable-zip-read.js";
import { recoverPersonalExportFixture } from "../../packages/platform/probes/personal-export-fixture.js";
import { exportFixturePassphrase } from "../../packages/platform/probes/portable-export-fixture.js";
import { initializeImageTestValidator } from "../../packages/platform/tests/image-validator-fixture.js";
import { createRestoreUiFixture } from "./restore-ui-fixture.js";
import { createRestoreBudgetFixture } from "./restore-budget-fixture.js";

declare const navigator: {
  serviceWorker: { controller: object | null };
  storage: {
    getDirectory(): Promise<{
      getDirectoryHandle(
        name: string,
      ): Promise<{ keys(): AsyncIterableIterator<string> }>;
    }>;
  };
};
declare const window: Pick<EventTarget, "addEventListener">;
const image = new Uint8Array(
  readFileSync("packages/platform/tests/fixtures/images/rgb.png"),
);
const connection = {
  id: id(900),
  name: "Synthetic export group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const origin = `https://${connection.projectReference}.supabase.co`;
const rpcNames = z.enum([
  "fn_session_bootstrap",
  "fn_budgets_read",
  "fn_home_dashboard_read",
  "fn_notifications_read",
  "fn_invitation_blocks_read",
  "fn_timezone_mutate",
  "fn_budget_navigation_read",
  "fn_changes_read",
  "fn_personal_export",
  "fn_image_pin",
  "fn_image_read",
]);
test.use({
  syntheticGateway: true,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let database: DisposableDatabase;
let companion: Buffer;
test.beforeAll(async () => {
  await initializeImageTestValidator();
  companion = await createRestoreBudgetFixture();
});
async function prepareDatabase(personal = true) {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(
    readFileSync("scripts/tests/hosted-dispatch-fixture.sql", "utf8") +
      readFileSync("supabase/hosted-dispatch-setup.sql", "utf8"),
  );
  await database.sql(`SET log_statement='none';SET log_min_duration_statement=-1;
    SET log_min_duration_sample=-1;SET log_transaction_sample_rate=0;
    SET log_parameter_max_length_on_error=0;SET pgaudit.log='none';
    SET pgaudit.log_parameter='off';SET auto_explain.log_min_duration=-1;
    SELECT eb_private.fn_hosted_dispatch_configure('${connection.projectReference}','${connection.publishableKey}','sb_secret_${"s".repeat(32)}');
    SELECT eb_private.fn_hosted_dispatch_schedule(true);`);
  await database.sql(
    fixture +
      (personal
        ? personalExportSeedWithImage({
            sha256: createHash("sha256").update(image).digest("hex"),
            byteSize: image.length,
            width: 3,
            height: 2,
          })
        : "INSERT INTO public.user_settings(user_id) VALUES('" +
          id(1) +
          "') ON CONFLICT DO NOTHING;"),
  );
}
test.beforeEach(async () => {
  await prepareDatabase();
});
test.afterEach(async () => {
  await database?.dispose();
});
async function query(sql: string): Promise<unknown> {
  const output = await database.sql(`\\set QUIET on\n${sql}`);
  return JSON.parse(output.split("\n").at(-1) ?? "null");
}
async function rpc(name: z.infer<typeof rpcNames>, value?: unknown) {
  return query(
    `BEGIN;${claims()}SELECT public.${name}(${name === "fn_session_bootstrap" ? "" : json(value)});COMMIT;`,
  );
}
async function connect(page: Page, appOrigin: string, language: "en" | "es") {
  await database.sql(
    `UPDATE public.user_settings SET interface_language='${language}' WHERE user_id='${id(1)}';`,
  );
  await routeSyntheticRealtime(page);
  const token =
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: id(1),
        session_id: id(101),
        role: "authenticated",
        aud: "authenticated",
        iss: origin + "/auth/v1",
        exp: 4102444800,
      }),
    ).toString("base64url") +
    ".synthetic";
  await page.addInitScript(
    ({ connection, token }) => {
      localStorage.setItem(
        "essential-budget:connections:v1",
        JSON.stringify({
          selectedId: connection.id,
          connections: [connection],
        }),
      );
      localStorage.setItem(
        `essential-budget:auth:${connection.projectReference}`,
        JSON.stringify({
          access_token: token,
          refresh_token: "synthetic-refresh",
          token_type: "bearer",
          expires_in: 3600,
          expires_at: 4102444800,
          user: {
            id: "00000000-0000-4000-8000-000000000001",
            email: "member@example.invalid",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: {},
            user_metadata: {},
            created_at: "2026-01-01T00:00:00.000Z",
          },
        }),
      );
    },
    { connection, token },
  );
  let capture: PersonalExportContext | undefined;
  const plain = new Map<
    (typeof personalPortableKinds)[number],
    Uint8Array<ArrayBuffer>
  >();
  const unexpected: string[] = [],
    requests: string[] = [];
  let downloads = 0,
    refuseCapture = false;
  const secretKey = "sb_secret_" + "s".repeat(32);
  const restore = createRestoreUiFixture({
    database,
    configuration: {
      projectReference: connection.projectReference,
      publishableKey: connection.publishableKey,
      secretKey,
    },
    token,
    loseCommit: language === "en",
  });
  const handler = createImageUserHandler(
    {
      projectReference: connection.projectReference,
      publishableKey: connection.publishableKey,
      secretKey,
    },
    {
      now: Date.now,
      async fetch(url, init) {
        let value: unknown;
        if (url === origin + "/auth/v1/user")
          value = { id: id(1), role: "authenticated" };
        else if (url.startsWith(origin + "/rest/v1/rpc/")) {
          expect(new Headers(init.headers).get("authorization")).toBe(
            "Bearer " + token,
          );
          const name = rpcNames.parse(url.split("/").at(-1));
          const body = z
            .object({ request: z.unknown() })
            .parse(JSON.parse(String(init.body)));
          value = await rpc(name, body.request);
        } else {
          expect(url).toBe(
            origin + "/storage/v1/object/sign/eb-images/" + id(50001),
          );
          expect(new Headers(init.headers).get("apikey")).toBe(secretKey);
          value = {
            signedURL: `/object/sign/eb-images/${id(50001)}?token=a.${Buffer.from(JSON.stringify({ url: "eb-images/" + id(50001), exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url")}.c`,
          };
        }
        const response = Response.json(value);
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    },
  );
  const gateway = gateways.get(page.context());
  if (!gateway) throw new Error("Missing native synthetic gateway");
  gateway.handle(async (request) => {
    const url = new URL(request.url);
    const restored = await restore.handle(request);
    if (restored) return restored;
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      expect(request.headers.get("authorization")).toBe("Bearer " + token);
      const name = rpcNames.parse(url.pathname.split("/").at(-1));
      const text = await request.text();
      const body = z
        .object({ request: z.unknown().optional() })
        .parse(JSON.parse(text));
      requests.push(text);
      if (
        name === "fn_personal_export" &&
        personalExportRequestSchema.parse(body.request).operation === "begin" &&
        refuseCapture
      ) {
        refuseCapture = false;
        return Response.json(
          { code: "503", message: "Synthetic transient refusal" },
          { status: 503 },
        );
      }
      const result = await rpc(name, body.request);
      if (
        name === "fn_personal_export" &&
        personalExportRequestSchema.parse(body.request).operation === "renew" &&
        !capture
      ) {
        capture = personalExportContextSchema.strip().parse(result);
        const rows = z
          .array(
            z.object({
              entity: z.enum(personalPortableKinds),
              payload: z.string(),
            }),
          )
          .parse(
            await query(
              `SELECT jsonb_agg(jsonb_build_object('entity',entity,'payload',payload) ORDER BY ordinal) FROM eb_private.personal_export_rows WHERE export_id='${capture.exportId}';`,
            ),
          );
        for (const row of rows) {
          expect(plain.has(row.entity)).toBe(false);
          plain.set(row.entity, new TextEncoder().encode(row.payload));
        }
      }
      return Response.json(result);
    }
    if (url.pathname === "/functions/v1/eb-images") return handler(request);
    if (url.pathname === "/storage/v1/object/sign/eb-images/" + id(50001)) {
      expect(request.headers.get("authorization")).toBeNull();
      expect(request.headers.get("apikey")).toBeNull();
      downloads++;
      return new Response(image.slice().buffer, {
        headers: { "Content-Type": "image/png" },
      });
    }
    unexpected.push(url.pathname);
    return new Response(null, { status: 404 });
  });
  await page.goto(appOrigin + "/budgets");
  await page.waitForFunction(
    () =>
      "serviceWorker" in navigator &&
      navigator.serviceWorker.controller !== null,
  );
  await expect(
    page.getByRole("button", {
      name: "Synthetic original",
      exact: true,
    }),
  ).toBeVisible();
  return {
    restore,
    plain,
    requests,
    unexpected,
    capture: () => capture,
    downloads: () => downloads,
    refuseNextCapture: () => {
      refuseCapture = true;
    },
  };
}
type ConnectedState = Awaited<ReturnType<typeof connect>>;
const archivedGridLayout = defaultBudgetGridLayout(false);
archivedGridLayout.columns[1]!.hide = true;
const archivedPlanner = {
  version: 1,
  viewMode: "calendar",
  forecastYears: 4,
  grid: {
    sizingMode: "autoSize",
    autoSizedOnce: true,
    columns: [
      {
        kind: "field",
        field: "name",
        hidden: null,
        width: 171.25,
        flex: null,
        pinned: "left",
        sort: null,
        sortIndex: null,
      },
      {
        kind: "account",
        budgetId: companionAccount.budget_id,
        accountId: companionAccount.id,
        hidden: false,
        width: 189.75,
      },
      {
        kind: "historical-account",
        budgetId: companionAccount.budget_id,
        accountId: id(89001),
        hidden: true,
        flex: 2.5,
      },
    ],
  },
};

const archivedChartLive = {
  kind: "account" as const,
  budgetId: companionAccount.budget_id,
  accountId: companionAccount.id,
};
const archivedChartHistory = {
  ...archivedChartLive,
  kind: "historical-account" as const,
  accountId: id(89001),
};
const archivedCharts = {
  ...chartPreferencesFixture(),
  accountBalance: { hiddenAccounts: [archivedChartLive, archivedChartHistory] },
  cashFlowBars: {
    ...chartPreferencesFixture().cashFlowBars,
    hiddenAccounts: [archivedChartLive],
  },
  category: {
    ...chartPreferencesFixture().category,
    hiddenAccounts: [archivedChartLive],
  },
  sankey: {
    ...chartPreferencesFixture().sankey,
    hiddenAccounts: [archivedChartLive, archivedChartHistory],
  },
};

const resetDevicePreferences = {
  language: "es",
  formatLocale: "en-US",
  theme: "system",
  dateFormat: "short",
  budgetDestination: { kind: "planner" },
  plannerPreferences: {},
  chartPreferences: {},
  plannerHeaderType: 1,
  maxEventsPerDay: 5,
} as const;
for (const language of ["en", "es"] as const) {
  const variants =
    language === "es"
      ? (["recovery", "refusals", "unsubmitted", "reset-defaults"] as const)
      : (["recovery", "refusals", "unsubmitted"] as const);
  for (const variant of variants) {
    const scenario = variant === "reset-defaults" ? "recovery" : variant;
    const labels =
      language === "en"
        ? {
            menu: "Menu",
            title: "Export Settings and Personal Assets",
            pass: "Backup passphrase",
            confirm: "Confirm backup passphrase",
            independent: /I can retrieve this passphrase/,
            device: /Include this device’s language/,
            create: "Create encrypted export",
            save: "Save encrypted export",
            complete: /The download was sent to your browser/,
          }
        : {
            menu: "Menú",
            title: "Exportar ajustes y recursos personales",
            pass: "Frase de acceso al respaldo",
            confirm: "Confirma la frase de respaldo",
            independent: /Puedo recuperar esta frase/,
            device: /Incluir el idioma/,
            create: "Crear exportación cifrada",
            save: "Guardar exportación cifrada",
            complete: /La descarga se envió a tu navegador/,
          };
    let archive: Uint8Array | undefined;
    const exportArchive = async (
      page: Page,
      context: BrowserContext,
      testInfo: TestInfo,
    ) => {
      await page.setViewportSize({
        width: language === "en" ? 360 : 1280,
        height: 900,
      });
      const state = await connect(page, origins.get(context)!, language);
      await page.goto(origins.get(context)! + "/user/settings");
      await page
        .locator("#timezone")
        .getByRole("button", {
          name: language === "en" ? "Timezone" : "Zona horaria",
          exact: true,
        })
        .click();
      const timezone = page.locator("ion-modal.timezone-modal.show-modal");
      await timezone
        .getByRole("button", {
          name: language === "en" ? "Tokyo (JST)" : "Tokio (JST)",
          exact: true,
        })
        .click();
      await timezone
        .getByRole("button", {
          name: language === "en" ? "Save" : "Guardar",
          exact: true,
        })
        .click();
      await expect(timezone).toHaveCount(0);
      expect(
        await query(
          `SELECT to_jsonb(timezone) FROM public.user_settings WHERE user_id='${id(1)}';`,
        ),
      ).toBe("Asia/Tokyo");
      await page.goto(origins.get(context)! + "/budgets");
      await expect(
        page.getByRole("button", { name: "Synthetic original", exact: true }),
      ).toBeVisible();
      if (language === "es") {
        await page
          .getByRole("button", { name: "Ajustes de la tabla", exact: true })
          .click();
        const settings = page.locator(
          "ion-modal.grid-settings-dialog.show-modal",
        );
        await settings
          .getByRole("checkbox", { name: "Tema", exact: true })
          .click();
        await settings
          .getByRole("button", { name: "Cerrar", exact: true })
          .click();
        await page.evaluate(
          ({ plannerPreferences, chartPreferences }) => {
            const entry = Object.entries(localStorage).find(([key]) =>
              key.startsWith("preferences:v1:"),
            );
            if (!entry)
              throw new Error("Expected scoped synthetic preferences");
            localStorage.setItem(
              entry[0],
              JSON.stringify({
                ...JSON.parse(entry[1]),
                plannerPreferences,
                chartPreferences,
                dateFormat: "long",
                budgetDestination: { kind: "calendar" },
                plannerHeaderType: 3,
                maxEventsPerDay: null,
              }),
            );
          },
          {
            plannerPreferences: archivedPlanner,
            chartPreferences: archivedCharts,
          },
        );
        await page.reload();
        await expect(
          page.getByRole("button", { name: "Synthetic original", exact: true }),
        ).toBeVisible();
      }
      if (variant === "reset-defaults") {
        await page.goto(origins.get(context)! + "/user/settings");
        await page
          .locator("#clear-data")
          .getByRole("button", {
            name: "Restablecer preferencias del dispositivo",
            exact: true,
          })
          .click();
        const reset = page.locator("ion-modal.device-reset-modal.show-modal");
        await reset
          .getByRole("button", {
            name: "Restablecer preferencias",
            exact: true,
          })
          .click();
        await expect(reset).toHaveCount(0);
        await expect(
          page.locator("#clear-data").getByRole("status"),
        ).toHaveText("Preferencias del dispositivo restablecidas.");
        await page.goto(origins.get(context)! + "/budgets");
        await expect(
          page.getByRole("button", { name: "Synthetic original", exact: true }),
        ).toBeVisible();
      }
      await page
        .getByRole("button", { name: labels.menu, exact: true })
        .click();
      await page
        .getByRole("button", { name: labels.title, exact: true })
        .click();
      const modal = page.locator("ion-modal.show-modal").last();
      await modal
        .getByLabel(labels.pass, { exact: true })
        .fill(exportFixturePassphrase);
      await modal
        .getByLabel(labels.confirm, { exact: true })
        .fill(exportFixturePassphrase);
      await expect(
        modal.getByRole("button", { name: labels.create, exact: true }),
      ).toBeDisabled();
      await modal.getByRole("checkbox", { name: labels.independent }).click();
      if (language === "es")
        await modal.getByRole("checkbox", { name: labels.device }).click();
      await modal
        .getByRole("button", { name: labels.create, exact: true })
        .click();
      const save = modal.getByRole("link", { name: labels.save, exact: true });
      try {
        await expect(save).toBeVisible({ timeout: 20000 });
      } catch (error) {
        console.info("Synthetic export boundary", {
          requests: state.requests.length,
          captured: Boolean(state.capture()),
          downloads: state.downloads(),
          unexpected: state.unexpected,
        });
        await testInfo.attach("synthetic-export-boundary", {
          contentType: "application/json",
          body: JSON.stringify({
            operations: state.requests
              .map(
                (body) =>
                  z
                    .object({ request: z.unknown().optional() })
                    .parse(JSON.parse(body)).request,
              )
              .map((value) => {
                const p = personalExportRequestSchema.safeParse(value);
                return p.success ? p.data.operation : "other";
              }),
            captured: Boolean(state.capture()),
            downloads: state.downloads(),
            unexpected: state.unexpected,
          }),
        });
        throw error;
      }
      if (language === "en" && scenario === "recovery") {
        // Saving an attachment must not start document navigation or retire reads.
        await page.locator("html").evaluate((element) => {
          window.addEventListener(
            "beforeunload",
            () => element.setAttribute("data-export-beforeunload", "true"),
            { once: true },
          );
        });
      }
      expect(await modal.locator("input").count()).toBe(0);
      expect(
        await query(
          "SELECT count(*) FROM eb_private.personal_export_sessions;",
        ),
      ).toBe(0);
      await page.screenshot({
        path: testInfo.outputPath("verified-export.png"),
      });
      const pendingDownload = page.waitForEvent("download");
      await save.click();
      const download = await pendingDownload;
      expect(download.suggestedFilename()).toBe("essential-budget-backup.zip");
      const saved = testInfo.outputPath("synthetic-personal-export.zip");
      await download.saveAs(saved);
      expect(await download.failure()).toBeNull();
      if (language === "en" && scenario === "recovery")
        await expect(page.locator("html")).not.toHaveAttribute(
          "data-export-beforeunload",
          "true",
        );
      await expect(modal.getByText(labels.complete)).toBeVisible();
      const bytes = new Uint8Array(readFileSync(saved));
      expect(bytes.length).toBeLessThan(4 * 1024 * 1024);
      const entries = new Map<string, Uint8Array>();
      for await (const part of scanPortableZip({
        source: {
          byteLength: bytes.length,
          async read(range) {
            return bytes.slice(range.offset, range.offset + range.length);
          },
        },
        signal: new AbortController().signal,
        async reserveName(name) {
          return !entries.has(name);
        },
      }))
        entries.set(part.entry.name, await part.read());
      const capture = state.capture();
      if (!capture) throw new Error("Missing captured source");
      const result = await recoverPersonalExportFixture(entries, {
        held: {
          capture,
          signal: new AbortController().signal,
          assertActive() {},
        },
        plain: state.plain,
        image,
        imageObjectId: id(50001),
      });
      expect(result.images).toBe(1);
      const savedSettings = state.plain.get("user-settings");
      expect(savedSettings).toBeDefined();
      expect(JSON.parse(new TextDecoder().decode(savedSettings))).toMatchObject(
        { timezone: "Asia/Tokyo" },
      );
      expect([...state.plain.keys()].sort()).toEqual(
        [...personalPortableKinds].sort(),
      );
      expect(state.downloads()).toBe(1);
      expect(state.unexpected).toEqual([]);
      expect(gateways.get(context)?.failures).toEqual([]);
      expect(state.requests.join("\n")).not.toContain(exportFixturePassphrase);
      const begin = state.requests
        .map(
          (body) =>
            z
              .object({ request: z.unknown().optional() })
              .parse(JSON.parse(body)).request,
        )
        .map((value) => personalExportRequestSchema.safeParse(value))
        .find((result) => result.success && result.data.operation === "begin");
      expect(
        begin?.success &&
          begin.data.operation === "begin" &&
          begin.data.devicePreferences,
      ).toEqual(
        variant === "reset-defaults"
          ? resetDevicePreferences
          : language === "es"
            ? {
                language: "es",
                formatLocale: "en-US",
                theme: "system",
                gridLayouts: { budgets: archivedGridLayout },
                plannerPreferences: archivedPlanner,
                chartPreferences: archivedCharts,
                dateFormat: "long",
                budgetDestination: { kind: "calendar" },
                plannerHeaderType: 3,
                maxEventsPerDay: null,
              }
            : null,
      );
      expect(
        await page.evaluate(() => JSON.stringify(localStorage)),
      ).not.toContain(exportFixturePassphrase);
      const names = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const names: string[] = [];
        const namespace = await root.getDirectoryHandle(
          "essential-budget-archive-staging-v1",
        );
        for await (const name of namespace.keys()) names.push(name);
        return names;
      });
      expect(names).toEqual([]);
      await modal
        .getByRole("button", {
          name: language === "en" ? "Close" : "Cerrar",
          exact: true,
        })
        .click();
      archive = bytes;
      return { state, saved };
    };
    /** Without `exported`, the file is restored into an empty database. */
    const restoreArchive = async (
      page: Page,
      context: BrowserContext,
      browserName: string,
      testInfo: TestInfo,
      exported?: { state: ConnectedState; saved: string },
    ) => {
      const bytes = archive;
      if (!bytes)
        throw new Error("The export case must save its archive first");
      let state: ConnectedState;
      if (exported) state = exported.state;
      else {
        await database.dispose();
        if (scenario === "recovery") {
          const originalPage = page;
          const target =
            language === "es"
              ? browserName === "webkit"
                ? "chromium"
                : "webkit"
              : browserName === "webkit"
                ? "webkit"
                : "chromium";
          context = await replacePwaBrowser(context, target);
          expect(originalPage.isClosed()).toBe(true);
          const cleanState = await context.storageState();
          expect(cleanState).toEqual({ cookies: [], origins: [] });
          await testInfo.attach("replacement-browser-proof", {
            contentType: "application/json",
            body: JSON.stringify({
              source: browserName,
              destination: target,
              originalPageClosed: originalPage.isClosed(),
              cookies: cleanState.cookies.length,
              origins: cleanState.origins.length,
            }),
          });
          page = await context.newPage();
          await page.setViewportSize({
            width: language === "en" ? 360 : 1280,
            height: 900,
          });
        }
        await prepareDatabase(false);
        state = await connect(page, origins.get(context)!, language);
        if (scenario === "unsubmitted") state.restore.refuseNextAdmission();
        await page
          .getByRole("button", { name: labels.menu, exact: true })
          .click();
      }
      await page
        .getByRole("button", {
          name:
            language === "en"
              ? "Restore Backups"
              : "Restaurar copias de seguridad",
          exact: true,
        })
        .click();
      const restoreModal = page.locator("ion-modal.show-modal").last();
      const confirmRestore = restoreModal.getByRole("button", {
        name:
          language === "en"
            ? "Restore selected backups"
            : "Restaurar copias seleccionadas",
        exact: true,
      });
      const verifySelection = async () => {
        await restoreModal.locator('input[type="file"]').setInputFiles([
          {
            name: "synthetic-personal-export.zip",
            mimeType: "application/zip",
            buffer: Buffer.from(bytes),
          },
          {
            name: "synthetic-budget.zip",
            mimeType: "application/zip",
            buffer: companion,
          },
        ]);
        for (const filename of [
          "synthetic-personal-export.zip",
          "synthetic-budget.zip",
        ])
          await restoreModal
            .getByLabel(
              (language === "en" ? "Passphrase for " : "Frase de ") + filename,
              { exact: true },
            )
            .fill(exportFixturePassphrase);
        await restoreModal
          .getByRole("button", {
            name: language === "en" ? "Verify backups" : "Verificar copias",
            exact: true,
          })
          .click();
      };
      if (exported) {
        await restoreModal
          .locator('input[type="file"]')
          .setInputFiles(exported.saved);
        await restoreModal
          .getByLabel(
            language === "en"
              ? "Passphrase for synthetic-personal-export.zip"
              : "Frase de synthetic-personal-export.zip",
            { exact: true },
          )
          .fill(exportFixturePassphrase);
        await restoreModal
          .getByRole("button", {
            name: language === "en" ? "Verify backups" : "Verificar copias",
            exact: true,
          })
          .click();
        await expect(restoreModal.getByRole("alert")).toHaveText(
          language === "en"
            ? "Other items depend on this item. Review them before trying again."
            : "Otros elementos dependen de este. Revísalos antes de intentarlo de nuevo.",
          { timeout: 30000 },
        );
        expect(state.restore.stored.size).toBe(0);
        expect(state.restore.commits()).toBe(0);
        await verifySelection();
        await expect(restoreModal.getByRole("alert")).toHaveText(
          language === "en"
            ? "This item already exists."
            : "Este elemento ya existe.",
          { timeout: 30000 },
        );
        expect(state.restore.commits()).toBe(0);
        expect(
          await query(
            "SELECT count(*) FROM public.jobs WHERE kind='backup.restore';",
          ),
        ).toBe(0);
        expect(await query("SELECT count(*) FROM public.budgets;")).toBe(1);
        expect(await query("SELECT count(*) FROM public.file_objects;")).toBe(
          2,
        );
        expect(await absentStaging(page)).toEqual([]);
        expect(state.restore.failures).toEqual([]);
        console.info(
          "Synthetic populated restore refusal",
          state.restore.refusals,
        );
        return;
      }
      const devicePreferences = () =>
        page.evaluate(
          (user) =>
            Object.entries(localStorage)
              .filter(
                ([key]) =>
                  key.startsWith("preferences:v1:") && key.endsWith(":" + user),
              )
              .map(([, value]) => JSON.parse(value) as unknown),
          id(1),
        );
      const beforeDevicePreferences = await devicePreferences();
      await verifySelection();
      await expect(confirmRestore).toBeVisible({ timeout: 30000 });
      await expect(
        restoreModal.locator('input[type="password"], input[type="file"]'),
      ).toHaveCount(0);
      await expect(
        restoreModal.getByRole("checkbox").first(),
      ).not.toBeChecked();
      if (language === "es") {
        await restoreModal
          .getByRole("checkbox", {
            name: "Usar los ajustes guardados en la copia personal.",
            exact: true,
          })
          .click();
        await restoreModal
          .getByRole("checkbox", { name: /Usar el idioma/ })
          .click();
      }
      await confirmRestore.click();
      if (language === "en" || scenario === "unsubmitted") {
        const checkName =
          language === "en" ? "Check restore 1" : "Consultar restauración 1";
        await expect(
          restoreModal.getByRole("button", { name: checkName, exact: true }),
        ).toBeVisible();
        await page.reload();
        await expect(
          page.getByRole("button", {
            name: "Synthetic original",
            exact: true,
          }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: labels.menu, exact: true })
          .click();
        await page
          .getByRole("button", {
            name:
              language === "en"
                ? "Restore Backups"
                : "Restaurar copias de seguridad",
            exact: true,
          })
          .click();
        await restoreModal
          .getByRole("button", { name: checkName, exact: true })
          .click();
        if (scenario === "unsubmitted") {
          await expect(
            restoreModal.getByText(
              language === "en"
                ? /This restore was not submitted/
                : /Esta restauración no se envió/,
            ),
          ).toBeVisible();
          expect(
            await query(
              "SELECT count(*) FROM public.jobs WHERE kind='backup.restore';",
            ),
          ).toBe(0);
          expect(await query("SELECT count(*) FROM public.budgets;")).toBe(1);
          expect(
            await page.evaluate(
              () =>
                Object.keys(localStorage).filter((key) =>
                  key.startsWith("essential-budget:restore:v1:"),
                ).length,
            ),
          ).toBe(1);
          await restoreModal
            .getByRole("button", {
              name: language === "en" ? "Continue" : "Continuar",
              exact: true,
            })
            .click();
          await verifySelection();
          await expect(confirmRestore).toBeVisible({ timeout: 30000 });
          if (language === "es") {
            await restoreModal
              .getByRole("checkbox", {
                name: "Usar los ajustes guardados en la copia personal.",
                exact: true,
              })
              .click();
            await restoreModal
              .getByRole("checkbox", { name: /Usar el idioma/ })
              .click();
          }
          await confirmRestore.click();
        }
      }
      const completed = page.locator("ion-modal.show-modal").last();
      await expect(
        completed.getByText(
          language === "en"
            ? /Restore completed and verified/
            : /Restauración completada y verificada/,
        ),
      ).toBeVisible({ timeout: 20000 });
      if (scenario === "recovery") {
        expect(state.downloads()).toBe(0);
        expect(state.capture()).toBeUndefined();
        expect(await devicePreferences()).toEqual(
          variant === "reset-defaults"
            ? [resetDevicePreferences]
            : language === "es"
              ? [
                  {
                    language: "es",
                    formatLocale: "en-US",
                    theme: "system",
                    gridLayouts: { budgets: archivedGridLayout },
                    chartPreferences: expect.anything(),
                    plannerPreferences: {
                      ...archivedPlanner,
                      grid: {
                        ...archivedPlanner.grid,
                        columns: [
                          archivedPlanner.grid.columns[0],
                          {
                            ...archivedPlanner.grid.columns[1],
                            budgetId: expect.any(String),
                            accountId: expect.any(String),
                          },
                          {
                            ...archivedPlanner.grid.columns[2],
                            budgetId: expect.any(String),
                            accountId: expect.any(String),
                          },
                        ],
                      },
                    },
                    dateFormat: "long",
                    budgetDestination: { kind: "calendar" },
                    plannerHeaderType: 3,
                    maxEventsPerDay: null,
                  },
                ]
              : beforeDevicePreferences,
        );
        if (language === "es" && variant !== "reset-defaults") {
          const adopted = preferencesSchema.parse(
            (await devicePreferences())[0],
          );
          const planner = adopted.plannerPreferences;
          if (!planner || !("grid" in planner) || !planner.grid)
            throw new Error("Expected restored Planner layout");
          const live = planner.grid.columns[1]!;
          const historical = planner.grid.columns[2]!;
          if (
            live.kind !== "account" ||
            historical.kind !== "historical-account"
          )
            throw new Error("Expected live and inactive restored references");
          const chartLive = {
            kind: live.kind,
            accountId: live.accountId,
            budgetId: live.budgetId,
          };
          const chartHistory = {
            kind: historical.kind,
            accountId: historical.accountId,
            budgetId: historical.budgetId,
          };
          expect(adopted.chartPreferences).toEqual({
            ...archivedCharts,
            accountBalance: { hiddenAccounts: [chartLive, chartHistory] },
            cashFlowBars: {
              ...archivedCharts.cashFlowBars,
              hiddenAccounts: [chartLive],
            },
            category: {
              ...archivedCharts.category,
              hiddenAccounts: [chartLive],
            },
            sankey: {
              ...archivedCharts.sankey,
              hiddenAccounts: [chartLive, chartHistory],
            },
          });
          expect(live.accountId).not.toBe(companionAccount.id);
          expect(live.budgetId).not.toBe(companionAccount.budget_id);
          expect(historical.budgetId).toBe(live.budgetId);
          expect(historical.accountId).not.toBe(id(89001));
          expect(
            await query(
              `SELECT to_jsonb(count(*)) FROM public.accounts WHERE id='${live.accountId}' AND budget_id='${live.budgetId}';`,
            ),
          ).toBe(1);
          expect(
            await query(
              `SELECT to_jsonb(count(*)) FROM public.accounts WHERE id='${historical.accountId}';`,
            ),
          ).toBe(0);
        }
      }
      expect(state.restore.failures).toEqual([]);
      expect(state.restore.stored.size).toBe(
        scenario === "unsubmitted" ? 2 : 1,
      );
      for (const bytes of state.restore.stored.values())
        expect(bytes).toEqual(image);
      expect(state.restore.commits()).toBe(scenario === "unsubmitted" ? 2 : 1);
      expect(JSON.stringify(state.restore.requests)).not.toContain(
        exportFixturePassphrase,
      );
      const journalKeys = await page.evaluate(() =>
        Object.keys(localStorage).filter((key) =>
          key.startsWith("essential-budget:restore:v1:"),
        ),
      );
      expect(journalKeys).toEqual([]);
      expect(
        await query(
          "SELECT count(*) FROM public.jobs WHERE kind='backup.restore' AND state='succeeded';",
        ),
      ).toBe(1);
      expect(
        await query(
          `SELECT to_jsonb(interface_language) FROM public.user_settings WHERE user_id='${id(1)}';`,
        ),
      ).toBe(language);
      expect(
        await query(
          `SELECT to_jsonb(timezone) FROM public.user_settings WHERE user_id='${id(1)}';`,
        ),
      ).toBe(language === "es" ? "Asia/Tokyo" : "UTC");
      expect(await query("SELECT count(*) FROM public.budgets;")).toBe(2);
      expect(
        await query(
          "SELECT to_jsonb(balance::text) FROM public.accounts WHERE name='Synthetic á🌲';",
        ),
      ).toBe("9007199254740991");
      expect(await absentStaging(page)).toEqual([]);
      expect(gateways.get(context)?.failures).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath("verified-restore.png"),
      });
    };
    const title = `personal export and restore ${language} ${variant}`;
    const proof =
      "actual UI, SQL, encrypted Workers and verified images round trip";
    if (scenario === "refusals") {
      test(`${title}: ${proof}`, async ({
        page,
        context,
        browserName,
      }, testInfo) => {
        const exported = await exportArchive(page, context, testInfo);
        await restoreArchive(page, context, browserName, testInfo, exported);
      });
      continue;
    }
    // Each half derives encryption keys several times. The second half restores the very
    // file the first one saved, after that browser and database are gone.
    test.describe.serial(title, () => {
      test(`export: ${proof}`, async ({ page, context }, testInfo) => {
        await exportArchive(page, context, testInfo);
      });
      test(`restore: ${proof}`, async ({
        page,
        context,
        browserName,
      }, testInfo) => {
        await restoreArchive(page, context, browserName, testInfo);
      });
    });
  }
}

async function fillEnglishExport(page: Page, includeDevice = false) {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Export Settings and Personal Assets",
      exact: true,
    })
    .click();
  const modal = page.locator("ion-modal.show-modal").last();
  await modal
    .getByLabel("Backup passphrase", { exact: true })
    .fill(exportFixturePassphrase);
  await modal
    .getByLabel("Confirm backup passphrase", { exact: true })
    .fill(exportFixturePassphrase);
  await modal
    .getByRole("checkbox", { name: /I can retrieve this passphrase/ })
    .click();
  if (includeDevice)
    await modal.getByRole("checkbox", { name: /Include this device/ }).click();
  await modal
    .getByRole("button", { name: "Create encrypted export", exact: true })
    .click();
  return modal;
}
async function absentStaging(page: Page) {
  const root = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const namespace = await root.getDirectoryHandle(
      "essential-budget-archive-staging-v1",
    );
    const names: string[] = [];
    for await (const name of namespace.keys()) names.push(name);
    return names;
  });
  return root;
}
test("personal export retries a transient capture refusal, then cancels the native download offer", async ({
  page,
  context,
}) => {
  const state = await connect(page, origins.get(context)!, "en");
  state.refuseNextCapture();
  const modal = await fillEnglishExport(page, true);
  await expect(modal.getByText(/The download did not finish/)).toBeVisible();
  await expect(modal.locator("input")).toHaveCount(0);
  await modal.getByRole("button", { name: "Try again", exact: true }).click();
  const save = modal.getByRole("link", {
    name: "Save encrypted export",
    exact: true,
  });
  await expect(save).toBeVisible({ timeout: 20000 });
  const begin = state.requests
    .map((body) =>
      z.object({ request: z.unknown().optional() }).parse(JSON.parse(body)),
    )
    .map((body) => personalExportRequestSchema.safeParse(body.request))
    .find((result) => result.success && result.data.operation === "begin");
  expect(
    begin?.success &&
      begin.data.operation === "begin" &&
      begin.data.devicePreferences,
  ).toMatchObject({
    dateFormat: "short",
    budgetDestination: { kind: "planner" },
    chartPreferences: {},
    plannerPreferences: {},
    plannerHeaderType: 1,
    maxEventsPerDay: 5,
  });
  const url = await save.getAttribute("href");
  if (!url) throw new Error("Missing offered download URL");
  await modal.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(save).toHaveCount(0);
  await expect(
    modal.getByLabel("Backup passphrase", { exact: true }),
  ).toHaveValue("");
  await expect(
    modal.getByLabel("Confirm backup passphrase", { exact: true }),
  ).toHaveValue("");
  await expect.poll(() => absentStaging(page)).toEqual([]);
  await expect
    .poll(() =>
      page.evaluate(async (url) => {
        const options = {
          headers: { Range: "bytes=0-0" },
          cache: "no-store" as const,
        };
        return (await fetch(url, options)).status;
      }, url),
    )
    .toBe(404);
  expect(
    await query("SELECT count(*) FROM eb_private.personal_export_sessions;"),
  ).toBe(0);
  expect(gateways.get(context)?.failures).toEqual([]);
  expect(state.unexpected).toEqual([]);
});
test("personal export modal closure revokes a ready attachment and releases temporary files", async ({
  page,
  context,
}) => {
  const state = await connect(page, origins.get(context)!, "en");
  const modal = await fillEnglishExport(page);
  const save = modal.getByRole("link", {
    name: "Save encrypted export",
    exact: true,
  });
  await expect(save).toBeVisible({ timeout: 20000 });
  const url = await save.getAttribute("href");
  if (!url) throw new Error("Missing offered download URL");
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator('iframe[name^="archive-download-"]')).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "Save encrypted export", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => absentStaging(page)).toEqual([]);
  await expect
    .poll(() =>
      page.evaluate(async (url) => {
        const options = {
          headers: { Range: "bytes=0-0" },
          cache: "no-store" as const,
        };
        return (await fetch(url, options)).status;
      }, url),
    )
    .toBe(404);
  expect(
    await query("SELECT count(*) FROM eb_private.personal_export_sessions;"),
  ).toBe(0);
  expect(gateways.get(context)?.failures).toEqual([]);
  expect(state.unexpected).toEqual([]);
});
