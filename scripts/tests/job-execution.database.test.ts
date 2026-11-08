import { z } from "zod";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id } from "./history-fixture.js";
import {
  jobClaimResultSchema,
  jobRunResultSchema,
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
const expire = `UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute' WHERE id=${target};`;
const refuse = (
  statement: string,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  `DO $assert$ BEGIN BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact worker refusal'; END $assert$;`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)("%s durable SQL worker", (mode) => {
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

  it("claims once, renews between bounded pages and atomically completes the attempt", async () => {
    const result = await run(`${enqueue()} ${remember("claim", claim)}
      ${remember("duplicate", claim)} ${remember("first", runClaim())}
      ${remember("second", runClaim())} ${remember("complete", runClaim())}
      SELECT jsonb_build_object('claim',${saved("claim")},'duplicate',${saved("duplicate")},
        'first',${saved("first")},'second',${saved("second")},'complete',${saved("complete")},
        'stale',${runClaim()},'job',(SELECT jsonb_build_array(state,attempts,fence,progress_done,progress_total,lease_token IS NULL,finished_at IS NOT NULL) FROM public.jobs),
        'attempt',(SELECT jsonb_build_array(outcome,finished_at IS NOT NULL) FROM public.job_attempts),
        'indexed',(SELECT bool_and(search_language='spanish') FROM public.user_themes));`);
    const validated = jobClaimResultSchema.parse(
      z.object({ claim: z.unknown() }).parse(result).claim,
    );
    expect(validated.state).toBe("claimed");
    expect(
      jobRunResultSchema.parse(
        z.object({ complete: z.unknown() }).parse(result).complete,
      ),
    ).toEqual({ state: "complete", processed: 0, done: 2 });
    expect(result).toMatchObject({
      claim: { state: "claimed", kind: "search.reindex", claimFence: 1 },
      duplicate: { state: "idle" },
      first: { state: "progress", processed: 1, done: 1 },
      second: { state: "progress", processed: 1, done: 2 },
      complete: { state: "complete", processed: 0, done: 2 },
      stale: { state: "lease-lost" },
      job: ["succeeded", 1, 1, 2, 2, true, true],
      attempt: ["succeeded", true],
      indexed: true,
    });
  });

  it("reclaims a lost reply from the committed cursor with bounded delay and a new fence", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)} SELECT ${runClaim()}; ${expire}
      ${remember("expired", runClaim())} SELECT ${claim};
      ${remember("delay", `(SELECT extract(epoch FROM next_run_at-clock_timestamp()) FROM public.jobs)`)}
      ${remember("waiting", claim)} UPDATE public.jobs SET next_run_at=clock_timestamp();
      ${remember("new", claim)} ${remember("old", runClaim())}
      ${remember("resumed", runClaim(200, "new"))}
      SELECT jsonb_build_object('expired',${saved("expired")},'waiting',${saved("waiting")},
        'delay',${saved("delay")},'new',${saved("new")},'old',${saved("old")},'resumed',${saved("resumed")},
        'outcomes',(SELECT jsonb_agg(outcome ORDER BY attempt) FROM public.job_attempts),
        'done',(SELECT progress_done FROM public.jobs));`),
    ).toMatchObject({
      expired: { state: "lease-lost" },
      waiting: { state: "idle" },
      delay: expect.any(Number),
      new: { state: "claimed", claimFence: 2 },
      old: { state: "lease-lost" },
      resumed: { state: "complete", processed: 1, done: 2 },
      outcomes: ["retryable-error", "succeeded"],
      done: 2,
    });
    const delay =
      await run(`${enqueue()} ${remember("claim", claim)} ${expire} SELECT ${claim};
      SELECT to_jsonb(extract(epoch FROM next_run_at-clock_timestamp()) BETWEEN 1 AND 2.6) FROM public.jobs;`);
    expect(delay).toBe(true);
  });

  for (const stage of ["queued", "running"] as const) {
    it(`honors ${stage} cancellation without touching documents`, async () => {
      expect(
        await run(`${enqueue()} ${stage === "running" ? remember("claim", claim) : ""}
        UPDATE public.jobs SET cancel_requested_at=clock_timestamp();
        SELECT ${stage === "running" ? runClaim() : claim};
        SELECT jsonb_build_object('job',(SELECT jsonb_build_array(state,error_code,lease_token IS NULL) FROM public.jobs),
          'original',(SELECT bool_and(search_language='english') FROM public.user_themes),
          'attempts',(SELECT count(*) FROM public.job_attempts WHERE outcome='cancelled'));`),
      ).toEqual({
        job: ["cancelled", "cancelled", true],
        original: true,
        attempts: stage === "running" ? 1 : 0,
      });
    });
    it(`${stage} work respects the ${mode} identity-removal boundary`, async () => {
      if (mode === "local") {
        expect(
          await run(`${enqueue()} ${stage === "running" ? remember("claim", claim) : ""}
          ${refuse(`UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${actor}'`, "23514", "EB_LOCAL_IDENTITY_REQUIRES_ERASE")}
          SELECT ${stage === "running" ? runClaim(200) : claim};
          SELECT jsonb_build_array((SELECT disabled_at IS NULL FROM public.users WHERE id='${actor}'),
            (SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs));`),
        ).toEqual([true, stage === "running" ? "succeeded" : "running", null]);
        return;
      }
      expect(
        await run(`${enqueue()} ${stage === "running" ? remember("claim", claim) : ""}
        UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${actor}';
        SELECT ${stage === "running" ? runClaim() : claim};
        SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),
          (SELECT bool_and(search_language='english') FROM public.user_themes));`),
      ).toEqual(["failed", "denied", true]);
    });
    it(`retires a superseded ${stage} generation`, async () => {
      expect(
        await run(`${enqueue()} ${stage === "running" ? remember("claim", claim) : ""}
        ${enqueue(801)} SELECT ${stage === "running" ? runClaim() : claim};
        ${stage === "queued" ? `SELECT ${claim};` : ""}
        SELECT jsonb_build_array((SELECT state FROM public.jobs WHERE idempotency_key='${id(800)}'),
          (SELECT error_code FROM public.jobs WHERE idempotency_key='${id(800)}'),
          (SELECT bool_and(search_language='english') FROM public.user_themes));`),
      ).toEqual(["cancelled", "conflict", true]);
    });
  }

  it("exhausts crashed attempts without creating an extra attempt", async () => {
    expect(
      await run(`${enqueue()} UPDATE public.jobs SET max_attempts=1; ${remember("claim", claim)}
      ${expire} SELECT ${claim}; SELECT ${claim};
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT attempts FROM public.jobs),
        (SELECT outcome FROM public.job_attempts),(SELECT count(*) FROM public.job_attempts),${runClaim()});`),
    ).toEqual(["failed", 1, "permanent-error", 1, { state: "lease-lost" }]);
  });

  it("does not dispatch an unknown kind or replay an uncertain outcome", async () => {
    expect(
      await run(`${enqueue()} UPDATE public.jobs SET kind='unregistered.external';
      ${remember("unknown", claim)} UPDATE public.jobs SET kind='search.reindex',state='uncertain';
      SELECT jsonb_build_array(${saved("unknown")},${claim},(SELECT count(*) FROM public.job_attempts));`),
    ).toEqual([{ state: "idle" }, { state: "idle" }, 0]);
  });

  it("orders due work by priority and leaves future work untouched", async () => {
    expect(
      await run(`${enqueue()} ${enqueue(801, "icon_sets")}
      UPDATE public.jobs SET priority=10 WHERE idempotency_key='${id(801)}';
      ${remember("claim", claim)}
      UPDATE public.jobs SET next_run_at=clock_timestamp()+interval '1 hour' WHERE state='queued';
      SELECT jsonb_build_array((SELECT idempotency_key FROM public.jobs WHERE id=${target}),${claim});`),
    ).toEqual([id(801), { state: "idle" }]);
  });

  it("validates all untrusted worker fields before changing rows", async () => {
    await run(`${enqueue()} ${remember("claim", claim)}
      ${[null, [], { kind: "search.reindex" }].map((input) => refuse(`PERFORM public.fn_job_claim(${json(input)})`)).join("\n")}
      ${[
        {},
        { jobId: id(1), claimToken: id(2), claimFence: 1, batchSize: 201 },
        { jobId: id(1), claimToken: id(2), claimFence: "1", batchSize: 1 },
        {
          jobId: id(1),
          claimToken: id(2),
          claimFence: 1,
          batchSize: 1,
          actorId: actor,
        },
      ]
        .map((input) => refuse(`PERFORM public.fn_job_run(${json(input)})`))
        .join("\n")}
      SELECT to_jsonb(true);`);
  });

  it("rejects guessed tokens and fences without renewing a lease", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)}
      ${remember("before", `(SELECT to_jsonb(heartbeat_at) FROM public.jobs)`)}
      SELECT public.fn_job_run((${saved("claim")}-ARRAY['state','kind','leaseExpiresAt'])||jsonb_build_object('batchSize',1,'claimToken','${id(999)}'));
      SELECT public.fn_job_run((${saved("claim")}-ARRAY['state','kind','leaseExpiresAt'])||jsonb_build_object('batchSize',1,'claimFence',99));
      SELECT to_jsonb((SELECT to_jsonb(heartbeat_at)=${saved("before")} AND progress_done=0 FROM public.jobs));`),
    ).toBe(true);
  });

  it("rolls back a failed batch before recording its sanitized permanent outcome", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)}
      CREATE FUNCTION pg_temp.fail_reindex() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN
        RAISE EXCEPTION 'Synthetic private database diagnostic'; END $trigger$;
      CREATE TRIGGER tr_synthetic_job_failure BEFORE UPDATE ON public.user_themes FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_reindex();
      SELECT ${runClaim()};
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),
        (SELECT outcome FROM public.job_attempts),(SELECT bool_and(search_language='english') FROM public.user_themes),
        (SELECT after_id IS NULL FROM eb_private.search_reindex_targets));`),
    ).toEqual(["failed", "unexpected", "permanent-error", true, true]);
  });

  it("retries a transient batch failure without retaining partial writes", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)}
      CREATE FUNCTION pg_temp.retry_reindex() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN
        RAISE EXCEPTION 'Synthetic contention' USING ERRCODE='55P03'; END $trigger$;
      CREATE TRIGGER tr_synthetic_job_retry BEFORE UPDATE ON public.user_themes FOR EACH ROW EXECUTE FUNCTION pg_temp.retry_reindex();
      ${remember("result", runClaim())}
      SELECT jsonb_build_array(${saved("result")},(SELECT outcome FROM public.job_attempts),
        (SELECT bool_and(search_language='english') FROM public.user_themes));`),
    ).toEqual([{ state: "retry-wait" }, "retryable-error", true]);
  });

  it("clears no data when instance membership is removed after claim", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)}
      DELETE FROM public.instance_members WHERE user_id='${actor}'; SELECT ${runClaim()};
      SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),
        (SELECT bool_and(search_language='english') FROM public.user_themes));`),
    ).toEqual(["failed", "denied", true]);
  });

  it("rolls back a batch if its renewed lease expires during document writes", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)}
      CREATE FUNCTION pg_temp.shorten_lease() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN
        IF NEW.heartbeat_at IS DISTINCT FROM OLD.heartbeat_at THEN NEW.lease_expires_at:=clock_timestamp()+interval '50 milliseconds'; END IF;
        RETURN NEW; END $trigger$;
      CREATE TRIGGER tr_synthetic_short_lease BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION pg_temp.shorten_lease();
      CREATE FUNCTION pg_temp.delay_document() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN
        PERFORM pg_sleep(0.1); RETURN NEW; END $trigger$;
      CREATE TRIGGER tr_synthetic_document_delay BEFORE UPDATE ON public.user_themes FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_document();
      ${remember("result", runClaim())}
      SELECT jsonb_build_array(${saved("result")},(SELECT progress_done FROM public.jobs),
        (SELECT outcome FROM public.job_attempts),(SELECT bool_and(search_language='english') FROM public.user_themes),
        (SELECT after_id IS NULL FROM eb_private.search_reindex_targets));`),
    ).toEqual([{ state: "lease-lost" }, 0, "started", true, true]);
  });

  it("checks budget ownership again before a claimed batch", async () => {
    const budget = id(700);
    expect(
      await run(`INSERT INTO public.budgets(id,name,currency) VALUES ('${budget}','Synthetic job budget','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${budget}','${actor}','owner'),('${budget}','${id(501)}','owner');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','${budget}');
      INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(710)}','${budget}','Gatos pequeños');
      SELECT eb_private.fn_search_reindex_request(${json({ requestId: id(800), scope: { kind: "budget", budgetId: budget }, resource: "recipes", language: "es" })});
      ${remember("claim", claim)} UPDATE public.budget_access SET role='view' WHERE user_id='${actor}' AND budget_id='${budget}';
      SELECT ${runClaim()}; SELECT jsonb_build_array((SELECT state FROM public.jobs),(SELECT error_code FROM public.jobs),
        (SELECT search_language FROM public.recipes));`),
    ).toEqual(["failed", "denied", "english"]);
  });

  it("keeps worker commands and private settlement out of client privileges", async () => {
    expect(
      await sql(`SELECT jsonb_build_array(
      has_function_privilege('authenticated','public.fn_job_claim(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_job_run(jsonb)','EXECUTE'),
      has_function_privilege('anon','public.fn_job_claim(jsonb)','EXECUTE'),
      COALESCE((SELECT has_function_privilege(oid,'public.fn_job_run(jsonb)','EXECUTE') FROM pg_roles WHERE rolname='eb_local_app'),false),
      has_function_privilege('service_role','public.fn_job_claim(jsonb)','EXECUTE'),
      has_function_privilege('service_role','eb_private.fn_job_settle(uuid,uuid,bigint,text,text,boolean)','EXECUTE'));`).then(
        parse,
      ),
    ).toEqual([false, false, false, false, mode === "hosted", false]);
  });

  if (mode === "hosted") {
    it("executes only the narrow worker RPCs as the real service database role", async () => {
      expect(
        await run(`${enqueue()} SET LOCAL ROLE service_role;
        ${remember("claim", claim)} ${remember("result", runClaim(200))} RESET ROLE;
        SELECT jsonb_build_array(${saved("result")},(SELECT state FROM public.jobs));`),
      ).toEqual([{ state: "complete", processed: 2, done: 2 }, "succeeded"]);
    });
  }

  it("refuses an unregistered persisted handler even with a valid claim token", async () => {
    expect(
      await run(`${enqueue()} ${remember("claim", claim)} UPDATE public.jobs SET kind='unregistered.external';
      ${refuse(`PERFORM ${runClaim()}`)}
      SELECT to_jsonb((SELECT progress_done=0 AND state='running' FROM public.jobs));`),
    ).toBe(true);
  });

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`gives overlapping ${isolation} claimers one durable attempt`, async () => {
      await sql(`${claims(false)} ${enqueue(890)}`);
      try {
        const contender = `CREATE FUNCTION pg_temp.contended_claim() RETURNS jsonb LANGUAGE plpgsql AS $claim$
          BEGIN RETURN ${claim}; EXCEPTION WHEN serialization_failure THEN RETURN '{"state":"stale-snapshot"}'::jsonb; END $claim$;
          SELECT pg_temp.contended_claim()`;
        const results = await synchronizedSql(database, isolation, [
          { prepare: "", run: contender },
          { prepare: "", run: contender },
        ]);
        const schema = z.union([
          jobClaimResultSchema,
          z.strictObject({ state: z.literal("stale-snapshot") }),
        ]);
        const parsed = results.map((value) => schema.parse(JSON.parse(value)));
        expect(parsed.map((value) => value.state).sort()).toEqual([
          "claimed",
          isolation === "READ COMMITTED" ? "idle" : "stale-snapshot",
        ]);
        expect(await sql("SELECT count(*) FROM public.job_attempts")).toBe("1");
        expect(
          jobClaimResultSchema.parse(JSON.parse(await sql(`SELECT ${claim}`))),
        ).toEqual({ state: "idle" });
      } finally {
        await sql(
          "DELETE FROM public.job_attempts; DELETE FROM eb_private.search_reindex_targets; DELETE FROM public.jobs;",
        );
      }
    });
  }
});
