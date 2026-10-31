import { z } from "zod";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id } from "./history-fixture.js";
import {
  jobClaimResultSchema,
  jobYieldResultSchema,
} from "../../packages/core/src/job-execution.js";
import { json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const claim = "public.fn_job_claim('{}')";
const remember = (key: string, value: string) =>
  `SELECT set_config('synthetic.${key}',(${value})::text,true);`;
const saved = (key: string) => `current_setting('synthetic.${key}')::jsonb`;
const target = `(${saved("claim")}->>'jobId')::uuid`;
const runClaim = (size = 1, key = "claim") =>
  `public.fn_job_run((${saved(key)}-ARRAY['state','kind','leaseExpiresAt'])||jsonb_build_object('batchSize',${size}))`;
const yieldClaim = (key = "claim") =>
  `public.fn_job_yield(${saved(key)}-ARRAY['state','kind','leaseExpiresAt'])`;
const expire = `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute' WHERE id=${target};`;
const refuse = (
  statement: string,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact worker refusal'; END $assert$;`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)(
  "%s progress-safe worker continuation",
  (mode) => {
    let database: DisposableDatabase;
    let actor: string;
    const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
    const claims = (local = true) =>
      `SELECT set_config('request.jwt.claims',${json({ sub: actor, role: "authenticated", session_id: id(9800) })}::text,${local});`;
    const enqueue = (requestId = 800, resource = "user_themes") =>
      `SELECT eb_private.fn_search_reindex_request(${json({ requestId: id(requestId), scope: { kind: "personal" }, resource, language: "es" })});`;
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
      await sql(`INSERT INTO auth.users(id) VALUES ('${actor}');
      INSERT INTO public.users(id) VALUES ('${actor}') ON CONFLICT DO NOTHING;
      INSERT INTO auth.sessions(id,user_id) VALUES ('${id(9800)}','${actor}');
      ${mode === "hosted" ? `SELECT public.fn_provision_first_owner('${actor}');` : ""}
      ${refuse(`UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${actor}'`, "23514", mode === "local" ? "EB_LOCAL_IDENTITY_REQUIRES_ERASE" : "EB_LAST_INSTANCE_ADMINISTRATOR")}
      INSERT INTO auth.users(id) VALUES ('${id(501)}');
      INSERT INTO public.users(id) VALUES ('${id(501)}') ON CONFLICT DO NOTHING;
      INSERT INTO public.instance_members(user_id,role) VALUES ('${id(501)}','administrator');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('personal','${actor}') ON CONFLICT DO NOTHING;
      INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES
        ('${id(600)}','${actor}','Gatos pequeños','{}'),('${id(601)}','${actor}','Perros pequeños','{}');`);
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    const expand =
      () => `INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES
    ${Array.from({ length: 8 }, (_, i) => `('${id(602 + i)}','${actor}','Synthetic continuation ${i}','{}')`).join(",")};`;
    const pageAndYield = () =>
      `${remember("claim", claim)} SELECT ${runClaim()}; SELECT ${yieldClaim()};`;

    it("finishes after more successful continuations than the initial attempt allowance", async () => {
      const result = await run(`${expand()} ${enqueue()}
      ${Array.from({ length: 8 }, pageAndYield).join("\n")}
      ${remember("claim", claim)} SELECT ${runClaim(200)};
      SELECT jsonb_build_object('job',(SELECT jsonb_build_array(state,attempts,max_attempts,fence,progress_done,progress_total) FROM public.jobs),
        'snapshots',(SELECT jsonb_agg(progress_at_start ORDER BY attempt) FROM public.job_attempts),
        'outcomes',(SELECT bool_and(outcome='succeeded' AND finished_at IS NOT NULL) FROM public.job_attempts),
        'indexed',(SELECT bool_and(search_language='spanish') FROM public.user_themes));`);
      expect(result).toEqual({
        job: ["succeeded", 9, 13, 9, 10, 10],
        snapshots: [0, 1, 2, 3, 4, 5, 6, 7, 8],
        outcomes: true,
        indexed: true,
      });
    });

    it("still exhausts five real failures after successful continuations", async () => {
      expect(
        await run(`${expand()} ${enqueue()}
      ${Array.from({ length: 3 }, pageAndYield).join("\n")}
      ${Array.from({ length: 5 }, () => `${remember("claim", claim)} ${expire} SELECT ${claim}; UPDATE public.jobs SET next_run_at=clock_timestamp();`).join("\n")}
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT attempts=max_attempts AND attempts=8 AND progress_done=3 FROM public.jobs),
        (SELECT count(*) FROM public.job_attempts WHERE outcome='succeeded'),
        (SELECT count(*) FROM public.job_attempts WHERE outcome='retryable-error'),
        (SELECT count(*) FROM public.job_attempts WHERE outcome='permanent-error'),${claim});`),
      ).toEqual(["failed", true, 3, 4, 1, { state: "idle" }]);
    });

    it("denies zero progress without renewing the lease or emitting an event", async () => {
      const result = await run(`${enqueue()} ${remember("claim", claim)}
      ${remember("before", `(SELECT to_jsonb(j) FROM public.jobs j)`)}
      ${remember("revision", `(SELECT to_jsonb(revision) FROM public.scope_revisions WHERE kind='personal' AND id='${actor}')`)}
      ${remember("result", yieldClaim())}
      SELECT jsonb_build_object('result',${saved("result")},'same',(SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),
        'revisionSame',(SELECT to_jsonb(revision)=${saved("revision")} FROM public.scope_revisions WHERE kind='personal' AND id='${actor}'));`);
      const parsed = z
        .object({
          result: jobYieldResultSchema,
          same: z.boolean(),
          revisionSame: z.boolean(),
        })
        .parse(result);
      expect(parsed).toEqual({
        result: { state: "no-progress" },
        same: true,
        revisionSame: true,
      });
    });

    it("commits cursor, attempt and event together and safely loses a yield reply", async () => {
      expect(
        await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
      ${remember("before", `(SELECT jsonb_build_array(progress_done,version) FROM public.jobs)`)}
      ${remember("revision", `(SELECT to_jsonb(revision) FROM public.scope_revisions WHERE kind='personal' AND id='${actor}')`)}
      ${remember("yielded", yieldClaim())} ${remember("duplicate", yieldClaim())}
      SELECT jsonb_build_object('yielded',${saved("yielded")},'duplicate',${saved("duplicate")},
        'job',(SELECT jsonb_build_array(state,attempts,max_attempts,progress_done,lease_token IS NULL,finished_at IS NULL,version=(${saved("before")}->>1)::bigint+1) FROM public.jobs),
        'event',(SELECT jsonb_build_array(revision=(${saved("revision")})::bigint+1,
          EXISTS(SELECT 1 FROM public.change_delivery d WHERE d.scope_kind=r.kind AND d.scope_id=r.id AND d.revision=r.revision AND d.delivered_at IS NULL)) FROM public.scope_revisions r WHERE kind='personal' AND id='${actor}'),
        'attempt',(SELECT jsonb_build_array(outcome,finished_at IS NOT NULL) FROM public.job_attempts),
        'cursor',(SELECT after_id='${id(600)}' FROM eb_private.search_reindex_targets));`),
      ).toEqual({
        yielded: { state: "yielded" },
        duplicate: { state: "lease-lost" },
        job: ["queued", 1, 6, 1, true, true, true],
        event: [true, true],
        attempt: ["succeeded", true],
        cursor: true,
      });
      expect(
        await run(`${enqueue()} ${pageAndYield()} ${remember("new", claim)}
      SELECT jsonb_build_array(${yieldClaim()},${yieldClaim("new")},${runClaim(200, "new")},(SELECT max_attempts FROM public.jobs));`),
      ).toEqual([
        { state: "lease-lost" },
        { state: "no-progress" },
        { state: "complete", processed: 1, done: 2 },
        6,
      ]);
    });

    it("rolls back attempt settlement if event persistence fails", async () => {
      expect(
        await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
      ${remember("before", `(SELECT to_jsonb(j) FROM public.jobs j)`)}
      CREATE FUNCTION pg_temp.fail_delivery() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN RAISE EXCEPTION 'Synthetic persistence failure'; END $trigger$;
      CREATE TRIGGER tr_synthetic_delivery_failure BEFORE INSERT ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_delivery();
      ${refuse(`PERFORM ${yieldClaim()}`, "P0001", "Synthetic persistence failure")}
      SELECT jsonb_build_array((SELECT to_jsonb(j)=${saved("before")} FROM public.jobs j),(SELECT outcome='started' AND finished_at IS NULL FROM public.job_attempts));`),
      ).toEqual([true, true]);
    });

    for (const change of ["expired", "token", "fence"] as const) {
      it(`refuses a ${change} claim without extending its allowance`, async () => {
        const request = `${saved("claim")}-ARRAY['state','kind','leaseExpiresAt']`;
        expect(
          await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
        ${change === "expired" ? expire : ""}
        SELECT public.fn_job_yield((${request})${change === "token" ? `||jsonb_build_object('claimToken','${id(999)}')` : change === "fence" ? "||jsonb_build_object('claimFence',99)" : ""});
        SELECT jsonb_build_array((SELECT state='running' AND max_attempts=5 FROM public.jobs),(SELECT outcome FROM public.job_attempts));`),
        ).toEqual([true, "started"]);
      });
    }

    for (const reason of ["cancel", "revoke", "supersede"] as const) {
      it(`settles ${reason} before granting continuation`, async () => {
        expect(
          await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
        ${reason === "cancel" ? "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();" : reason === "revoke" ? `DELETE FROM public.instance_members WHERE user_id='${actor}';` : enqueue(801)}
        SELECT ${yieldClaim()};
        SELECT jsonb_build_array(state,error_code,max_attempts,lease_token IS NULL,
          (SELECT outcome FROM public.job_attempts WHERE job_id=j.id)) FROM public.jobs j WHERE id=${target};`),
        ).toEqual([
          reason === "revoke" ? "failed" : "cancelled",
          reason === "revoke"
            ? "denied"
            : reason === "cancel"
              ? "cancelled"
              : "conflict",
          5,
          true,
          reason === "revoke" ? "permanent-error" : "cancelled",
        ]);
      });
    }

    it("validates strict fields and rejects unregistered handlers and missing attempts", async () => {
      expect(
        await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
      ${[null, {}, [], { jobId: id(1), claimToken: id(2), claimFence: "1" }, { jobId: id(1), claimToken: id(2), claimFence: 1, maxAttempts: 9 }].map((input) => refuse(`PERFORM public.fn_job_yield(${json(input)})`)).join("\n")}
      UPDATE public.jobs SET kind='unregistered.external'; ${refuse(`PERFORM ${yieldClaim()}`)}
      UPDATE public.jobs SET kind='search.reindex'; DELETE FROM public.job_attempts;
      ${refuse(`PERFORM ${yieldClaim()}`, "55000", "EB_JOB_ATTEMPT_MISSING")}
      SELECT to_jsonb((SELECT state='running' AND max_attempts=5 FROM public.jobs));`),
      ).toBe(true);
    });

    it("fails closed before a continuation ceiling overflows", async () => {
      expect(
        await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
      UPDATE public.jobs SET max_attempts=9007199254740991;
      ${refuse(`PERFORM ${yieldClaim()}`, "22003", "EB_JOB_CONTINUATION_EXHAUSTED")}
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT outcome FROM public.job_attempts));`),
      ).toEqual(["running", "started"]);
    });

    it("conservatively initializes active claims when applying the new column", async () => {
      const oldSource = readFileSync(
        "supabase/migrations/0042_job_execution.sql",
        "utf8",
      );
      const oldClaim = oldSource
        .slice(
          oldSource.indexOf("CREATE FUNCTION public.fn_job_claim"),
          oldSource.indexOf("CREATE FUNCTION public.fn_job_run"),
        )
        .replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
      expect(
        await run(`DROP FUNCTION public.fn_job_yield(jsonb); ALTER TABLE public.job_attempts DROP COLUMN progress_at_start;
      ${oldClaim} ${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()};
      ${readFileSync("supabase/migrations/0044_job_continuation.sql", "utf8")}
      ${remember("initial", yieldClaim())} SELECT ${runClaim()};
      SELECT jsonb_build_array(${saved("initial")},${yieldClaim()},(SELECT progress_at_start FROM public.job_attempts));`),
      ).toEqual([{ state: "no-progress" }, { state: "yielded" }, 1]);
    });

    it("restricts continuation to the real hosted service role", async () => {
      expect(
        await sql(`SELECT jsonb_build_array(
      has_function_privilege('authenticated','public.fn_job_yield(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_job_yield(jsonb)','EXECUTE'),
      COALESCE((SELECT has_function_privilege(oid,'public.fn_job_yield(jsonb)','EXECUTE') FROM pg_roles WHERE rolname='eb_local_app'),false),
      has_function_privilege('service_role','public.fn_job_yield(jsonb)','EXECUTE'));`).then(
          parse,
        ),
      ).toEqual([false, false, false, mode === "hosted"]);
      if (mode === "hosted")
        expect(
          await run(`${enqueue()} SET LOCAL ROLE service_role;
      ${remember("claim", claim)} SELECT ${runClaim()}; SELECT ${yieldClaim()}; RESET ROLE;
      SELECT to_jsonb((SELECT state='queued' AND max_attempts=6 FROM public.jobs));`),
        ).toBe(true);
    });
    for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
      it(`grants overlapping ${isolation} yield calls exactly one continuation`, async () => {
        const held = jobClaimResultSchema.parse(
          parse(
            await sql(`BEGIN; ${claims()} ${enqueue()}
        ${remember("claim", claim)} SELECT ${runClaim()}; SELECT ${saved("claim")}; COMMIT;`),
          ),
        );
        if (held.state !== "claimed")
          throw new Error("Expected a progressing claim");
        const request = {
          jobId: held.jobId,
          claimToken: held.claimToken,
          claimFence: held.claimFence,
        };
        try {
          const contender = `CREATE FUNCTION pg_temp.yield_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
          RETURN public.fn_job_yield(${json(request)})->>'state';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.yield_race()`;
          const outputs = await synchronizedSql(database, isolation, [
            { prepare: "", run: contender },
            { prepare: "", run: contender },
          ]);
          expect(outputs.sort()).toEqual([
            isolation === "READ COMMITTED" ? "lease-lost" : "stale-snapshot",
            "yielded",
          ]);
          expect(
            parse(
              await sql(`SELECT jsonb_build_array((SELECT max_attempts FROM public.jobs WHERE id='${held.jobId}'),
          (SELECT count(*) FROM public.job_attempts WHERE job_id='${held.jobId}' AND outcome='succeeded'));`),
            ),
          ).toEqual([6, 1]);
        } finally {
          await sql(`DELETE FROM public.job_attempts WHERE job_id='${held.jobId}';
          DELETE FROM eb_private.search_reindex_targets WHERE job_id='${held.jobId}'; DELETE FROM public.jobs WHERE id='${held.jobId}';
          UPDATE public.user_themes SET search_language='english';`);
        }
      });
      for (const action of ["cancel", "revoke"] as const) {
        it(`orders ${isolation} ${action} against continuation`, async () => {
          const held = jobClaimResultSchema.parse(
            parse(
              await sql(`BEGIN; ${claims()} ${enqueue()}
          ${remember("claim", claim)} SELECT ${runClaim()}; SELECT ${saved("claim")}; COMMIT;`),
            ),
          );
          if (held.state !== "claimed")
            throw new Error("Expected live continuation claim");
          const request = {
            jobId: held.jobId,
            claimToken: held.claimToken,
            claimFence: held.claimFence,
          };
          const cancelRequest = {
            jobId: held.jobId,
            requestId: id(900),
            expectedVersion: 3,
          };
          try {
            const worker = `CREATE FUNCTION pg_temp.yield_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            RETURN public.fn_job_yield(${json(request)})->>'state';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.yield_race()`;
            const user = `CREATE FUNCTION pg_temp.user_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN
            ${action === "cancel" ? `RETURN public.fn_job_cancel(${json(cancelRequest)})->'job'->>'state';` : `PERFORM eb_private.fn_lock_identity(); DELETE FROM public.instance_members WHERE user_id='${actor}'; RETURN 'revoked';`}
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN
              IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; END $race$; SELECT pg_temp.user_race()`;
            const outputs = await synchronizedSql(database, isolation, [
              { prepare: claims(false), run: worker },
              { prepare: claims(false), run: user },
            ]);
            expect([
              "yielded",
              "lease-lost",
              "failed",
              "stale-snapshot",
            ]).toContain(outputs[0]);
            expect(
              action === "cancel"
                ? ["cancelled", "version-conflict", "stale-snapshot"]
                : ["revoked", "stale-snapshot"],
            ).toContain(outputs[1]);
            const state = z
              .object({
                state: z.string(),
                outcome: z.string(),
                max: z.number(),
              })
              .parse(
                parse(
                  await sql(`SELECT jsonb_build_object(
            'state',j.state,'outcome',a.outcome,'max',j.max_attempts) FROM public.jobs j JOIN public.job_attempts a ON a.job_id=j.id WHERE j.id='${held.jobId}';`),
                ),
              );
            if (outputs[0] === "yielded")
              expect(state).toEqual({
                state: "queued",
                outcome: "succeeded",
                max: 6,
              });
            else if (outputs[1] === "cancelled")
              expect(state).toEqual({
                state: "cancelled",
                outcome: "cancelled",
                max: 5,
              });
            else if (outputs[0] === "failed")
              expect(state).toEqual({
                state: "failed",
                outcome: "permanent-error",
                max: 5,
              });
            if (action === "revoke" && outputs[1] === "revoked") {
              await sql(
                `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute' WHERE state='running'; SELECT ${claim};`,
              );
              expect(
                await sql(
                  `SELECT state||':'||error_code FROM public.jobs WHERE id='${held.jobId}'`,
                ),
              ).toBe("failed:denied");
            }
            expect(
              parse(await sql(`SELECT public.fn_job_yield(${json(request)})`)),
            ).toEqual({ state: "lease-lost" });
          } finally {
            await sql(`INSERT INTO public.instance_members(user_id,role) VALUES ('${actor}','administrator') ON CONFLICT DO NOTHING;
            DELETE FROM public.mutation_receipts WHERE actor_id='${actor}' AND request_id='${id(900)}';
            DELETE FROM public.job_attempts WHERE job_id='${held.jobId}';
            DELETE FROM eb_private.search_reindex_targets WHERE job_id='${held.jobId}'; DELETE FROM public.jobs WHERE id='${held.jobId}';
            UPDATE public.user_themes SET search_language='english';`);
          }
        });
      }
    }
  },
);
