import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse, seed, remember } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  captureStage,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const schedule = id(5103),
  historicalAccount = id(5100),
  category = id(5101),
  flow = id(5102);
const source = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${historicalAccount}','${budget}','Synthetic historical account','checking',1000);
  INSERT INTO public.categories(id,budget_id,name,type) VALUES('${category}','${budget}','Synthetic historical category','expense');
  INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${flow}','${budget}','${historicalAccount}','${category}','Synthetic historical flow');
  INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${schedule}','${budget}','${flow}',123,'one-time','2024-02-29');
  INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot) VALUES
    ('${id(5104)}','${budget}','${flow}','${schedule}','${schedule}',1,'resolved','2024-02-29','2024-02-29','Synthetic history',-123,'${historicalAccount}','${category}',
      ${json({ id: historicalAccount, name: "Historical account", type: "checking", iconName: null })},
      ${json({ id: category, name: "Historical category", type: "expense", iconName: null, parent: null, paletteIndex: null })},
      ${json({ id: schedule, flowId: flow, amount: 123, timing: { kind: "one-time", oneTimeDate: "2024-02-29", endDate: null, startingPosition: 1 } })});
  INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${schedule}',1,'resolved','${id(5104)}');
  INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state,history_id) VALUES
    ('${id(5105)}','${budget}','${flow}','${schedule}','${schedule}',1,'2024-02-29',123,'manual','inert','${id(5104)}');
  INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position,history_id) VALUES('${id(5106)}','${budget}','JPY','${schedule}','${schedule}',1,'${id(5104)}');
  INSERT INTO public.receipt_postings(id,budget_id,receipt_id,flow_id,schedule_id,live_schedule_id,position,transaction_id,amount,state) VALUES
    ('${id(5107)}','${budget}','${id(5106)}','${flow}','${schedule}','${schedule}',1,'${id(5105)}',123,'inert');`;
const transaction = {
  id: id(5201),
  budget_id: budget,
  flow_id: null,
  schedule_id: id(5200),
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
const map = `eb_private.fn_portable_restore_history_map(${target})`;
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const key = (kind: string, sourceId: string, stageId = target) =>
  `eb_private.fn_portable_restore_history_key(${stageId},'${kind}','${sourceId}')`;
const empty = `SELECT count(*) FROM eb_private.portable_restore_historical_ids;`;

describe("private historical restore identities", () => {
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

  it("binds the four historical occurrence entities to the actual retained profile", async () => {
    expect(
      await database.sql(
        `SELECT string_agg(key,',' ORDER BY key) FROM jsonb_each(eb_private.fn_portable_row_profile()) WHERE value->'columns' ? 'live_schedule_id'`,
      ),
    ).toBe("history,receipt,receipt-posting,transaction");
  });

  it("reuses selected live resource IDs for actual captured historical references", async () => {
    expect(
      await last(`${seed}${source}${remember}${captureStage}${prepare}SELECT ${map};
      SELECT ${key("schedule", schedule)}::text=eb_private.fn_portable_restore_key(${target},'schedule',${json([schedule])})->>0,
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE live_source),
        (SELECT count(*) FROM public.schedules),
        (SELECT count(*) FROM eb_private.portable_restore_rows WHERE entity IN ('history','transaction','receipt','receipt-posting') AND payload->>'schedule_id'='${schedule}');`),
    ).toBe("t|4|1|4");
  });

  it("preserves one inert grouping after real live schedule deletion and exact retries", async () => {
    expect(
      await last(`${seed}${source}DELETE FROM public.schedules WHERE id='${schedule}';
      ${remember}${captureStage}${prepare}SELECT set_config('synthetic.first',${map}::text,true);
      SELECT set_config('synthetic.alias',${key("schedule", schedule)}::text,true);
      SELECT ${map}=current_setting('synthetic.first')::jsonb,
        ${key("schedule", schedule)}::text=current_setting('synthetic.alias'),${key("schedule", schedule)}<>'${schedule}'::uuid,
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source),
        (SELECT count(*) FROM public.schedules);`),
    ).toBe("t|t|t|1|0");
  });

  it("maps deleted account, category and flow snapshot identities without recreating resources", async () => {
    expect(
      await last(`${seed}${source}DELETE FROM public.flows WHERE id='${flow}';DELETE FROM public.accounts WHERE id='${historicalAccount}';DELETE FROM public.categories WHERE id='${category}';
      ${remember}${captureStage}${prepare}SELECT ${map};
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source),
        ${key("account", historicalAccount)}<>'${historicalAccount}'::uuid,${key("category", category)}<>'${category}'::uuid,${key("flow", flow)}<>'${flow}'::uuid,
        (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.categories),(SELECT count(*) FROM public.flows);`),
    ).toBe("4|t|t|t|0|0|0");
  });

  it("maps historical transfer accounts and category parents from validated native snapshots", async () => {
    expect(
      await last(`${seed}
      INSERT INTO public.history(id,budget_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,transfer_snapshot,schedule_snapshot) VALUES
        ('${id(5404)}','${budget}','${id(5403)}',1,'resolved','2024-02-29','2024-02-29','Synthetic old transfer',-123,
          ${json({ id: id(5400), name: "Old source", type: "checking", iconName: null })},
          ${json({ id: id(5405), name: "Old transfer", type: "transfer", iconName: null, parent: { id: id(5406), name: "Old parent", iconName: null }, paletteIndex: null })},
          ${json({ id: id(5401), name: "Old destination", type: "savings", iconName: null })},
          ${json({ id: id(5403), flowId: id(5402), amount: 123, timing: { kind: "one-time", oneTimeDate: "2024-02-29", endDate: null, startingPosition: 1 } })});
      ${remember}${captureStage}${prepare}SELECT ${map};
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source),
        ${key("account", id(5400))}<>${key("account", id(5401))},${key("category", id(5405))}<>${key("category", id(5406))};`),
    ).toBe("6|t|t");
  });

  it("keeps identical old schedule IDs distinct across explicitly selected source budgets", async () => {
    expect(
      await last(`${stage({ transaction: [transaction] })}SELECT set_config('synthetic.first',${target}::text,true);
      ${stage({ transaction: [{ ...transaction, budget_id: id(21) }] }, false, id(5300), id(21))}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.first')::uuid]);SELECT ${map};
      SELECT ${key("schedule", transaction.schedule_id)}<>${key("schedule", transaction.schedule_id, "current_setting('synthetic.first')::uuid")},
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source);`),
    ).toBe("t|2");
  });

  it("refuses unmapped, missing, foreign, expired and cancelled identity reads", async () => {
    expect(
      await last(`${stage({ transaction: [transaction] })}${invalid(map)}${prepare}
      ${invalid(key("schedule", transaction.schedule_id))}SELECT ${map};${invalid(key("schedule", id(9999)))}${invalid(key("user", id(1)))}
      ${auth(2)}${refuse(`PERFORM ${key("schedule", transaction.schedule_id)}`, "42501", "EB_DENIED")}
      ${auth()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
      ${refuse(`PERFORM ${key("schedule", transaction.schedule_id)}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT eb_private.fn_portable_restore_purge(${target},true);
      ${refuse(`PERFORM ${key("schedule", transaction.schedule_id)}`, "42501", "EB_DENIED")}${empty}`),
    ).toBe("0");
  });

  it("rolls back historical allocation on source or live destination collisions", async () => {
    for (const collision of [transaction.schedule_id, schedule]) {
      expect(
        await last(`${source}${stage({ transaction: [transaction] })}${prepare}
        CREATE OR REPLACE FUNCTION public.fn_uuid_v7() RETURNS uuid LANGUAGE sql AS $fixed$ SELECT '${collision}'::uuid $fixed$;
        ${refuse(`PERFORM ${map}`, "40001", "EB_CONFLICT")}${empty}`),
      ).toBe("0");
    }
  });

  it("rolls back aliases and lease mutations after late expiry", async () => {
    expect(
      await last(`${stage({ transaction: [transaction] })}${prepare}
      CREATE FUNCTION pg_temp.expire_history_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_history_expiry AFTER INSERT ON eb_private.portable_restore_historical_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_history_mapping();
      ${refuse(`PERFORM ${map}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),
        (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target});`),
    ).toBe("0|t");
  });

  it("counts historical mappings inside the existing 256-record purge bound", async () => {
    const rows = Array.from({ length: 300 }, (_, n) => ({
      ...transaction,
      id: id(6000 + n),
      schedule_id: id(7000 + n),
    }));
    expect(
      await last(`${stage({ transaction: rows })}${prepare}SELECT ${map};
      SELECT set_config('synthetic.purge',eb_private.fn_portable_restore_purge(${target},false)::text,true);
      DO $first$ BEGIN IF current_setting('synthetic.purge')::jsonb->>'removed'<>'256'
        OR current_setting('synthetic.purge')::jsonb->>'state'<>'discarding'
        OR (SELECT count(*) FROM eb_private.portable_restore_historical_ids)<>44 THEN
        RAISE EXCEPTION 'Synthetic first purge bound failed';END IF;END $first$;
      DO $drain$ DECLARE result jsonb;BEGIN FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_purge(${target},true);
        IF (result->>'removed')::integer>256 THEN RAISE EXCEPTION 'Synthetic purge bound failed';END IF;
        EXIT WHEN result->>'state'='absent';END LOOP;END $drain$;
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(*) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|0");
  });

  it("serializes concurrent historical allocation to identical actual IDs", async () => {
    const opened = await database.sql(
      `BEGIN;${auth()}${stage({ transaction: [transaction] })}${prepare}SELECT ${target};COMMIT;`,
    );
    const selected = opened.split("\n").at(-2)!;
    try {
      const results = await synchronizedSql(
        database,
        "READ COMMITTED",
        [1, 2].map(() => ({
          prepare: "",
          run: `${auth()}SELECT eb_private.fn_portable_restore_history_map('${selected}');SELECT destination_id FROM eb_private.portable_restore_historical_ids WHERE stage_id='${selected}';`,
        })),
      );
      expect(results).toHaveLength(2);
      expect(results[0]).toBe(results[1]);
      expect(results[0]).not.toBe(transaction.schedule_id);
    } finally {
      await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge('${selected}',false);COMMIT;`,
      );
    }
  });

  it("keeps historical identity storage and routines private and hardened", async () => {
    expect(
      await database.sql(
        `SELECT relrowsecurity FROM pg_class WHERE oid='eb_private.portable_restore_historical_ids'::regclass`,
      ),
    ).toBe("t");
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog']) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_restore_selection','fn_portable_restore_history_map','fn_portable_restore_history_key')`),
    ).toBe("3|t|t");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(
        await database.sql(
          `SELECT has_table_privilege('${role}','eb_private.portable_restore_historical_ids','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`,
        ),
      ).toBe("f");
      expect(
        await database.sql(`SELECT bool_or(has_function_privilege('${role}',p.oid,'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_restore_selection','fn_portable_restore_history_map','fn_portable_restore_history_key')`),
      ).toBe("f");
    }
  });
});
