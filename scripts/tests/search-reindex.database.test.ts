import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  searchReindexReceiptSchema,
  searchReindexResultSchema,
} from "../../packages/core/src/search.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, id } from "./history-fixture.js";
import { json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const resources = [
  "history",
  "receipts",
  "receipt_lines",
  "recipes",
  "recipe_ingredients",
  "user_themes",
  "icon_sets",
] as const;
const request = (
  resource = "recipes",
  requestId = id(800),
  language = "es-MX",
) => ({
  requestId,
  scope: ["user_themes", "icon_sets"].includes(resource)
    ? { kind: "personal" }
    : { kind: "budget", budgetId: budget },
  resource,
  language,
});
const enqueue = (input: unknown = request(), key = "receipt") =>
  `SELECT set_config('synthetic.${key}',eb_private.fn_search_reindex_request(${json(input)})::text,true);`;
const job = "(current_setting('synthetic.receipt')::jsonb->>'jobId')::uuid";
const claim = `UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(700)}',heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=${job};`;
const batch = (size = 1, token = id(700), fence = 1) =>
  `eb_private.fn_search_reindex_batch(${job},'${token}',${fence},${size})`;
const refuse = (
  statement: string,
  code: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact search refusal'; END $assert$;`;
const parse = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)(
  "%s fenced search reindex",
  (mode) => {
    let database: DisposableDatabase;
    let owner: string;
    const sql = (statement: string) =>
      database.sql("\\set QUIET on\n" + statement);
    const claims = (
      actor = 500,
      local = true,
    ) => `SELECT set_config('request.jwt.claims',
    ${json({ sub: actor === 500 ? owner : id(actor), role: "authenticated", session_id: id(9000 + actor) })}::text,${local});`;
    const run = async (body: string) =>
      parse(await sql(`BEGIN; ${claims()} ${body} ROLLBACK;`));
    beforeAll(async () => {
      database = await DisposableDatabase.create();
      await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
      const { manifest, sources } = readMigrations(process.cwd());
      await sql(migrationTransaction(manifest, mode, sources));
      owner =
        mode === "local"
          ? await sql(
              "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity();",
            )
          : id(500);
      await sql(`INSERT INTO auth.users(id) VALUES ('${owner}'),${[501, 502, 503, 504, 505].map((n) => `('${id(n)}')`).join(",")};
      INSERT INTO public.users(id) VALUES ('${owner}'),${[501, 502, 503, 504, 505].map((n) => `('${id(n)}')`).join(",")} ON CONFLICT DO NOTHING;
      INSERT INTO auth.sessions(id,user_id) VALUES ${[500, 501, 502, 503, 504, 505].map((n) => `('${id(9000 + n)}','${n === 500 ? owner : id(n)}')`).join(",")};
      ${mode === "hosted" ? `SELECT public.fn_provision_first_owner('${owner}');` : ""}
      INSERT INTO public.instance_members(user_id,role) VALUES ('${id(501)}','member'),('${id(502)}','member'),('${id(503)}','member'),('${id(504)}','administrator');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('personal','${owner}'),('personal','${id(501)}') ON CONFLICT DO NOTHING;
      ${fixture}
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${budget}','${owner}','owner'),('${budget}','${id(501)}','owner'),('${budget}','${id(502)}','view'),('${budget}','${id(503)}','edit');
      INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','${budget}');
      INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(600)}','${budget}','Gatos pequeños');
      INSERT INTO public.recipe_ingredients(id,budget_id,recipe_id,name) VALUES ('${id(601)}','${budget}','${id(600)}','Gatos pequeños');
      INSERT INTO public.receipt_lines(id,budget_id,receipt_id,line_number,raw_text,total_price) VALUES ('${id(602)}','${budget}','${id(90)}',1,'Gatos pequeños',100);
      INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES ('${id(603)}','${owner}','Gatos pequeños','{}');
      INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES ('${id(604)}','${owner}','Gatos pequeños');
      UPDATE public.history SET name='Gatos pequeños'; UPDATE public.receipts SET merchant_raw='Gatos pequeños';`);
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    it("runs the exact managed reindex fixture with rollback", async () => {
      expect(
        await run(
          readFileSync(
            "scripts/tests/search-reindex-hosted-fixture.sql",
            "utf8",
          ) + "SELECT to_jsonb(true);",
        ),
      ).toBe(true);
    });

    for (const resource of resources) {
      it(`rebuilds bounded ${resource} pages without changing business data`, async () => {
        const result =
          await run(`CREATE TEMP TABLE original AS SELECT to_jsonb(t)-ARRAY['search_language','search_text','search_vector'] AS row FROM public.${resource} t;
        ${enqueue(request(resource))}
        DO $assert$ BEGIN IF EXISTS(SELECT 1 FROM public.${resource} WHERE search_language<>'english') THEN RAISE EXCEPTION 'Inline backfill'; END IF; END $assert$;
        ${claim} SELECT set_config('synthetic.first',${batch()}::text,true);
        SELECT set_config('synthetic.last',${batch()}::text,true);
        SELECT jsonb_build_object('receipt',current_setting('synthetic.receipt')::jsonb,'first',current_setting('synthetic.first')::jsonb,'last',current_setting('synthetic.last')::jsonb,'replay',${batch()},
          'unchanged',(SELECT row FROM original)=(SELECT to_jsonb(t)-ARRAY['search_language','search_text','search_vector'] FROM public.${resource} t),
          'indexed',(SELECT search_language='spanish' AND search_vector @@ plainto_tsquery('pg_catalog.spanish','gato pequeño') FROM public.${resource}),
          'progress',(SELECT jsonb_build_array(progress_done,progress_total,state) FROM public.jobs WHERE id=${job}),
          'completed',(SELECT completed AND after_id IS NOT NULL FROM eb_private.search_reindex_targets));`);
        expect(result).toMatchObject({
          first: { state: "progress", processed: 1, done: 1 },
          last: { state: "complete", processed: 0, done: 1 },
          replay: { state: "complete", processed: 0, done: 1 },
          unchanged: true,
          indexed: true,
          progress: [1, 1, "running"],
          completed: true,
        });
        expect(
          searchReindexReceiptSchema.parse(
            await run(
              `${enqueue(request(resource))} SELECT current_setting('synthetic.receipt')::jsonb;`,
            ),
          ),
        ).toMatchObject({
          generation: 1,
          resource,
          language: "spanish",
          requestId: id(800),
        });
      });
    }

    it("replays exact canonical requests without rewinding a newer generation", async () => {
      expect(
        await run(`${enqueue()} ${claim}
      ${enqueue(request("recipes", id(800), "Spanish"), "replay")}
      ${refuse(`PERFORM eb_private.fn_search_reindex_request(${json(request("recipes", id(800), "en"))})`, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}
      ${enqueue(request("recipes", id(801), "en"), "newer")}
      ${enqueue(request(), "again")}
      SELECT jsonb_build_array(current_setting('synthetic.receipt')=current_setting('synthetic.replay'),current_setting('synthetic.receipt')=current_setting('synthetic.again'),${batch()},
        (SELECT jsonb_build_array(generation,language,job_id=(current_setting('synthetic.newer')::jsonb->>'jobId')::uuid) FROM eb_private.search_reindex_targets));`),
      ).toEqual([true, true, { state: "superseded" }, [2, "english", true]]);
    });

    it("keeps every scope cursor eligible for its existing or minimal added index", async () => {
      const indexes = {
        history: "idx_history_budget_id",
        receipts: "idx_receipts_budget_id",
        receipt_lines: "idx_receipt_lines_search_reindex",
        recipes: "idx_recipes_budget_id",
        recipe_ingredients: "idx_recipe_ingredients_search_reindex",
        user_themes: "idx_user_themes_owner",
        icon_sets: "idx_icon_sets_owner",
      };
      for (const resource of resources) {
        const personal = ["user_themes", "icon_sets"].includes(resource);
        const plan = await sql(
          `BEGIN; SET LOCAL enable_seqscan=off; EXPLAIN (FORMAT JSON) SELECT id FROM public.${resource} WHERE ${personal ? "owner_user_id" : "budget_id"}='${personal ? owner : budget}' AND id>'${id(0)}' ORDER BY id LIMIT 1 FOR UPDATE; ROLLBACK;`,
        );
        expect(plan).toContain('"Node Type": "Index Scan"');
        expect(plan).toContain(
          `"Index Cond": "((${personal ? "owner_user_id" : "budget_id"} =`,
        );
        expect(plan).toContain("AND (id >");
        expect(plan).not.toContain('"Node Type": "Sort"');
        expect(
          await sql(`SELECT i.indisvalid AND i.indpred IS NULL AND a.amname='btree'
          AND pg_get_indexdef(i.indexrelid,1,true)='${personal ? "owner_user_id" : "budget_id"}'
          AND pg_get_indexdef(i.indexrelid,2,true)='id' FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
          JOIN pg_am a ON a.oid=c.relam WHERE c.oid='public.${indexes[resource]}'::regclass;`),
        ).toBe("t");
      }
    });

    it("refuses generation overflow without adding a job or changing the target", async () => {
      expect(
        await run(`${enqueue()} UPDATE eb_private.search_reindex_targets SET generation=9007199254740991;
        ${refuse(`PERFORM eb_private.fn_search_reindex_request(${json(request("recipes", id(801)))})`, "22003", "EB_REVISION_OVERFLOW")}
        SELECT jsonb_build_array((SELECT count(*) FROM public.jobs),(SELECT generation FROM eb_private.search_reindex_targets));`),
      ).toEqual([1, Number.MAX_SAFE_INTEGER]);
    });

    it("resumes committed pages under a new claim and indexes inserts behind the cursor", async () => {
      expect(
        await run(`INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(610)}','${budget}','Gatos pequeños'),('${id(620)}','${budget}','Gatos pequeños');
      ${enqueue()} ${claim} SELECT ${batch()};
      INSERT INTO public.recipes(id,budget_id,title,search_language) VALUES ('${id(599)}','${budget}','Gatos pequeños','english');
      UPDATE public.jobs SET fence=2,lease_token='${id(701)}' WHERE id=${job};
      SELECT set_config('synthetic.stale',${batch()}::text,true);
      SELECT set_config('synthetic.second',${batch(2, id(701), 2)}::text,true);
      SELECT jsonb_build_array(current_setting('synthetic.stale')::jsonb,current_setting('synthetic.second')::jsonb,${batch(2, id(701), 2)},
        (SELECT bool_and(search_language='spanish') FROM public.recipes));`),
      ).toEqual([
        { state: "lease-lost" },
        { state: "progress", processed: 2, done: 3 },
        { state: "complete", processed: 0, done: 3 },
        true,
      ]);
    });

    it("keeps other budget and personal documents outside the requested scope", async () => {
      expect(
        await run(`INSERT INTO public.budgets(id,name,currency) VALUES ('${id(2)}','Synthetic unrelated','JPY');
      INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(610)}','${id(2)}','Gatos pequeños');
      INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES ('${id(611)}','${id(501)}','Gatos pequeños','{}');
      ${enqueue()} ${claim} SELECT ${batch(200)};
      ${enqueue(request("user_themes", id(801)))} ${claim} SELECT ${batch(200)};
      SELECT jsonb_build_array((SELECT search_language FROM public.recipes WHERE id='${id(610)}'),(SELECT search_language FROM public.user_themes WHERE id='${id(611)}'));`),
      ).toEqual(["english", "english"]);
    });

    it("validates request shapes, Unicode lengths and noninterpolated resource names", async () => {
      for (const patch of [
        { language: "" },
        { language: "😀".repeat(65) },
        { language: null },
        { resource: null },
        { requestId: "invalid" },
        { actorId: id(501) },
        { scope: { kind: "personal", ownerUserId: id(501) } },
        { scope: { kind: "budget", budgetId: "invalid" } },
      ])
        expect(
          await run(
            `${refuse(`PERFORM eb_private.fn_search_reindex_request(${json({ ...request(), ...patch })})`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
          ),
        ).toBe(true);
      for (const resource of ["users", "recipes; SELECT 1", "user_themes"])
        expect(
          await run(
            `${refuse(`PERFORM eb_private.fn_search_reindex_request(${json({ ...request(), resource })})`, "42501", "EB_DENIED")} SELECT to_jsonb(count(*)=0) FROM public.jobs;`,
          ),
        ).toBe(true);
      for (const language of ["😀".repeat(64), "中文", "public.english"])
        expect(
          searchReindexReceiptSchema.parse(
            await run(
              `${enqueue(request("recipes", id(800), language))} SELECT current_setting('synthetic.receipt')::jsonb;`,
            ),
          ).language,
        ).toBe("simple");
    });

    it("bounds batch parameters and refuses missing, queued, expired or replaced claims", async () => {
      for (const args of [
        "NULL,NULL,NULL,NULL",
        `'${id(800)}','${id(700)}',0,1`,
        `'${id(800)}','${id(700)}',9007199254740992,1`,
        `'${id(800)}','${id(700)}',1,0`,
        `'${id(800)}','${id(700)}',1,201`,
      ])
        expect(
          await run(
            `${refuse(`PERFORM eb_private.fn_search_reindex_batch(${args})`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(true);`,
          ),
        ).toBe(true);
      for (const setup of [
        "",
        `${claim} UPDATE public.jobs SET heartbeat_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute';`,
        `${claim} UPDATE public.jobs SET fence=2;`,
        `${claim} UPDATE public.jobs SET lease_token='${id(701)}';`,
      ])
        expect(
          searchReindexResultSchema.parse(
            await run(`${enqueue()} ${setup} SELECT ${batch()};`),
          ),
        ).toEqual({ state: "lease-lost" });
      expect(
        await run(
          `SELECT eb_private.fn_search_reindex_batch('${id(999)}','${id(700)}',1,1);`,
        ),
      ).toEqual({ state: "lease-lost" });
    });

    it("checks cancellation, current owner authority and the exact generation before every batch", async () => {
      for (const [setup, state] of [
        [
          "UPDATE public.jobs SET cancel_requested_at=clock_timestamp();",
          "cancelled",
        ],
        [
          `DELETE FROM public.budget_access WHERE user_id='${owner}';`,
          "denied",
        ],
        [
          `DELETE FROM public.instance_members WHERE user_id='${owner}';`,
          "denied",
        ],
        [
          "UPDATE eb_private.search_reindex_targets SET generation=2;",
          "superseded",
        ],
        [
          "UPDATE eb_private.search_reindex_targets SET language='english';",
          "superseded",
        ],
        ["DELETE FROM eb_private.search_reindex_targets;", "superseded"],
      ]) {
        expect(
          await run(
            `${enqueue()} ${claim} ${setup} SELECT jsonb_build_array(${batch()},(SELECT progress_done FROM public.jobs),(SELECT search_language FROM public.recipes));`,
          ),
        ).toEqual([{ state }, 0, "english"]);
      }
    });

    it("rejects malformed immutable job parameters and rolls back overflow", async () => {
      for (const setup of [
        "UPDATE public.jobs SET kind='unrelated';",
        "UPDATE public.jobs SET parameters='{}';",
        "UPDATE public.jobs SET parameters='{}'::jsonb || jsonb_build_object('resource','recipes','language','es');",
        "UPDATE public.jobs SET input_revision=0;",
      ])
        expect(
          await run(
            `${enqueue()} ${claim} ${setup} ${refuse(`PERFORM ${batch()}`, "22023", "EB_INVALID_INPUT")} SELECT to_jsonb(search_language='english') FROM public.recipes;`,
          ),
        ).toBe(true);
      for (const field of ["progress_done", "version"])
        expect(
          await run(`${enqueue()} ${claim} UPDATE public.jobs SET ${field}=9007199254740991;
        DO $assert$ BEGIN BEGIN PERFORM ${batch()}; EXCEPTION WHEN check_violation THEN RETURN; END; RAISE EXCEPTION 'Expected safe integer overflow'; END $assert$;
        SELECT jsonb_build_array((SELECT search_language FROM public.recipes),(SELECT after_id FROM eb_private.search_reindex_targets));`),
        ).toEqual(["english", null]);
    });

    for (const table of ["recipes", "jobs"]) {
      it(`rolls back documents, cursor and progress when the lease expires during ${table} writes`, async () => {
        expect(
          await run(`${enqueue()} ${claim}
        CREATE FUNCTION eb_fixture.delay_search_write() RETURNS trigger LANGUAGE plpgsql AS $delay$ BEGIN PERFORM pg_sleep(0.2); RETURN NEW; END $delay$;
        CREATE TRIGGER synthetic_delay BEFORE UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION eb_fixture.delay_search_write();
        ${table === "jobs" ? "ALTER TABLE public.jobs DISABLE TRIGGER synthetic_delay;" : ""}
        UPDATE public.jobs SET lease_expires_at=clock_timestamp()+interval '0.1 seconds' WHERE id=${job};
        ${table === "jobs" ? "ALTER TABLE public.jobs ENABLE TRIGGER synthetic_delay;" : ""}
        SELECT set_config('synthetic.result',${batch()}::text,true);
        SELECT jsonb_build_array(current_setting('synthetic.result')::jsonb,(SELECT search_language FROM public.recipes),
          (SELECT jsonb_build_array(after_id,completed) FROM eb_private.search_reindex_targets),(SELECT progress_done FROM public.jobs));`),
        ).toEqual([{ state: "lease-lost" }, "english", [null, false], 0]);
      });
    }

    it("rolls back document and cursor changes when the final progress write fails", async () => {
      expect(
        await run(`${enqueue()} ${claim}
      CREATE FUNCTION eb_fixture.fail_search_progress() RETURNS trigger LANGUAGE plpgsql AS $fail$ BEGIN RAISE EXCEPTION 'Synthetic progress failure' USING ERRCODE='P0001'; END $fail$;
      CREATE TRIGGER synthetic_fail BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION eb_fixture.fail_search_progress();
      ${refuse(`PERFORM ${batch()}`, "P0001", "Synthetic progress failure")}
      SELECT jsonb_build_array((SELECT search_language FROM public.recipes),(SELECT after_id FROM eb_private.search_reindex_targets),(SELECT progress_done FROM public.jobs));`),
      ).toEqual(["english", null, 0]);
    });

    it("has no client or service entry point to private maintenance or progress", async () => {
      const routines = [
        "eb_private.fn_search_scope_allowed(uuid,text,uuid,text)",
        "eb_private.fn_search_reindex_request(jsonb)",
        "eb_private.fn_search_target_language()",
        "eb_private.fn_search_reindex_batch(uuid,uuid,bigint,integer)",
      ];
      for (const role of [
        "anon",
        "authenticated",
        "service_role",
        ...(mode === "local" ? ["eb_local_app"] : []),
      ])
        expect(
          await sql(
            `SELECT bool_and(NOT has_function_privilege('${role}',name,'EXECUTE')) FROM unnest(ARRAY[${routines.map((r) => `'${r}'`).join(",")}]) name;`,
          ),
        ).toBe("t");
      expect(
        await sql(
          `SELECT relrowsecurity FROM pg_class WHERE oid='eb_private.search_reindex_targets'::regclass;`,
        ),
      ).toBe("t");
    });

    if (mode === "hosted") {
      it("allows current co-owners but denies viewers, editors, unrelated administrators and unapproved users", async () => {
        for (const actor of [502, 503, 504, 505])
          expect(
            await run(
              `${claims(actor)} ${refuse(`PERFORM eb_private.fn_search_reindex_request(${json(request())})`, "42501", "EB_DENIED")} SELECT to_jsonb(true);`,
            ),
          ).toBe(true);
        expect(
          searchReindexReceiptSchema.parse(
            await run(
              `${claims(501)} ${enqueue()} SELECT current_setting('synthetic.receipt')::jsonb;`,
            ),
          ).generation,
        ).toBe(1);
        expect(
          await run(
            `${enqueue()} ${claim} UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${owner}'; SELECT ${batch()};`,
          ),
        ).toEqual({ state: "denied" });
        expect(
          await run(
            `${enqueue()} ${claim} UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${owner}'; SELECT ${batch()};`,
          ),
        ).toEqual({ state: "denied" });
        expect(
          await run(
            `DELETE FROM auth.sessions WHERE user_id='${owner}'; ${refuse(`PERFORM eb_private.fn_search_reindex_request(${json(request())})`, "42501", "EB_UNAUTHENTICATED")} SELECT to_jsonb(true);`,
          ),
        ).toBe(true);
      });
    }

    for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
      it(`fences a worker against ownership revocation at ${isolation}`, async () => {
        const raceId = isolation === "READ COMMITTED" ? 860 : 861;
        await sql(
          `BEGIN; ${claims()} ${enqueue(request("recipes", id(raceId)))} ${claim} COMMIT;`,
        );
        const loadJob = `SELECT set_config('synthetic.receipt',jsonb_build_object('jobId',id)::text,true) FROM public.jobs WHERE idempotency_key='${id(raceId)}';`;
        const outputs = await synchronizedSql(database, isolation, [
          {
            prepare: "",
            run: `${loadJob} CREATE FUNCTION pg_temp.worker_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN RETURN ${batch(200)}->>'state'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.worker_race()`,
          },
          {
            prepare: "",
            run: `CREATE FUNCTION pg_temp.revoke_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN DELETE FROM public.budget_access WHERE user_id='${owner}' AND budget_id='${budget}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.revoke_race()`,
          },
        ]);
        expect(["complete", "denied", "stale-snapshot"]).toContain(outputs[0]);
        expect(["revoked", "stale-snapshot"]).toContain(outputs[1]);
        expect(outputs.some((value) => value !== "stale-snapshot")).toBe(true);
        if (isolation === "READ COMMITTED") expect(outputs[1]).toBe("revoked");
        expect(
          parse(
            await sql(
              `BEGIN; DELETE FROM public.budget_access WHERE user_id='${owner}' AND budget_id='${budget}'; ${loadJob} SELECT ${batch(200)}; COMMIT;`,
            ),
          ),
        ).toEqual({ state: "denied" });
        await sql(
          `BEGIN; INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${budget}','${owner}','owner'); DELETE FROM eb_private.search_reindex_targets; DELETE FROM public.jobs; UPDATE public.recipes SET search_language='english'; COMMIT;`,
        );
      });

      it(`prevents superseded workers from overwriting a new generation at ${isolation}`, async () => {
        const raceId = isolation === "READ COMMITTED" ? 870 : 872;
        await sql(
          `BEGIN; ${claims()} ${enqueue(request("recipes", id(raceId)))} ${claim} COMMIT;`,
        );
        const loadJob = `SELECT set_config('synthetic.receipt',jsonb_build_object('jobId',id)::text,true) FROM public.jobs WHERE idempotency_key='${id(raceId)}';`;
        const next = request("recipes", id(raceId + 1), "en");
        const outputs = await synchronizedSql(database, isolation, [
          {
            prepare: "",
            run: `${loadJob} CREATE FUNCTION pg_temp.worker_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN RETURN ${batch(200)}->>'state'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.worker_race()`,
          },
          {
            prepare: claims(500, false),
            run: `CREATE FUNCTION pg_temp.generation_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN PERFORM eb_private.fn_search_reindex_request(${json(next)}); RETURN 'queued'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.generation_race()`,
          },
        ]);
        expect(["complete", "superseded", "stale-snapshot"]).toContain(
          outputs[0],
        );
        expect(["queued", "stale-snapshot"]).toContain(outputs[1]);
        if (isolation === "READ COMMITTED") expect(outputs[1]).toBe("queued");
        expect(
          parse(
            await sql(
              `BEGIN; ${claims()} ${enqueue(next)} ${claim} SELECT ${batch(200)}; ${loadJob} SELECT ${batch()}; COMMIT;`,
            ),
          ),
        ).toEqual({ state: "superseded" });
        expect(
          await sql(
            "SELECT bool_and(search_language='english') FROM public.recipes;",
          ),
        ).toBe("t");
        await sql(
          "BEGIN; DELETE FROM eb_private.search_reindex_targets; DELETE FROM public.jobs; COMMIT;",
        );
      });

      it(`serializes a dictionary request and a content write at ${isolation}`, async () => {
        const raceId = isolation === "READ COMMITTED" ? 850 : 851;
        const outcome = (operation: string) =>
          `CREATE FUNCTION pg_temp.search_race() RETURNS text LANGUAGE plpgsql AS $race$ BEGIN ${operation}; RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $race$; SELECT pg_temp.search_race()`;
        const outputs = await synchronizedSql(database, isolation, [
          {
            prepare: claims(500, false),
            run: outcome(
              `PERFORM eb_private.fn_search_reindex_request(${json(request("recipes", id(raceId)))})`,
            ),
          },
          {
            prepare: "",
            run: outcome(
              `INSERT INTO public.recipes(id,budget_id,title,search_language) VALUES ('${id(raceId)}','${budget}','Gatos pequeños','english')`,
            ),
          },
        ]);
        expect(
          outputs.every((value) =>
            ["committed", "stale-snapshot"].includes(value),
          ),
        ).toBe(true);
        expect(
          outputs.filter((value) => value === "committed").length,
        ).toBeGreaterThanOrEqual(1);
        if (isolation === "READ COMMITTED")
          expect(outputs).toEqual(["committed", "committed"]);
        // Retry a rejected snapshot with the original request ID, then finish the job.
        expect(
          await sql(`BEGIN; ${claims()} ${enqueue(request("recipes", id(raceId)))} ${claim}
        INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(raceId)}','${budget}','Gatos pequeños') ON CONFLICT DO NOTHING;
        SELECT ${batch(200)}; COMMIT;
        SELECT bool_and(search_language='spanish') FROM public.recipes;`),
        ).toMatch(/t$/);
        await sql(
          `BEGIN; DELETE FROM public.recipes WHERE id='${id(raceId)}'; DELETE FROM eb_private.search_reindex_targets; DELETE FROM public.jobs; UPDATE public.recipes SET search_language='english'; COMMIT;`,
        );
      });
    }
  },
);
