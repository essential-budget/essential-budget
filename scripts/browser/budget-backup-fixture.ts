import { backupCapacityMetrics } from "../tests/backup-capacity-fixture.js";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import {
  budget,
  claims,
  fixture,
  id,
  json,
} from "../tests/mutation-fixture.js";
import {
  accountSeed,
  image as imageObjectId,
} from "../tests/backup-snapshot-fixture.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";
import { createHostedBackupWorker } from "../../packages/platform/src/server/hosted-backup-worker.js";
import { createHostedBackupJob } from "../../packages/platform/src/server/hosted-backup-job.js";
import { runBackupJobStep } from "../../packages/platform/src/server/backup-job-step.js";
import { createBackupDownloadHandler } from "../../packages/platform/src/server/backup-download-handler.js";
import type { HostedServiceHttpEffects } from "../../packages/platform/src/server/hosted-service-exchange.js";
import { jobClaimResultSchema } from "../../packages/core/src/job-execution.js";
import { backupExportContextSchema } from "../../packages/core/src/backup-export-metadata.js";
import { createRestoreUiFixture } from "./restore-ui-fixture.js";
import { gateways } from "./pwa-app-fixture.js";

declare const navigator: {
  serviceWorker: { controller: object | null };
};

export const backupImage = new Uint8Array(
  readFileSync("packages/platform/tests/fixtures/images/rgb.png"),
);
const backupConnection = {
  id: id(900),
  name: "Synthetic backup group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const configuration = {
  projectReference: backupConnection.projectReference,
  publishableKey: backupConnection.publishableKey,
  secretKey: "sb_secret_" + "s".repeat(32),
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const publicNames = z.enum([
  "fn_session_bootstrap",
  "fn_onboarding_complete",
  "fn_budgets_read",
  "fn_home_dashboard_read",
  "fn_notifications_read",
  "fn_budget_deletion_read",
  "fn_budget_mutate",
  "fn_retained_budgets_read",
  "fn_budget_navigation_read",
  "fn_changes_read",
  "fn_recovery_key_read",
  "fn_recovery_key_enroll",
  "fn_recovery_key_rotate",
  "fn_backup_create",
  "fn_backup_list",
  "fn_backup_jobs",
  "fn_job_read",
  "fn_job_cancel",
  "fn_backup_download",
  "fn_backup_download_metadata",
]);
const internalNames = z.enum([
  "fn_backup_worker",
  "fn_backup_job",
  "fn_job_claim",
  "fn_portable_restore_housekeeping",
  "fn_backup_object_read_allowed",
  "fn_backup_image_read_allowed",
]);
const sqlReply = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

/** Actual disposable SQL, production backup steps and authenticated downloads.
 * Auth, scheduler wakeup and immutable Storage are isolated synthetic peers. */
export async function createBudgetBackupFixture(withData = true) {
  const database = await DisposableDatabase.create();
  try {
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
      SELECT eb_private.fn_hosted_dispatch_configure('${configuration.projectReference}', '${configuration.publishableKey}', '${configuration.secretKey}');
      SELECT eb_private.fn_hosted_dispatch_schedule(true);`);
    await database.sql(
      fixture +
        `INSERT INTO public.user_settings(user_id) VALUES('${id(1)}') ON CONFLICT DO NOTHING;` +
        (withData
          ? accountSeed +
            `INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
        VALUES('${imageObjectId}','${budget}','image','confirmed','image/png','${createHash("sha256").update(backupImage).digest("hex")}',${backupImage.length},3,2,clock_timestamp());`
          : ""),
    );
  } catch (error) {
    await database.dispose();
    throw error;
  }
  async function query(sql: string): Promise<unknown> {
    const output = await database.sql(`\\set QUIET on\n${sql}`);
    return JSON.parse(output.split("\n").at(-1) ?? "null");
  }
  const failures: unknown[] = [],
    requests: { name: string; request?: unknown }[] = [],
    refusals: unknown[] = [];
  async function rpc(
    name: z.infer<typeof publicNames> | z.infer<typeof internalNames>,
    value: unknown,
    service = false,
  ) {
    const argument =
      name === "fn_session_bootstrap"
        ? ""
        : name === "fn_backup_object_read_allowed"
          ? `(${json(z.string().parse(value))}#>>'{}')`
          : json(value);
    const result = sqlReply.parse(
      await query(`BEGIN;${service ? "SET LOCAL ROLE service_role;" : claims()}
      DO $capture$ DECLARE value jsonb; state text; message text; BEGIN
        BEGIN value:=to_jsonb(public.${name}(${argument}));
          PERFORM set_config('synthetic.backup_result',jsonb_build_object('ok',true,'value',value)::text,true);
        EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
          PERFORM set_config('synthetic.backup_result',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
        END;
      END $capture$;SELECT current_setting('synthetic.backup_result');COMMIT;`),
    );
    if (!result.ok) refusals.push({ name, ...result.error });
    return result.ok
      ? Response.json(result.value)
      : Response.json(result.error, {
          status: result.error.code === "42501" ? 403 : 400,
        });
  }
  const stored = new Map<string, Uint8Array<ArrayBuffer>>();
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
  let background:
    { held: number; released: Promise<void>; release(): void } | undefined;
  let loseCreate = false,
    loseRotation = false,
    revokeDownload = false,
    downloading = false;
  let capacityState: "ready" | "full" | "unavailable" = "ready";
  let captured: z.infer<typeof backupExportContextSchema> | undefined;
  const effects: HostedServiceHttpEffects & {
    newId(): string;
    wallNow(): number;
  } = {
    now: Date.now,
    wallNow: Date.now,
    newId: randomUUID,
    async fetch(url, init) {
      try {
        const parsed = new URL(url),
          headers = new Headers(init.headers);
        expect(parsed.origin).toBe(origin);
        expect(init.redirect).toBe("error");
        let response: Response;
        if (parsed.pathname === "/customer/v1/privileged/metrics") {
          expect(init.method).toBe("GET");
          expect(headers.get("authorization")).toBe(
            "Basic " + btoa("username:" + configuration.secretKey),
          );
          expect(headers.has("apikey")).toBe(false);
          response = new Response(
            backupCapacityMetrics(
              configuration.projectReference,
              Date.now(),
            ).replace(
              " 1073741824\n",
              capacityState === "full" ? " 0\n" : " 1073741824\n",
            ),
            {
              status: capacityState === "unavailable" ? 503 : 200,
              headers: { "content-type": "text/plain" },
            },
          );
        } else if (parsed.pathname.startsWith("/rest/v1/rpc/")) {
          const name = internalNames.parse(parsed.pathname.split("/").at(-1));
          const service =
            name !== "fn_backup_object_read_allowed" &&
            name !== "fn_backup_image_read_allowed";
          expect(headers.get("apikey")).toBe(
            service ? configuration.secretKey : configuration.publishableKey,
          );
          expect(headers.get("authorization")).toBe(
            service ? null : "Bearer " + token,
          );
          const body = z
            .object({
              request: z.unknown().optional(),
              object_name: z.string().optional(),
            })
            .strict()
            .parse(JSON.parse(String(init.body)));
          response = await rpc(
            name,
            name === "fn_backup_object_read_allowed"
              ? body.object_name
              : body.request,
            service,
          );
        } else {
          expect(headers.get("apikey")).toBe(configuration.secretKey);
          expect(headers.has("authorization")).toBe(false);
          const path = parsed.pathname;
          if (
            path ===
            `/storage/v1/object/authenticated/eb-images/${imageObjectId}`
          ) {
            expect(init.method).toBe("GET");
            response = new Response(backupImage.slice().buffer, {
              headers: { "content-type": "image/png" },
            });
          } else {
            const match =
              /^\/storage\/v1\/object\/(authenticated\/)?eb-backups\/([a-f0-9-]{36}\/[a-f0-9-]{36}\.age)$/.exec(
                path,
              );
            if (!match) throw new Error("Unexpected synthetic storage path");
            const key = z.string().parse(match[2]);
            if (init.method === "GET") {
              expect(match[1]).toBe("authenticated/");
              if (downloading && revokeDownload) {
                revokeDownload = false;
                await database.sql(
                  `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';`,
                );
              }
              const bytes = stored.get(key);
              response = bytes
                ? new Response(bytes.slice().buffer, {
                    headers: { "content-type": "application/octet-stream" },
                  })
                : Response.json({ code: "NoSuchKey" }, { status: 404 });
            } else {
              expect(init.method).toBe("POST");
              expect(match[1]).toBeUndefined();
              expect(headers.get("x-upsert")).toBe("false");
              expect(stored.has(key)).toBe(false);
              stored.set(
                key,
                new Uint8Array(await new Response(init.body).arrayBuffer()),
              );
              response = Response.json({ Key: "eb-backups/" + key });
            }
          }
        }
        Object.defineProperty(response, "url", { value: url });
        return response;
      } catch (error) {
        failures.push(error);
        throw error;
      }
    },
  };
  const download = createBackupDownloadHandler(configuration, effects);
  const restore = createRestoreUiFixture({
    database,
    configuration,
    token,
    loseCommit: false,
  });
  let disposed = false;
  const active = new Set<Promise<unknown>>();
  return {
    database,
    query,
    failures,
    requests,
    refusals,
    stored,
    restore,
    setCapacity(value: typeof capacityState) {
      capacityState = value;
    },
    async dispose() {
      if (disposed) return;
      // A closed browser can leave a read running here, and a failed case a held one.
      background?.release();
      await Promise.allSettled(active);
      await database.dispose();
      disposed = true;
    },
    loseNextRotation() {
      loseRotation = true;
    },
    /** Keep the reads that follow the first change check waiting until released. */
    holdBackgroundReads() {
      let release: () => void = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const hold = { held: 0, released, release };
      background = hold;
      return {
        held: () => hold.held,
        release() {
          background = undefined;
          release();
        },
      };
    },
    loseNextCreate() {
      loseCreate = true;
    },
    revokeDuringDownload() {
      revokeDownload = true;
    },
    captured: () => captured,
    async housekeepRestore() {
      const reply = await rpc(
        "fn_portable_restore_housekeeping",
        { limitRows: 256 },
        true,
      );
      expect(reply.status).toBe(200);
      return z
        .object({
          state: z.enum(["absent", "discarding", "idle"]),
          removed: z.number().int().nonnegative(),
        })
        .strict()
        .parse(await reply.json());
    },
    async publish() {
      const claimReply = await rpc("fn_job_claim", {}, true);
      expect(claimReply.status).toBe(200);
      const claimed = jobClaimResultSchema.parse(await claimReply.json());
      if (claimed.state !== "claimed" || claimed.kind !== "backup.generate")
        throw new Error("Expected queued backup claim");
      const claim = {
        jobId: claimed.jobId,
        claimToken: claimed.claimToken,
        claimFence: claimed.claimFence,
      };
      const signal = new AbortController().signal;
      const worker = createHostedBackupWorker(configuration, effects, signal);
      const job = createHostedBackupJob(configuration, effects, signal);
      for (let step = 0; step < 128; step++) {
        const result = await runBackupJobStep(
          claim,
          { ...worker, job },
          signal,
        );
        if (result.state === "complete" || result.state === "failed")
          return result;
        expect(
          result.state,
          JSON.stringify({ refusals, failures: failures.map(String) }),
        ).toBe("backup-progress");
      }
      throw new Error("Synthetic backup exceeded bounded work steps");
    },
    async recoveryExpected() {
      if (!captured) throw new Error("Missing actual download context");
      const rows = z
        .array(z.object({ entity: z.string(), payload: z.string() }))
        .parse(
          await query(
            `SELECT coalesce(jsonb_agg(jsonb_build_object('entity',entity,'payload',payload) ORDER BY ordinal),'[]'::jsonb)
         FROM eb_private.backup_snapshot_rows WHERE generation_id='${captured.manifest.generationId}';`,
          ),
        );
      const strings = new Map<string, string>();
      for (const row of rows)
        strings.set(row.entity, (strings.get(row.entity) ?? "") + row.payload);
      const plain = new Map(
        [...strings].map(([entity, payload]) => [
          entity,
          new TextEncoder().encode(payload),
        ]),
      );
      expect(plain.size).toBeGreaterThan(3);
      return {
        manifest: captured.manifest,
        plain,
        image: backupImage,
        imageObjectId,
      };
    },
    async connect(
      page: Page,
      appOrigin: string,
      language: "en" | "es",
      hasLiveBudget = true,
    ) {
      await database.sql(
        `UPDATE public.user_settings SET interface_language='${language}' WHERE user_id='${id(1)}';`,
      );
      const realtime = await routeSyntheticRealtime(page);
      await page.addInitScript(
        ({ connection, token, userId }) => {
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
                id: userId,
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
        { connection: backupConnection, token, userId: id(1) },
      );
      const answer = async (request: Request) => {
        try {
          const restored = await restore.handle(request.clone());
          if (restored) return restored;
          const url = new URL(request.url);
          expect(url.origin).toBe(origin);
          expect(request.headers.get("authorization")).toBe("Bearer " + token);
          expect(request.headers.get("apikey")).toBe(
            configuration.publishableKey,
          );
          if (url.pathname === "/functions/v1/eb-backup-download") {
            downloading = true;
            try {
              return await download(request);
            } finally {
              downloading = false;
            }
          }
          expect(url.pathname.startsWith("/rest/v1/rpc/")).toBe(true);
          const name = publicNames.parse(url.pathname.split("/").at(-1));
          const body = z
            .object({ request: z.unknown().optional() })
            .strict()
            .parse(await request.json());
          const refreshing = requests.some(
            (request) => request.name === "fn_changes_read",
          );
          requests.push({ name, ...body });
          if (
            background &&
            refreshing &&
            /^fn_(budgets|budget_navigation|notifications)_read$/.test(name)
          ) {
            background.held += 1;
            await background.released;
          }
          const response = await rpc(name, body.request);
          if (name === "fn_backup_download_metadata") {
            const context = backupExportContextSchema.safeParse(
              await response.clone().json(),
            );
            if (context.success) captured = context.data;
          }
          if (
            name === "fn_recovery_key_rotate" &&
            loseRotation &&
            response.status === 200
          ) {
            loseRotation = false;
            return Response.json(
              { message: "Synthetic lost receipt" },
              { status: 503 },
            );
          }
          if (
            name === "fn_backup_create" &&
            loseCreate &&
            response.status === 200
          ) {
            loseCreate = false;
            return Response.json(
              { message: "Synthetic lost receipt" },
              { status: 503 },
            );
          }
          return response;
        } catch (error) {
          failures.push(error);
          throw error;
        }
      };
      gateways.get(page.context())!.handle((request) => {
        const answered = answer(request);
        active.add(answered);
        void answered.catch(() => {}).finally(() => active.delete(answered));
        return answered;
      });
      await page.goto(appOrigin + "/budgets");
      if (hasLiveBudget) {
        await expect(
          page.getByRole("button", { name: "Synthetic original", exact: true }),
        ).toBeVisible();
      } else {
        await expect(
          page.locator("ion-modal.welcome-modal.show-modal"),
        ).toBeVisible();
      }
      await page.waitForFunction(
        () => navigator.serviceWorker.controller !== null,
      );
      return realtime;
    },
  };
}
