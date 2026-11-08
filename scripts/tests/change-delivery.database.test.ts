import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id } from "./history-fixture.js";
import { json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  deliveryClaimResultSchema,
  deliveryFinishResultSchema,
} from "../../packages/core/src/change-delivery.js";

const scope = id(700);
const claim = "public.fn_change_delivery_claim('{}')";
const remember = (key: string, expression: string) =>
  `SELECT set_config('synthetic.${key}',(${expression})::text,true);`;
const saved = (key = "claim") => `current_setting('synthetic.${key}')::jsonb`;
const references = (key = "claim") =>
  `(SELECT jsonb_agg(value-'message') FROM jsonb_array_elements(${saved(key)}->'claims'))`;
const finish = (outcome = "accepted", key = "claim") =>
  `public.fn_change_delivery_finish(jsonb_build_object('claims',${references(key)},'outcome','${outcome}'))`;
const seed = (revision = 1, count = 1, kind = "account", target = scope) => `
  INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal','${target}',${revision})
    ON CONFLICT(kind,id) DO UPDATE SET revision=greatest(scope_revisions.revision,EXCLUDED.revision);
  INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id)
    SELECT 'personal','${target}',${revision},ordinal,'${kind}',gen_random_uuid(),1,'upsert',NULL FROM generate_series(1,${count}) ordinal;
  INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal','${target}',${revision});`;
const reject = (
  expression: string,
) => `DO $assert$ BEGIN BEGIN PERFORM ${expression};
  EXCEPTION WHEN SQLSTATE '22023' THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact delivery refusal'; END $assert$;`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)(
  "%s durable identifier delivery",
  (mode) => {
    let database: DisposableDatabase;
    const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
    const run = (body: string) => sql(`BEGIN; ${body} ROLLBACK;`).then(parse);
    beforeAll(async () => {
      database = await DisposableDatabase.create();
      await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
      const { manifest, sources } = readMigrations(process.cwd());
      await sql(migrationTransaction(manifest, mode, sources));
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    it("returns idle without a due unacknowledged revision and refuses caller-controlled claims", async () => {
      expect(
        deliveryClaimResultSchema.parse(
          await run(`
      ${[null, [], { limit: 20 }, { scope }, { sql: "arbitrary" }].map((value) => reject(`public.fn_change_delivery_claim(${json(value)})`)).join("\n")}
      SELECT ${claim};`),
        ),
      ).toEqual({ state: "idle" });
      expect(
        deliveryClaimResultSchema.parse(
          await run(`${seed()}
      UPDATE public.change_delivery SET next_attempt_at=clock_timestamp()+interval '1 hour'; SELECT ${claim};`),
        ),
      ).toEqual({ state: "idle" });
    });

    it("claims at most four revisions and publishes only strict correlated identifiers", async () => {
      const result = deliveryClaimResultSchema.parse(
        await run(`${Array.from({ length: 6 }, (_, i) => seed(i + 1)).join("\n")}
      SELECT ${claim};`),
      );
      expect(result.state).toBe("claimed");
      if (result.state !== "claimed")
        throw new Error("Expected delivery claims");
      expect(result.claims.map((value) => value.revision)).toEqual([
        1, 2, 3, 4,
      ]);
      expect(
        result.claims.every(
          (value) =>
            value.scope.id === scope &&
            value.claimFence === 1 &&
            value.message.event === "change",
        ),
      ).toBe(true);
      expect(JSON.stringify(result)).not.toContain("amount");
    });

    it.each([
      [200, "account", "change"],
      [201, "account", "reconcile"],
      [0, "account", "reconcile"],
      [1, "future-kind", "reconcile"],
    ])(
      "bounds message construction at %s hints of %s",
      async (count, kind, event) => {
        const result = deliveryClaimResultSchema.parse(
          await run(`${seed(1, Number(count), String(kind))} SELECT ${claim};`),
        );
        if (result.state !== "claimed")
          throw new Error("Expected delivery claims");
        expect(result.claims[0]?.message.event).toBe(event);
        if (mode === "hosted") {
          expect(
            await run(`${seed(1, Number(count), String(kind))} SET CONSTRAINTS ALL IMMEDIATE;
          SELECT to_jsonb((SELECT event FROM realtime.messages LIMIT 1));`),
          ).toBe(event);
        }
      },
    );

    it("excludes live claims and acknowledged revisions", async () => {
      expect(
        await run(`${seed()} ${seed(2)}
      UPDATE public.change_delivery SET delivered_at=clock_timestamp() WHERE revision=2;
      ${remember("claim", claim)} SELECT jsonb_build_array(${claim},(SELECT attempts FROM public.change_delivery WHERE revision=1),
        (SELECT attempts FROM public.change_delivery WHERE revision=2));`),
      ).toEqual([{ state: "idle" }, 1, 0]);
    });

    it("acknowledges exact live claims and does not repeat after a lost finish reply", async () => {
      expect(
        await run(`${seed()} ${seed(2)} ${remember("claim", claim)}
      ${remember("finished", finish())} SELECT jsonb_build_array(${saved("finished")},${finish()},${claim},
        (SELECT bool_and(delivered_at IS NOT NULL AND claim_token IS NULL AND lease_expires_at IS NULL AND last_error_code IS NULL) FROM public.change_delivery),
        (SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.jobs),(SELECT count(*) FROM public.transactions));`),
      ).toEqual([
        { accepted: 2, retrying: 0, leaseLost: 0 },
        { accepted: 0, retrying: 0, leaseLost: 2 },
        { state: "idle" },
        true,
        2,
        0,
        0,
      ]);
    });

    it("does not acknowledge a best-effort database Broadcast hint", async () => {
      expect(
        await run(`${seed()} SET CONSTRAINTS ALL IMMEDIATE;
      SELECT jsonb_build_array((SELECT delivered_at IS NULL AND claim_token IS NULL FROM public.change_delivery),
        (SELECT count(*) FROM realtime.messages));`),
      ).toEqual([true, mode === "hosted" ? 1 : 0]);
    });

    it("records retry backoff and safely saturates attempt counters", async () => {
      expect(
        await run(`${seed()} UPDATE public.change_delivery SET attempts=9007199254740991;
      ${remember("claim", claim)} SELECT ${finish("retry")};
      SELECT jsonb_build_array(${claim},(SELECT jsonb_build_array(delivered_at IS NULL,claim_token IS NULL,
        attempts,last_error_code,next_attempt_at BETWEEN clock_timestamp()+interval '299 seconds' AND clock_timestamp()+interval '301 seconds') FROM public.change_delivery));`),
      ).toEqual([
        { state: "idle" },
        [true, true, 9007199254740991, "retry_later", true],
      ]);
    });

    it("recovers an expired lost claim and fences the previous worker", async () => {
      expect(
        await run(`${seed()} ${remember("claim", claim)}
      UPDATE public.change_delivery SET next_attempt_at=clock_timestamp()-interval '1 second',lease_expires_at=clock_timestamp()-interval '1 second';
      ${remember("new", claim)} ${remember("oldResult", finish())} ${remember("newResult", finish("accepted", "new"))}
      SELECT jsonb_build_array(${saved("oldResult")},${saved("newResult")},
        (SELECT jsonb_build_array(attempts,claim_fence,delivered_at IS NOT NULL) FROM public.change_delivery));`),
      ).toEqual([
        { accepted: 0, retrying: 0, leaseLost: 1 },
        { accepted: 1, retrying: 0, leaseLost: 0 },
        [2, 2, true],
      ]);
    });

    it.each(["token", "fence", "expired", "scope", "revision"])(
      "refuses a stale %s without acknowledging",
      async (change) => {
        const item = `(${saved()}->'claims'->0)-'message'`;
        const patch =
          change === "token"
            ? `jsonb_build_object('claimToken','${id(999)}')`
            : change === "fence"
              ? "jsonb_build_object('claimFence',2)"
              : change === "scope"
                ? `jsonb_build_object('scope',jsonb_build_object('kind','personal','id','${id(999)}'))`
                : change === "revision"
                  ? "jsonb_build_object('revision',2)"
                  : "'{}'::jsonb";
        const result = deliveryFinishResultSchema.parse(
          await run(`${seed()} ${remember("claim", claim)}
      ${change === "expired" ? "UPDATE public.change_delivery SET lease_expires_at=clock_timestamp()-interval '1 second';" : ""}
      SELECT public.fn_change_delivery_finish(jsonb_build_object('claims',jsonb_build_array((${item})||${patch}),'outcome','accepted'));`),
        );
        expect(result).toEqual({ accepted: 0, retrying: 0, leaseLost: 1 });
      },
    );

    it("settles a mixed valid/stale batch without touching the stolen claim", async () => {
      expect(
        await run(`${seed()} ${seed(2)} ${remember("claim", claim)}
      UPDATE public.change_delivery SET claim_token=gen_random_uuid(),claim_fence=2 WHERE revision=2;
      SELECT ${finish()}; SELECT jsonb_build_array((SELECT delivered_at IS NOT NULL FROM public.change_delivery WHERE revision=1),
        (SELECT delivered_at IS NULL AND claim_fence=2 AND claim_token IS NOT NULL FROM public.change_delivery WHERE revision=2));`),
      ).toEqual([true, true]);
    });

    it("rejects duplicate identities even when JSON numeric spellings differ", async () => {
      expect(
        await run(`${seed()} ${remember("claim", claim)}
      ${reject(`public.fn_change_delivery_finish(jsonb_build_object('claims',${references()}||${references()},'outcome','accepted'))`)}
      ${reject(`public.fn_change_delivery_finish(jsonb_build_object('claims',${references()}||jsonb_build_array(((${saved()}->'claims'->0)-'message')||'{"revision":1.0}'::jsonb),'outcome','accepted'))`)}
      SELECT to_jsonb((SELECT delivered_at IS NULL AND claim_token IS NOT NULL FROM public.change_delivery));`),
      ).toBe(true);
    });

    it("accepts integral JSON numeric spellings for an otherwise valid claim", async () => {
      expect(
        deliveryFinishResultSchema.parse(
          await run(`${seed()} ${remember("claim", claim)}
        SELECT public.fn_change_delivery_finish(jsonb_build_object('claims',jsonb_build_array(
          ((${saved()}->'claims'->0)-'message')||'{"revision":1.0,"claimFence":1.0}'::jsonb),'outcome','accepted'));`),
        ),
      ).toEqual({ accepted: 1, retrying: 0, leaseLost: 0 });
    });

    it("validates the entire batch before acknowledging any row", async () => {
      const valid = {
        scope: { kind: "personal", id: scope },
        revision: 1,
        claimToken: id(1),
        claimFence: 1,
      };
      expect(
        await run(`${seed()} ${remember("claim", claim)}
      ${[
        null,
        [],
        {},
        { claims: [], outcome: "accepted" },
        { claims: [valid], outcome: "uncertain" },
        ...[
          { ...valid, claimFence: 0 },
          { ...valid, revision: 0 },
          { ...valid, claimToken: "forged" },
          { ...valid, extra: true },
          { ...valid, scope: { kind: "personal", id: "forged" } },
          { ...valid, scope: { kind: "unknown", id: scope } },
        ].map((value) => ({ claims: [value], outcome: "accepted" })),
        { claims: Array.from({ length: 5 }, () => valid), outcome: "accepted" },
      ]
        .map((value) =>
          reject(`public.fn_change_delivery_finish(${json(value)})`),
        )
        .join("\n")}
      ${reject(`public.fn_change_delivery_finish(jsonb_build_object('claims',${references()}||'[{}]'::jsonb,'outcome','accepted'))`)}
      SELECT to_jsonb((SELECT delivered_at IS NULL FROM public.change_delivery));`),
      ).toBe(true);
    });

    it("rolls back a batch when the second acknowledgement cannot persist", async () => {
      expect(
        await run(`${seed()} ${seed(2)} ${remember("claim", claim)}
      CREATE FUNCTION pg_temp.fail_delivery_finish() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN
        IF NEW.revision=2 AND NEW.delivered_at IS NOT NULL THEN RAISE EXCEPTION 'Synthetic acknowledgement failure'; END IF; RETURN NEW; END $trigger$;
      CREATE TRIGGER tr_synthetic_delivery_finish BEFORE UPDATE ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_delivery_finish();
      DO $assert$ BEGIN BEGIN PERFORM ${finish()}; EXCEPTION WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM='Synthetic acknowledgement failure' THEN RETURN; END IF; RAISE; END;
        RAISE EXCEPTION 'Expected persistence failure'; END $assert$;
      SELECT to_jsonb((SELECT bool_and(delivered_at IS NULL AND claim_token IS NOT NULL) FROM public.change_delivery));`),
      ).toBe(true);
    });

    it("rolls back claims and acknowledgements with their enclosing transaction", async () => {
      expect(
        await run(`${seed()} SAVEPOINT original; ${remember("claim", claim)} SELECT ${finish()}; ROLLBACK TO original;
      SELECT to_jsonb((SELECT attempts=0 AND claim_fence=0 AND claim_token IS NULL AND delivered_at IS NULL FROM public.change_delivery));`),
      ).toBe(true);
    });

    it("fails atomically if a claim fence is exhausted", async () => {
      expect(
        await run(`${seed()} ${seed(2)} UPDATE public.change_delivery SET claim_fence=9007199254740991 WHERE revision=2;
      DO $assert$ BEGIN BEGIN PERFORM ${claim}; EXCEPTION WHEN check_violation THEN RETURN; END;
        RAISE EXCEPTION 'Expected exhausted fence refusal'; END $assert$;
      SELECT to_jsonb((SELECT bool_and(attempts=0 AND claim_token IS NULL) FROM public.change_delivery));`),
      ).toBe(true);
    });

    it("grants only hosted service execution and never direct application DML", async () => {
      expect(
        await run(`SELECT jsonb_build_array(
      has_function_privilege('anon','public.fn_change_delivery_claim(jsonb)','EXECUTE'),
      has_function_privilege('authenticated','public.fn_change_delivery_finish(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_change_delivery_claim(jsonb)','EXECUTE'),
      has_function_privilege('service_role','public.fn_change_delivery_finish(jsonb)','EXECUTE'),
      has_function_privilege('service_role','eb_private.fn_change_message(text,uuid,bigint)','EXECUTE'),
      COALESCE((SELECT has_function_privilege(oid,'public.fn_change_delivery_claim(jsonb)','EXECUTE') FROM pg_roles WHERE rolname='eb_local_app'),false),
      has_table_privilege('authenticated','public.change_delivery','INSERT,UPDATE,DELETE'));`),
      ).toEqual([
        false,
        false,
        mode === "hosted",
        mode === "hosted",
        false,
        false,
        false,
      ]);
    });

    for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
      it(`claims disjoint batches under overlapping ${isolation} workers`, async () => {
        try {
          await sql(
            Array.from({ length: 8 }, (_, i) => seed(i + 1)).join("\n"),
          );
          const result = await synchronizedSql(
            database,
            isolation,
            Array.from({ length: 2 }, () => ({
              prepare: "",
              run: `CREATE FUNCTION pg_temp.contended_delivery() RETURNS jsonb LANGUAGE plpgsql AS $race$
                BEGIN RETURN ${claim}; EXCEPTION WHEN serialization_failure THEN RETURN '{"state":"stale-snapshot"}'::jsonb; END $race$;
                SELECT pg_temp.contended_delivery()`,
            })),
          );
          const outcome = z.union([
            deliveryClaimResultSchema,
            z.strictObject({ state: z.literal("stale-snapshot") }),
          ]);
          const batches = result.map((value) =>
            outcome.parse(JSON.parse(value)),
          );
          const claimed = batches.flatMap((value) =>
            value.state === "claimed" ? value.claims : [],
          );
          // A later invocation uses a fresh snapshot after a rolled-back claim.
          for (const batch of batches) {
            if (batch.state !== "stale-snapshot") continue;
            const retry = deliveryClaimResultSchema.parse(
              parse(await sql(`SELECT ${claim}`)),
            );
            if (retry.state === "claimed") claimed.push(...retry.claims);
          }
          expect(claimed).toHaveLength(8);
          expect(new Set(claimed.map((value) => value.revision)).size).toBe(8);
          expect(
            await sql(
              "SELECT bool_and(attempts=1 AND claim_fence=1 AND claim_token IS NOT NULL) FROM public.change_delivery",
            ),
          ).toBe("t");
        } finally {
          await sql(
            `DELETE FROM public.change_delivery; DELETE FROM public.scope_changes; DELETE FROM public.scope_revisions WHERE id='${scope}';`,
          );
        }
      });
    }
  },
);
