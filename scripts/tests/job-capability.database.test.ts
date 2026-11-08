import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  jobStatusSchema,
  jobCancellationResultSchema,
} from "../../packages/core/src/jobs.js";
import { searchReindexReceiptSchema } from "../../packages/core/src/search.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id } from "./history-fixture.js";
import { json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { jobClaimResultSchema } from "../../packages/core/src/job-execution.js";

const remember = (key: string, value: string) =>
  `SELECT set_config('synthetic.${key}',(${value})::text,true);`;
const saved = (key: string) => `current_setting('synthetic.${key}')::jsonb`;
const jobId = `(${saved("request")}->>'jobId')::uuid`;
const read = `public.fn_job_read(jsonb_build_object('jobId',${jobId}))`;
const cancel = (version = 1, requestId = 900) =>
  `public.fn_job_cancel(jsonb_build_object('jobId',${jobId},'requestId','${id(requestId)}','expectedVersion',${version}))`;
const claim = remember("claim", "public.fn_job_claim('{}')");
const batch = `public.fn_job_run((${saved("claim")}-ARRAY['state','kind','leaseExpiresAt'])||'{"batchSize":200}'::jsonb)`;
const refuse = (statement: string, code: string, message: string) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact job capability refusal'; END $assert$;`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)(
  "%s user job capability",
  (mode) => {
    let database: DisposableDatabase;
    let actor: string;
    const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
    const claims = (who = actor) =>
      `SELECT set_config('request.jwt.claims',${json({ sub: who, role: "authenticated", session_id: who === actor ? id(9800) : id(9801) })}::text,true);`;
    const request = (requestId = 800, language = "es") => ({
      requestId: id(requestId),
      scope: { kind: "personal" },
      resource: "user_themes",
      language,
    });
    const enqueue = (requestId = 800) =>
      remember(
        "request",
        `eb_private.fn_search_reindex_request(${json(request(requestId))})`,
      );
    const run = (body: string) =>
      sql(`BEGIN; ${claims()} ${body} ROLLBACK;`).then(parse);
    beforeAll(async () => {
      database = await DisposableDatabase.create();
      await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
      const { manifest, sources } = readMigrations(process.cwd());
      await sql(migrationTransaction(manifest, mode, sources));
      actor =
        mode === "local"
          ? await sql(
              "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity();",
            )
          : id(500);
      await sql(`INSERT INTO auth.users(id) VALUES ('${actor}'),('${id(501)}');
      INSERT INTO public.users(id) VALUES ('${actor}'),('${id(501)}') ON CONFLICT DO NOTHING;
      INSERT INTO auth.sessions(id,user_id) VALUES ('${id(9800)}','${actor}'),('${id(9801)}','${id(501)}');
      ${mode === "hosted" ? `SELECT public.fn_provision_first_owner('${actor}');` : ""}
      INSERT INTO public.instance_members(user_id,role) VALUES ('${id(501)}','administrator');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('personal','${actor}'),('personal','${id(501)}') ON CONFLICT DO NOTHING;
      INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES ('${id(600)}','${actor}','Gatos pequeños','{}');`);
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    it("maps public status without worker claims, parameters or private diagnostics", async () => {
      const value = jobStatusSchema.parse(
        await run(`${enqueue()} SELECT ${read};`),
      );
      expect(value).toMatchObject({
        scope: { kind: "personal", id: actor },
        kind: "search.reindex",
        state: "queued",
        attempts: 0,
        maxAttempts: 5,
        progressDone: 0,
        progressTotal: null,
        error: null,
        version: 1,
      });
      expect(Object.keys(value)).not.toContain("claimToken");
      const failure = jobStatusSchema.parse(
        await run(
          `${enqueue()} UPDATE public.jobs SET error_code='Synthetic private diagnostic'; SELECT ${read};`,
        ),
      );
      expect(failure.error).toEqual({
        code: "capability_unavailable",
        parameters: {},
        retryable: false,
      });
      const conflict = jobStatusSchema.parse(
        await run(
          `${enqueue()} UPDATE public.jobs SET error_code='conflict'; SELECT ${read};`,
        ),
      );
      expect(conflict.error?.code).toBe("version_conflict");
    });

    it("cancels queued work with an exact stable receipt and no invented attempt", async () => {
      const value =
        await run(`${enqueue()} ${remember("first", cancel())} ${remember("replay", cancel())}
      SELECT jsonb_build_object('first',${saved("first")},'same',${saved("first")}=${saved("replay")},
        'attempts',(SELECT count(*) FROM public.job_attempts),'receipts',(SELECT count(*) FROM public.mutation_receipts),
        'events',(SELECT count(*) FROM public.scope_changes WHERE entity_kind='job' AND entity_id=${jobId}));`);
      const result = z
        .object({
          first: jobCancellationResultSchema,
          same: z.boolean(),
          attempts: z.number(),
          receipts: z.number(),
          events: z.number(),
        })
        .parse(value);
      expect(result).toMatchObject({
        first: {
          requestId: id(900),
          job: { state: "cancelled", version: 2, error: { code: "cancelled" } },
        },
        same: true,
        attempts: 0,
        receipts: 1,
        events: 2,
      });
      await run(
        `${enqueue()} SELECT ${cancel()}; ${refuse(`PERFORM ${cancel(2)}`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")} SELECT to_jsonb(true);`,
      );
    });

    for (const expired of [false, true]) {
      it(`cancels a ${expired ? "expired" : "live"} running claim and rejects its late worker`, async () => {
        const result = await run(`${enqueue()} ${claim}
        ${expired ? "UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';" : ""}
        ${remember("cancel", cancel(2))} ${remember("late", batch)}
        SELECT jsonb_build_array(${saved("cancel")}->'job'->>'state',${saved("late")},
          (SELECT outcome FROM public.job_attempts),(SELECT search_language FROM public.user_themes));`);
        expect(result).toEqual([
          "cancelled",
          { state: "lease-lost" },
          "cancelled",
          "english",
        ]);
      });
    }

    it("preserves a completed job and can record a historical no-op receipt", async () => {
      const result = await run(`${enqueue()} ${claim} SELECT ${batch};
      DELETE FROM public.change_delivery WHERE scope_kind='personal' AND scope_id='${actor}';
      DELETE FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${actor}';
      UPDATE public.scope_revisions SET revision=0 WHERE kind='personal' AND id='${actor}';
      ${remember("before", read)}
      ${remember("cancel", `public.fn_job_cancel(jsonb_build_object('jobId',${jobId},'requestId','${id(900)}','expectedVersion',(${saved("before")}->>'version')::bigint))`)}
      SELECT jsonb_build_array(${saved("before")}=${saved("cancel")}->'job',
        (SELECT state FROM public.jobs),(SELECT committed_revision>0 FROM public.mutation_receipts));`);
      expect(result).toEqual([true, "succeeded", true]);
    });

    it("rejects stale versions and unsupported or uncertain work without receipts", async () => {
      await run(`${enqueue()} ${claim} ${refuse(`PERFORM ${cancel()}`, "P0001", "EB_VERSION_CONFLICT")}
      UPDATE public.jobs SET kind='unknown.external';
      ${refuse(`PERFORM ${cancel(2)}`, "55000", "EB_JOB_KIND_UNAVAILABLE")}
      UPDATE public.jobs SET kind='search.reindex',state='uncertain',lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL;
      ${refuse(`PERFORM ${cancel(2)}`, "55000", "EB_JOB_KIND_UNAVAILABLE")}
      SELECT to_jsonb(true);`);
    });

    it("rejects another requesting actor even for an administrator", async () => {
      await run(`${enqueue()} UPDATE public.jobs SET actor_id='${id(501)}';
      ${refuse(`PERFORM ${read}`, "42501", "EB_DENIED")}
      ${refuse(`PERFORM ${cancel()}`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
    });

    it("keeps personal and instance status inside their own resource policy", async () => {
      await run(`${enqueue()} UPDATE public.jobs SET scope_id='${id(501)}';
        ${refuse(`PERFORM ${read}`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
      await run(`${enqueue()} UPDATE public.jobs SET scope_kind='instance',scope_id=(SELECT instance_id FROM eb_private.identity_state),kind='synthetic.instance';
        SELECT ${read};
        INSERT INTO public.scope_revisions(kind,id) VALUES ('instance','${id(501)}');
        UPDATE public.jobs SET scope_id='${id(501)}';
        ${refuse(`PERFORM ${read}`, "42501", "EB_DENIED")}
        UPDATE public.jobs SET scope_id=(SELECT instance_id FROM eb_private.identity_state);
        UPDATE public.instance_members SET role='member' WHERE user_id='${actor}';
        ${refuse(`PERFORM ${read}`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
    });

    it("executes status and cancellation under the actual client role", async () => {
      const role = mode === "local" ? "eb_local_app" : "authenticated";
      expect(
        await run(`${enqueue()} SET LOCAL ROLE ${role}; SELECT ${read}; SELECT ${cancel()}; RESET ROLE;
        SELECT to_jsonb((SELECT state='cancelled' FROM public.jobs));`),
      ).toBe(true);
    });

    it("rechecks membership before reading or replaying cancellation", async () => {
      await run(`${enqueue()} SELECT ${cancel()}; DELETE FROM public.instance_members WHERE user_id='${actor}';
      ${refuse(`PERFORM ${read}`, "42501", "EB_MEMBERSHIP_REQUIRED")}
      ${refuse(`PERFORM ${cancel()}`, "42501", "EB_MEMBERSHIP_REQUIRED")} SELECT to_jsonb(true);`);
    });

    it("keeps budget job reads and stored cancellation inside current budget access", async () => {
      const budget = id(700);
      await run(`INSERT INTO public.budgets(id,name,currency) VALUES ('${budget}','Synthetic scope','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${budget}','${actor}','owner'),('${budget}','${id(501)}','owner');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','${budget}');
      ${remember("request", `eb_private.fn_search_reindex_request(${json({ requestId: id(800), scope: { kind: "budget", budgetId: budget }, resource: "recipes", language: "es" })})`)}
      UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${actor}';
      SELECT ${read}; SELECT ${cancel()}; DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${actor}';
      ${refuse(`PERFORM ${read}`, "42501", "EB_DENIED")}
      ${refuse(`PERFORM ${cancel()}`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
    });

    it("validates exact requests and rolls back cancellation plus its receipt and event", async () => {
      await run(`${enqueue()}
      ${[null, {}, [], { jobId: id(1), actorId: actor }].map((value) => refuse(`PERFORM public.fn_job_read(${json(value)})`, "22023", "EB_INVALID_INPUT")).join("\n")}
      ${[null, {}, { jobId: id(1), requestId: id(2), expectedVersion: 0 }, { jobId: id(1), requestId: id(2), expectedVersion: "1" }].map((value) => refuse(`PERFORM public.fn_job_cancel(${json(value)})`, "22023", "EB_INVALID_INPUT")).join("\n")}
      SELECT to_jsonb(true);`);
      expect(
        await run(`${enqueue()} SAVEPOINT before_cancel; SELECT ${cancel()}; ROLLBACK TO SAVEPOINT before_cancel;
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT count(*) FROM public.mutation_receipts),
        (SELECT count(*) FROM public.scope_changes WHERE entity_kind='job' AND entity_id=${jobId}));`),
      ).toEqual(["queued", 0, 1]);
    });

    it("publishes personal identifiers on status versions and omits heartbeat-only changes", async () => {
      expect(
        await run(`${enqueue()} ${claim}
      UPDATE public.jobs SET heartbeat_at=heartbeat_at+interval '1 second',lease_expires_at=lease_expires_at+interval '1 second';
      SELECT jsonb_build_array((SELECT count(*) FROM public.scope_changes WHERE entity_kind='job' AND entity_id=${jobId}),
        (SELECT bool_and(scope_kind='personal' AND scope_id='${actor}' AND operation='upsert' AND request_id IS NULL) FROM public.scope_changes WHERE entity_kind='job'),
        (SELECT jsonb_agg(entity_version ORDER BY revision) FROM public.scope_changes WHERE entity_kind='job'));
    `),
      ).toEqual([2, true, [1, 2]]);
    });

    it("keeps reindex enqueue recovery-gated locally and canonical/idempotent when hosted", async () => {
      if (mode === "local") {
        await run(
          `${refuse(`PERFORM public.fn_search_reindex(${json(request())})`, "55000", "EB_RECOVERY_REQUIRED")} SELECT to_jsonb(true);`,
        );
        return;
      }
      const result =
        await run(`${remember("first", `public.fn_search_reindex(${json(request())})`)}
      ${remember("replay", `public.fn_search_reindex(${json(request(800, "Spanish"))})`)}
      SELECT jsonb_build_object('result',${saved("first")},'same',${saved("first")}=${saved("replay")},
        'jobs',(SELECT count(*) FROM public.jobs),'receipts',(SELECT count(*) FROM public.mutation_receipts));`);
      expect(
        z
          .object({
            result: searchReindexReceiptSchema,
            same: z.boolean(),
            jobs: z.number(),
            receipts: z.number(),
          })
          .parse(result),
      ).toMatchObject({
        result: { generation: 1, language: "spanish" },
        same: true,
        jobs: 1,
        receipts: 1,
      });
      await run(`SELECT public.fn_budget_mutate(${json({ command: "budget.create", requestId: id(800), input: { name: "Synthetic receipt", currency: "USD" } })});
      ${refuse(`PERFORM public.fn_search_reindex(${json(request())})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      SELECT to_jsonb(true);`);
    });
    for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
      it(`orders ${isolation} user cancellation against worker completion`, async () => {
        const held = jobClaimResultSchema.parse(
          parse(
            await sql(
              `BEGIN; ${claims()} ${enqueue()} SELECT public.fn_job_claim('{}'); COMMIT;`,
            ),
          ),
        );
        if (held.state !== "claimed")
          throw new Error("Expected a real job claim");
        const workerRequest = {
          jobId: held.jobId,
          claimToken: held.claimToken,
          claimFence: held.claimFence,
          batchSize: 200,
        };
        const cancellation = {
          jobId: held.jobId,
          requestId: id(900),
          expectedVersion: 2,
        };
        try {
          const worker = `CREATE FUNCTION pg_temp.worker_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            RETURN public.fn_job_run(${json(workerRequest)})->>'state'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$;
            SELECT pg_temp.worker_race()`;
          const user = `CREATE FUNCTION pg_temp.cancel_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            RETURN public.fn_job_cancel(${json(cancellation)})->'job'->>'state';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN
              IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; END $race$;
            SELECT pg_temp.cancel_race()`;
          const identity = `SELECT set_config('request.jwt.claims',${json({ sub: actor, role: "authenticated", session_id: id(9800) })}::text,false);`;
          const outputs = await synchronizedSql(database, isolation, [
            { prepare: identity, run: worker },
            { prepare: identity, run: user },
          ]);
          expect(["complete", "lease-lost", "stale-snapshot"]).toContain(
            outputs[0],
          );
          expect(["cancelled", "version-conflict", "stale-snapshot"]).toContain(
            outputs[1],
          );
          const final = z
            .object({
              state: z.enum(["cancelled", "succeeded"]),
              outcome: z.string(),
              language: z.string(),
            })
            .parse(
              parse(
                await sql(`SELECT jsonb_build_object(
            'state',(SELECT state FROM public.jobs WHERE id='${held.jobId}'),
            'outcome',(SELECT outcome FROM public.job_attempts WHERE job_id='${held.jobId}'),
            'language',(SELECT search_language FROM public.user_themes));`),
              ),
            );
          expect(final.outcome).toBe(final.state);
          expect(final.language).toBe(
            final.state === "succeeded" ? "spanish" : "english",
          );
        } finally {
          await sql(`DELETE FROM public.mutation_receipts WHERE actor_id='${actor}' AND request_id='${id(900)}';
            DELETE FROM public.job_attempts WHERE job_id='${held.jobId}';
            DELETE FROM eb_private.search_reindex_targets WHERE job_id='${held.jobId}';
            DELETE FROM public.jobs WHERE id='${held.jobId}';
            UPDATE public.user_themes SET search_language='english';`);
        }
      });
    }
  },
);
