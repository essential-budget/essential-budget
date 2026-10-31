import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  changeReadResultSchema,
  changePruneResultSchema,
} from "../../packages/core/src/change-cursor.js";

const prune = "public.fn_changes_prune('{}')";
const remember = (key: string, expression: string) =>
  `SELECT set_config('synthetic.${key}',(${expression})::text,true);`;
const saved = (key: string) => `current_setting('synthetic.${key}')::jsonb`;
const refuse = (
  expression: string,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM ${expression}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact change cursor refusal'; END $assert$;`;
const parse = (value: string): unknown =>
  JSON.parse(value.split("\n").at(-1) ?? "");

describe.each(["local", "hosted"] as const)(
  "%s acknowledged retention and authorized cursors",
  (mode) => {
    let database: DisposableDatabase;
    let actor: string;
    let instance: string;
    const role = mode === "hosted" ? "authenticated" : "eb_local_app";
    const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
    const claims = () =>
      `SELECT set_config('request.jwt.claims',${json({ sub: actor, role: "authenticated", session_id: id(9800) })}::text,true);`;
    const run = (body: string) =>
      sql(`BEGIN; ${claims()} ${body} ROLLBACK;`).then(parse);
    const read = (afterRevision = 0, kind = "personal", target = actor) =>
      `public.fn_changes_read(${json({ scope: { kind, id: target }, afterRevision })})`;
    const seed = (revision = 1, count = 1, kind = "budget", target = actor) => `
    INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal','${target}',${revision})
      ON CONFLICT(kind,id) DO UPDATE SET revision=greatest(scope_revisions.revision,EXCLUDED.revision);
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation)
      SELECT 'personal','${target}',${revision},n,'${kind}',gen_random_uuid(),1,'delete' FROM generate_series(1,${count}) n;
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision,delivered_at) VALUES('personal','${target}',${revision},clock_timestamp()-interval '8 days');`;
    const state =
      () => `jsonb_build_array((SELECT minimum_retained_revision FROM public.scope_revisions WHERE kind='personal' AND id='${actor}'),
    (SELECT count(*) FROM public.scope_changes WHERE scope_id='${actor}'),(SELECT count(*) FROM public.change_delivery WHERE scope_id='${actor}'))`;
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
      await sql(`INSERT INTO auth.users(id) VALUES('${actor}'),('${id(501)}');
      INSERT INTO public.users(id) VALUES('${actor}'),('${id(501)}') ON CONFLICT DO NOTHING;
      INSERT INTO auth.sessions(id,user_id) VALUES('${id(9800)}','${actor}');
      ${mode === "hosted" ? `SELECT public.fn_provision_first_owner('${actor}');` : ""}
      INSERT INTO public.instance_members(user_id,role) VALUES('${id(501)}','administrator');
      INSERT INTO public.budgets(id,name,currency) VALUES('${id(700)}','Synthetic cursor budget','USD');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(700)}','${actor}','view');`);
      instance = await sql("SELECT instance_id FROM eb_private.identity_state");
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    it("returns an empty currently authorized window without requiring an existing scope row", async () => {
      const result = changeReadResultSchema.parse(
        await run(
          `SET LOCAL ROLE ${role}; SELECT ${read(0, "budget", id(700))};`,
        ),
      );
      expect(result).toEqual({
        state: "changes",
        scope: { kind: "budget", id: id(700) },
        afterRevision: 0,
        scopeRevision: 0,
        minimumRetainedRevision: 0,
        changes: [],
      });
    });
    it("returns ordered identifier-only deltas including tombstones and integral decimal cursors", async () => {
      const result = changeReadResultSchema.parse(
        await run(
          `${seed(1, 2)} ${seed(2)} SET LOCAL ROLE ${role}; SELECT ${read().replace('"afterRevision":0', '"afterRevision":0.0')};`,
        ),
      );
      expect(result.state).toBe("changes");
      if (result.state !== "changes")
        throw new Error("Expected complete window");
      expect(result.changes.map((hint) => hint.scopeRevision)).toEqual([
        1, 1, 2,
      ]);
      expect(result.changes.every((hint) => hint.operation === "delete")).toBe(
        true,
      );
      expect(JSON.stringify(result)).not.toContain("delivered_at");
      expect(JSON.stringify(result)).not.toContain("claim");
    });
    it.each([
      [200, "budget", "changes"],
      [201, "budget", "queue-overflow"],
      [1, "future-kind", "unknown-protocol"],
      [0, "budget", "revision-gap"],
    ])("handles a %s-hint %s window with %s", async (count, kind, expected) => {
      const result = changeReadResultSchema.parse(
        await run(
          `${seed(1, Number(count), String(kind))} SET LOCAL ROLE ${role}; SELECT ${read()};`,
        ),
      );
      expect(result.state === "changes" ? result.state : result.reason).toBe(
        expected,
      );
    });
    it("requests full resync for old, future and incomplete revision windows", async () => {
      for (const [after, floor, reason] of [
        [0, 1, "history-pruned"],
        [3, 0, "revision-ahead"],
        [0, 0, "revision-gap"],
      ] as const) {
        const result = changeReadResultSchema.parse(
          await run(
            `${seed(2)} UPDATE public.scope_revisions SET minimum_retained_revision=${floor} WHERE kind='personal' AND id='${actor}'; SET LOCAL ROLE ${role}; SELECT ${read(after)};`,
          ),
        );
        expect(result).toMatchObject({ state: "resync", reason });
      }
    });
    it("requires personal ownership and does not give administrators unrelated budget access", async () => {
      await run(`SET LOCAL ROLE ${role}; ${refuse(read(0, "personal", id(501)), "42501", "EB_DENIED")}
      ${refuse(read(0, "budget", id(701)), "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
    });
    it("requires current budget access and actual instance administration", async () => {
      expect(
        changeReadResultSchema.parse(
          await run(
            `SET LOCAL ROLE ${role}; SELECT ${read(0, "instance", instance)};`,
          ),
        ).state,
      ).toBe("changes");
      await run(`DELETE FROM public.budget_access WHERE user_id='${actor}'; UPDATE public.instance_members SET role='member' WHERE user_id='${actor}'; SET LOCAL ROLE ${role};
      ${refuse(read(0, "budget", id(700)), "42501", "EB_DENIED")} ${refuse(read(0, "instance", instance), "42501", "EB_DENIED")} SELECT to_jsonb(true);`);
      await run(
        `SET LOCAL ROLE ${role}; ${refuse(read(0, "instance", id(999)), "42501", "EB_DENIED")} SELECT to_jsonb(true);`,
      );
    });
    it("rejects unavailable and nonmember identities before exposing revisions", async () => {
      for (const [setup, message] of [
        [
          mode === "local"
            ? "UPDATE eb_private.identity_state SET local_user_id=NULL"
            : `UPDATE public.users SET disabled_at=now() WHERE id='${actor}'`,
          "EB_UNAUTHENTICATED",
        ],
        [
          `DELETE FROM public.instance_members WHERE user_id='${actor}'`,
          "EB_MEMBERSHIP_REQUIRED",
        ],
      ])
        await run(
          `${setup}; SET LOCAL ROLE ${role}; ${refuse(read(), "42501", String(message))} SELECT to_jsonb(true);`,
        );
    });
    it("validates strict read and maintenance inputs", async () => {
      for (const request of [
        null,
        [],
        {},
        { scope: { kind: "personal", id: actor }, afterRevision: -1 },
        {
          scope: { kind: "personal", id: actor },
          afterRevision: 0,
          actorId: actor,
        },
        { scope: { kind: "invalid", id: actor }, afterRevision: 0 },
        { scope: { kind: "personal", id: "bad" }, afterRevision: 0 },
      ])
        await run(
          `${refuse(`public.fn_changes_read(${json(request)})`)} SELECT to_jsonb(true);`,
        );
      for (const request of [null, [], { limit: 9999 }, { before: "tomorrow" }])
        await run(
          `${refuse(`public.fn_changes_prune(${json(request)})`)} SELECT to_jsonb(true);`,
        );
    });
    it("prunes only acknowledged old prefixes and leaves receipts intact", async () => {
      const result = await run(`${seed()} ${seed(2)} ${seed(3)}
      UPDATE public.change_delivery SET delivered_at=NULL WHERE revision=2;
      INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
        VALUES('${actor}','${id(900)}','personal','${actor}','synthetic',repeat('0',64),'{}',1);
      ${remember("pruned", prune)} SELECT jsonb_build_array(${saved("pruned")},${state()},(SELECT count(*) FROM public.mutation_receipts),${read()},${read(1)});`);
      expect(result).toMatchObject([
        { revisions: 1, changes: 1 },
        [1, 2, 2],
        1,
        { state: "resync", reason: "history-pruned" },
        { state: "changes", afterRevision: 1, scopeRevision: 3 },
      ]);
    });
    it.each(["pending", "recent", "leased"])(
      "does not cross an oldest %s revision",
      async (kind) => {
        const patch =
          kind === "recent"
            ? "delivered_at=clock_timestamp()-interval '6 days'"
            : kind === "pending"
              ? "delivered_at=NULL"
              : "delivered_at=NULL,claim_token=gen_random_uuid(),claim_fence=1,lease_expires_at=clock_timestamp()+interval '1 hour'";
        expect(
          await run(
            `${seed()} ${seed(2)} UPDATE public.change_delivery SET ${patch} WHERE revision=1; ${remember("pruned", prune)} SELECT jsonb_build_array(${saved("pruned")},${state()});`,
          ),
        ).toEqual([{ revisions: 0, changes: 0 }, [0, 2, 2]]);
      },
    );
    it("bounds large revisions, advances the floor atomically and resumes the partial cleanup", async () => {
      expect(
        await run(`${seed(1, 1001)} ${seed(2)} ${remember("first", prune)} ${remember("firstState", state())} ${remember("read", read())}
      ${remember("second", prune)} SELECT jsonb_build_array(${saved("first")},${saved("firstState")},${saved("read")},${saved("second")},${state()},${read(2)});`),
      ).toMatchObject([
        { revisions: 0, changes: 1000 },
        [1, 2, 2],
        { state: "resync", reason: "history-pruned" },
        { revisions: 2, changes: 2 },
        [2, 0, 0],
        { state: "changes", changes: [] },
      ]);
    });
    it("bounds zero-row revisions independently of the change-row limit", async () => {
      const revisions = Array.from({ length: 101 }, (_, i) =>
        seed(i + 1, 0),
      ).join("\n");
      expect(
        await run(
          `${revisions} ${remember("first", prune)} ${remember("firstState", state())} ${remember("second", prune)} SELECT jsonb_build_array(${saved("first")},${saved("firstState")},${saved("second")},${state()});`,
        ),
      ).toEqual([
        { revisions: 100, changes: 0 },
        [100, 0, 1],
        { revisions: 1, changes: 0 },
        [101, 0, 0],
      ]);
    });
    it("rolls back the cursor floor and every deletion after a persistence failure", async () => {
      expect(
        await run(`${seed()} ${seed(2)} CREATE FUNCTION pg_temp.fail_cleanup() RETURNS trigger LANGUAGE plpgsql AS $trigger$ BEGIN IF OLD.revision=2 THEN RAISE EXCEPTION 'Synthetic prune failure'; END IF; RETURN OLD; END $trigger$;
      CREATE TRIGGER synthetic_failure BEFORE DELETE ON public.scope_changes FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_cleanup();
      ${refuse(prune, "P0001", "Synthetic prune failure")} SELECT ${state()};`),
      ).toEqual([0, 2, 2]);
    });
    it("skips a blocked scope so another eligible scope can progress", async () => {
      expect(
        await run(`${seed()} ${seed(1, 1, "budget", id(888))} UPDATE public.change_delivery SET delivered_at=NULL WHERE scope_id='${actor}';
      ${remember("pruned", prune)} SELECT jsonb_build_array(${saved("pruned")},${state()},(SELECT minimum_retained_revision FROM public.scope_revisions WHERE id='${id(888)}'));`),
      ).toEqual([{ revisions: 1, changes: 1 }, [0, 1, 1], 1]);
    });
    it("restricts maintenance to service execution and hardens both routines", async () => {
      const value = parse(
        await sql(`SELECT jsonb_build_array(
      has_function_privilege('${role}','public.fn_changes_read(jsonb)','execute'),
      has_function_privilege('${role}','public.fn_changes_prune(jsonb)','execute'),
      has_function_privilege('anon','public.fn_changes_read(jsonb)','execute'),
      has_function_privilege('service_role','public.fn_changes_read(jsonb)','execute'),
      has_function_privilege('service_role','public.fn_changes_prune(jsonb)','execute'),
      (SELECT bool_and(prosecdef AND proconfig=ARRAY['search_path=pg_catalog']) FROM pg_proc WHERE oid IN ('public.fn_changes_read(jsonb)'::regprocedure,'public.fn_changes_prune(jsonb)'::regprocedure)));`),
      );
      expect(value).toEqual([
        true,
        false,
        false,
        false,
        mode === "hosted",
        true,
      ]);
    });
    it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
      "keeps overlapping cleanup bounded and recoverable under %s",
      async (isolation) => {
        const target = id(8800);
        await sql(seed(1, 1001, "budget", target));
        try {
          const results = await synchronizedSql(
            database,
            isolation,
            Array.from({ length: 2 }, () => ({
              prepare: "",
              run: `DO $worker$ BEGIN BEGIN PERFORM set_config('synthetic.result',(${prune})::text,true); EXCEPTION WHEN serialization_failure THEN PERFORM set_config('synthetic.result','null',true); END; END $worker$; SELECT current_setting('synthetic.result')`,
            })),
          );
          for (const result of results) {
            const value: unknown = JSON.parse(result);
            if (value !== null) changePruneResultSchema.parse(value);
          }
          // A stale repeatable-read contender may abort. One fresh invocation can
          // finish the remaining row; no successful call exceeds either bound.
          changePruneResultSchema.parse(parse(await sql(`SELECT ${prune};`)));
          expect(
            parse(
              await sql(
                `SELECT jsonb_build_array((SELECT minimum_retained_revision FROM public.scope_revisions WHERE id='${target}'),(SELECT count(*) FROM public.scope_changes WHERE scope_id='${target}'),(SELECT count(*) FROM public.change_delivery WHERE scope_id='${target}'));`,
              ),
            ),
          ).toEqual([1, 0, 0]);
        } finally {
          await sql(
            `DELETE FROM public.scope_changes WHERE scope_id='${target}'; DELETE FROM public.change_delivery WHERE scope_id='${target}'; DELETE FROM public.scope_revisions WHERE id='${target}';`,
          );
        }
      },
    );
  },
);
