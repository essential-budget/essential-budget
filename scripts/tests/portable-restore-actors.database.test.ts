import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";
const actor = id(1),
  archiveActor = id(9100);
const actorRow = {
  id: archiveActor,
  budget_id: budget,
  source_budget_id: budget,
  source_actor_id: actor,
};
const rows = { account: [{ ...account, last_modified_by: actor }] };
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const map = `eb_private.fn_portable_restore_actor_map(${target})`;
const key = (source = actor, owner = target) =>
  `eb_private.fn_portable_restore_actor_key(${owner},'${source}')`;
const empty = "SELECT count(*) FROM eb_private.portable_restore_actor_ids;";
const transaction = {
  id: id(9801),
  budget_id: budget,
  flow_id: null,
  schedule_id: id(9802),
  live_schedule_id: null,
  position: "1",
  date: "2024-02-29",
  amount: "123",
  description: null,
  source: "manual",
  source_identity: null,
  receipt_id: null,
  history_id: null,
  balance_state: "inert",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const historyMap = `eb_private.fn_portable_restore_history_map(${target})`;
const forcedId = `CREATE OR REPLACE FUNCTION public.fn_uuid_v7() RETURNS uuid LANGUAGE sql AS $forced$ SELECT current_setting('synthetic.collision')::uuid $forced$;`;
describe("private raw actor restore bindings", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("keeps the current-login UUID inert and returns exactly the same binding on replay", async () => {
    expect(
      await last(`${stage(rows)}${prepare}SELECT ${map};SELECT set_config('synthetic.actor',${key()}::text,true);
   SELECT ${map};SELECT ${key()}::text=current_setting('synthetic.actor'),${key()}<>'${actor}'::uuid,
    (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.budget_attributions);`),
    ).toBe("t|t|6|4|0");
  });
  it("deduplicates actor/subject references within the source budget without changing source payloads", async () => {
    const audit = {
      id: id(9101),
      budget_id: budget,
      actor_id: actor,
      subject_id: actor,
      actor_attribution_id: null,
      subject_attribution_id: null,
      action: "grant",
      previous_role: null,
      next_role: "view",
      created_at: account.created_at,
    };
    expect(
      await last(`${stage({ ...rows, "access-history": [audit] })}${prepare}SELECT ${map};
   SELECT (SELECT count(*) FROM eb_private.portable_restore_actor_ids),
    (SELECT payload->>'actor_id'='${actor}' AND payload->>'subject_id'='${actor}' FROM eb_private.portable_restore_rows WHERE entity='access-history');`),
    ).toBe("1|t");
  });
  it("reuses only an explicitly selected attribution with the exact original namespace", async () => {
    expect(
      await last(`${stage({ ...rows, attribution: [actorRow] })}${prepare}SELECT ${map};
   SELECT ${key()}::text=eb_private.fn_portable_restore_key(${target},'attribution',${json([archiveActor])})->>0,
    (SELECT bool_and(source_row) FROM eb_private.portable_restore_actor_ids);`),
    ).toBe("t|t");
    expect(
      await last(`${stage({ ...rows, attribution: [{ ...actorRow, source_budget_id: id(9999) }] })}${prepare}SELECT ${map};
   SELECT ${key()}::text<>eb_private.fn_portable_restore_key(${target},'attribution',${json([archiveActor])})->>0,
    (SELECT bool_and(NOT source_row) FROM eb_private.portable_restore_actor_ids);`),
    ).toBe("t|t");
  });
  it("keeps equal actor UUIDs in different selected source budgets separate", async () => {
    expect(
      await last(`${stage(rows)}SELECT set_config('synthetic.first',${target}::text,true);
   ${stage({ account: [{ ...rows.account[0]!, budget_id: id(21) }] }, false, id(9102), id(21))}
   SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.first')::uuid]);SELECT ${map};
   SELECT ${key()}<>${key(actor, "current_setting('synthetic.first')::uuid")},(SELECT count(*) FROM eb_private.portable_restore_actor_ids);`),
    ).toBe("t|2");
  });
  it("does not invent actors for absent original attribution", async () => {
    expect(
      await last(
        `${stage({ account: [{ ...account, last_modified_by: null }] })}${prepare}SELECT ${map}->>'actors';`,
      ),
    ).toBe("0");
  });
  it("refuses incomplete mappings and live-user fallback, and authorizes each read", async () => {
    expect(
      await last(`${stage(rows)}${invalid(map)}${prepare}${invalid(key())}SELECT ${map};
   ${invalid(key(id(2)))}${auth(2)}${refuse(`PERFORM ${key()}`, "42501", "EB_DENIED")}${auth()}
   UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
   ${refuse(`PERFORM ${key()}`, "55000", "EB_RECOVERY_FAILED")}SELECT eb_private.fn_portable_restore_purge(${target},true);${empty}`),
    ).toBe("0");
  });
  it("rolls back actor allocation and late lease changes together", async () => {
    expect(
      await last(`${stage(rows)}${prepare}
   CREATE FUNCTION pg_temp.expire_actor_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
    UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
   CREATE TRIGGER synthetic_actor_expiry AFTER INSERT ON eb_private.portable_restore_actor_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_actor_mapping();
   ${refuse(`PERFORM ${map}`, "55000", "EB_RECOVERY_FAILED")}${empty}`),
    ).toBe("0");
  });
  it("refuses a forced source-identity collision instead of binding it to the login", async () => {
    expect(
      await last(`${stage(rows)}${prepare}
   CREATE OR REPLACE FUNCTION public.fn_uuid_v7() RETURNS uuid LANGUAGE sql AS $fixed$ SELECT '${actor}'::uuid $fixed$;
   ${refuse(`PERFORM ${map}`, "40001", "EB_CONFLICT")}${empty}`),
    ).toBe("0");
  });
  it.each(["live", "staged", "historical"])(
    "refuses a forced %s identity collision with atomic rollback",
    async (kind) => {
      const collision =
        kind === "live"
          ? `INSERT INTO public.budget_attributions(id,budget_id,source_budget_id,source_actor_id) VALUES('${archiveActor}','${budget}','${budget}','${actor}');SELECT set_config('synthetic.collision','${archiveActor}',true);`
          : kind === "staged"
            ? `SELECT set_config('synthetic.collision',(SELECT destination_id::text FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='account'),true);`
            : `SELECT ${historyMap};SELECT set_config('synthetic.collision',(SELECT destination_id::text FROM eb_private.portable_restore_historical_ids WHERE stage_id=${target}),true);`;
      expect(
        await last(`${stage({ ...rows, transaction: [transaction] })}${prepare}${collision}${forcedId}
      ${refuse(`PERFORM ${map}`, "40001", "EB_CONFLICT")}${empty}`),
      ).toBe("0");
    },
  );

  it("refuses a historical allocation that aliases an earlier actor binding", async () => {
    expect(
      await last(`${stage({ ...rows, transaction: [transaction] })}${prepare}SELECT ${map};
      SELECT set_config('synthetic.collision',${key()}::text,true);${forcedId}
      ${refuse(`PERFORM ${historyMap}`, "40001", "EB_CONFLICT")}
      SELECT count(*) FROM eb_private.portable_restore_historical_ids;`),
    ).toBe("0");
  });

  it.each(["actor", "historical"])(
    "refuses a later resource allocation that aliases an earlier %s binding",
    async (kind) => {
      const table =
        kind === "actor"
          ? "portable_restore_actor_ids"
          : "portable_restore_historical_ids";
      const allocate = kind === "actor" ? map : historyMap;
      expect(
        await last(`${stage({ ...rows, transaction: [transaction] })}${prepare}SELECT ${allocate};
      SELECT set_config('synthetic.collision',(SELECT destination_id::text FROM eb_private.${table} WHERE stage_id=${target}),true);
      ${stage({ account: [account] }, false, id(9810))}
      CREATE FUNCTION pg_temp.force_resource_collision() RETURNS trigger LANGUAGE plpgsql AS $forced$
        BEGIN IF NEW.stage_id=${target} AND NEW.entity='account' THEN NEW.destination_id:=current_setting('synthetic.collision')::uuid;END IF;RETURN NEW;END $forced$;
      CREATE TRIGGER synthetic_resource_collision BEFORE UPDATE OF destination_id ON eb_private.portable_restore_rows
        FOR EACH ROW EXECUTE FUNCTION pg_temp.force_resource_collision();
      ${refuse(`PERFORM eb_private.fn_portable_restore_map(${target},ARRAY[${target}])`, "40001", "EB_CONFLICT")}
      SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND destination_id IS NOT NULL;`),
      ).toBe("0");
    },
  );

  it("keeps the actor table and mapping routines private with hardened invoker execution", async () => {
    expect(
      await database.sql(
        `SELECT relrowsecurity FROM pg_class WHERE oid='eb_private.portable_restore_actor_ids'::regclass`,
      ),
    ).toBe("t");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(
        await database.sql(
          `SELECT has_table_privilege('${role}','eb_private.portable_restore_actor_ids','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_function_privilege('${role}','eb_private.fn_portable_restore_actor_map(uuid)','EXECUTE'),has_function_privilege('${role}','eb_private.fn_portable_restore_actor_key(uuid,uuid)','EXECUTE')`,
        ),
      ).toBe("f|f|f");
    }
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_proc WHERE oid IN ('eb_private.fn_portable_restore_actor_map(uuid)'::regprocedure,'eb_private.fn_portable_restore_actor_key(uuid,uuid)'::regprocedure) AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']`,
      ),
    ).toBe("2");
  });

  it("counts actor mappings in the first bounded cleanup transaction", async () => {
    const accounts = Array.from({ length: 300 }, (_, n) => ({
      ...account,
      id: id(9200 + n),
      name: "Synthetic " + n,
      last_modified_by: id(9600 + n),
    }));
    expect(
      await last(`${stage({ account: accounts })}${prepare}SELECT ${map};
   DO $purge$ DECLARE r jsonb;BEGIN r:=eb_private.fn_portable_restore_purge(${target},false);
    IF r->>'removed'<>'256' OR (SELECT count(*) FROM eb_private.portable_restore_actor_ids)<>44 THEN RAISE EXCEPTION 'Synthetic actor purge bound failed';END IF;
    FOR n IN 1..10 LOOP r:=eb_private.fn_portable_restore_purge(${target},true);IF (r->>'removed')::integer>256 THEN RAISE EXCEPTION 'Synthetic actor purge bound failed';END IF;EXIT WHEN r->>'state'='absent';END LOOP;END $purge$;${empty}`),
    ).toBe("0");
  });
  it("serializes concurrent retries to identical actual inert actor IDs", async () => {
    const result = await database.sql(
      `BEGIN;${auth()}${stage(rows)}${prepare}SELECT ${target};COMMIT;`,
    );
    const owned = result.split("\n").at(-2)!;
    try {
      const results = await synchronizedSql(
        database,
        "READ COMMITTED",
        [1, 2].map(() => ({
          prepare: "",
          run: `${auth()}SELECT eb_private.fn_portable_restore_actor_map('${owned}');SELECT destination_id FROM eb_private.portable_restore_actor_ids WHERE stage_id='${owned}';`,
        })),
      );
      expect(results).toHaveLength(2);
      expect(results[0]).toBe(results[1]);
      expect(results[0]).not.toBe(actor);
    } finally {
      await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge('${owned}',false);COMMIT;`,
      );
    }
  });
});
