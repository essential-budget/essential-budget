import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json, budget } from "./mutation-fixture.js";
import {
  account,
  budgetRow,
  settings,
  manifest,
  encodedRow,
} from "./portable-restore-fixture.js";
import { portableBytesSha256 } from "../../packages/core/src/portable-cipher.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { createRestoreStageSession } from "../../packages/platform/src/restore-stage-session.js";
import { createRestoreStageWriter } from "../../packages/platform/src/restore-stage-writer.js";
let database: DisposableDatabase;
beforeAll(async () => {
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
  await database.sql(fixture);
  await database.sql(`SET log_statement='none';SET log_min_duration_statement=-1;
    SET log_min_duration_sample=-1;SET log_transaction_sample_rate=0;
    SET log_parameter_max_length_on_error=0;SET pgaudit.log='none';
    SET pgaudit.log_parameter='off';SET auto_explain.log_min_duration=-1;
    SELECT eb_private.fn_hosted_dispatch_configure('abcdefghijklmnopqrst','sb_publishable_${"p".repeat(32)}','sb_secret_${"s".repeat(32)}');
    SELECT eb_private.fn_hosted_dispatch_schedule(true);`);
});
afterAll(async () => {
  await database?.dispose();
});
async function query(sql: string): Promise<unknown> {
  const output = await database.sql(`\\set QUIET on\n${sql}`);
  return JSON.parse(output.split("\n").at(-1) ?? "null");
}
async function runtime() {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(69000), mode: "hosted" });
  const calls: unknown[] = [];
  const functions = new Map([
    ["restore.stage.mutate", "fn_restore_stage"],
    ["restore.commit.mutate", "fn_restore_commit"],
    ["restore.result.read", "fn_restore_result"],
  ]);
  const data = createDataAdapter({
    connection,
    scope,
    transport: {
      async execute(call) {
        call.dispatched();
        const name = functions.get(call.operation);
        if (call.operation !== "bootstrap" && !name)
          throw new Error("Unexpected synthetic RPC");
        const expression =
          call.operation === "bootstrap"
            ? "public.fn_session_bootstrap()"
            : `public.${name}(${json(call.request)})`;
        calls.push(call.request);
        const result = z
          .discriminatedUnion("ok", [
            z.object({ ok: z.literal(true), value: z.unknown() }),
            z.object({ ok: z.literal(false), error: z.unknown() }),
          ])
          .parse(
            await query(`BEGIN;${claims()}
      DO $control$ DECLARE reply jsonb; BEGIN
        BEGIN reply:=jsonb_build_object('ok',true,'value',${expression});
        EXCEPTION WHEN OTHERS THEN reply:=jsonb_build_object('ok',false,'error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
        PERFORM set_config('synthetic.reply',reply::text,true);
      END $control$;SELECT current_setting('synthetic.reply');COMMIT;`),
          );
        if (!result.ok)
          throw databaseFailure(result.error, {
            authority: "user",
            operation: "mutation",
          });
        return result.value;
      },
    },
  });
  const bootstrap = await data.bootstrap(connection);
  expect(bootstrap).toMatchObject({ state: "ready" });
  const context = scope.bind(connection, bootstrap);
  return {
    context,
    data,
    calls,
    stage: () =>
      createRestoreStageSession({
        connection,
        scope,
        staging: data.restoreStaging,
      }),
  };
}
async function source(entity: string, rows: unknown[], partId: number) {
  const bytes = new Uint8Array(Buffer.concat(rows.map(encodedRow)));
  return {
    bytes,
    part: {
      kind: "data",
      entity,
      id: id(partId),
      offset: 0,
      rows: rows.length,
      plaintextBytes: bytes.length,
      plaintextSha256: await portableBytesSha256(bytes),
      ciphertextBytes: bytes.length + 100,
      ciphertextSha256: "a".repeat(64),
    },
  };
}
async function consume(value: AsyncIterable<void>) {
  const iterator = value[Symbol.asyncIterator]();
  let count = 0;
  while (!(await iterator.next()).done) count++;
  return count;
}
it("streams bounded SQL rows, projects two archives and confirms atomic durable publication", async () => {
  const h = await runtime();
  const parts = await Promise.all([
    source("budget", [budgetRow], 69001),
    source(
      "budget-guard",
      [{ budget_id: budget, currency_locked: true }],
      69002,
    ),
    source(
      "account",
      Array.from({ length: 130 }, (_, i) => ({
        ...account,
        id: id(69100 + i),
        balance: "0",
        name: `Synthetic account ${i}`,
        description: "Synthetic á🌲 ".repeat(50),
      })),
      69003,
    ),
  ]);
  expect(parts[2]!.bytes.length).toBeGreaterThan(65536);
  const personal = await source("user-settings", [settings], 69004);
  const result = await h.stage().run(
    h.context,
    {
      operation: "begin",
      requestId: id(69400),
      manifest: { ...manifest({ account: 130 }), currencyLocked: true },
    },
    async (held) => {
      const writer = createRestoreStageWriter({
        held,
        context: h.context,
        staging: h.data.restoreStaging,
      });
      for (const part of parts)
        await consume(writer.append(part.part, part.bytes));
      await writer.finish();
      return h.stage().run(
        h.context,
        {
          operation: "begin",
          requestId: id(69401),
          manifest: manifest({}, true),
        },
        async (peer) => {
          const second = createRestoreStageWriter({
            held: peer,
            context: h.context,
            staging: h.data.restoreStaging,
          });
          await consume(second.append(personal.part, personal.bytes));
          await second.finish();
          expect(
            await consume(writer.project([held.stageId, peer.stageId])),
          ).toBe(5);
          expect(
            await consume(second.project([held.stageId, peer.stageId])),
          ).toBe(3);
          const review = await writer.review();
          expect(review.validation).toMatchObject({
            selectedStages: 2,
            sourceRows: 133,
            budgets: 1,
          });
          expect(
            await query("SELECT to_jsonb(count(*)) FROM public.budgets;"),
          ).toBe(1);
          const request = {
            requestId: id(69402),
            stageId: held.stageId,
            preferences: {
              settings: "keep-current",
              notifications: "keep-current",
              expectedSha256: review.preferences.sha256,
            },
          } as const;
          const receipt = await h.data.restoreJobs.commit(h.context, request);
          expect(await h.data.restoreJobs.commit(h.context, request)).toEqual(
            receipt,
          );
          expect(
            (
              await h.data.restoreJobs.read(h.context, {
                jobId: receipt.jobId,
              })
            ).publication,
          ).toBeNull();
          await database.sql(
            "SELECT eb_private.fn_restore_job_tick();SELECT eb_private.fn_restore_job_tick();",
          );
          const completed = await h.data.restoreJobs.read(h.context, {
            jobId: receipt.jobId,
          });
          expect(completed.job.state).toBe("succeeded");
          expect(completed.publication).toMatchObject({
            state: "published",
            selectedStages: 2,
            sourceRows: 133,
            images: 0,
          });
          const destination = completed.publication!.budgets[0]!;
          expect(
            await query(
              `SELECT to_jsonb(count(*)) FROM public.accounts WHERE budget_id='${destination}';`,
            ),
          ).toBe(130);
          return completed;
        },
      );
    },
  );
  expect(result.value.value.publication?.state).toBe("published");
  expect(["confirmed", "unconfirmed"]).toContain(result.release);
  for (const call of h.calls) {
    const parsed = z
      .object({ operation: z.literal("append"), payload: z.string() })
      .safeParse(call);
    if (parsed.success)
      expect(
        Buffer.from(parsed.data.payload, "base64").length,
      ).toBeLessThanOrEqual(65536);
  }
});
it("refuses incomplete source rows and releases provisional SQL without changing live data", async () => {
  const h = await runtime();
  const before = await query("SELECT to_jsonb(count(*)) FROM public.budgets;");
  const bytes = new TextEncoder().encode(JSON.stringify(budgetRow));
  const part = {
    kind: "data",
    entity: "budget",
    id: id(69500),
    offset: 0,
    rows: 0,
    plaintextBytes: bytes.length,
    plaintextSha256: await portableBytesSha256(bytes),
    ciphertextBytes: bytes.length + 100,
    ciphertextSha256: "a".repeat(64),
  };
  let stageId = "";
  await expect(
    h
      .stage()
      .run(
        h.context,
        { operation: "begin", requestId: id(69501), manifest: manifest() },
        async (held) => {
          stageId = held.stageId;
          const writer = createRestoreStageWriter({
            held,
            context: h.context,
            staging: h.data.restoreStaging,
          });
          await consume(writer.append(part, bytes));
          await writer.finish();
        },
      ),
  ).rejects.toMatchObject({ code: "recovery_invalid" });
  expect(
    await query(
      `SELECT to_jsonb(count(*)) FROM eb_private.portable_restore_sessions WHERE id='${stageId}';`,
    ),
  ).toBe(0);
  expect(await query("SELECT to_jsonb(count(*)) FROM public.budgets;")).toBe(
    before,
  );
});
