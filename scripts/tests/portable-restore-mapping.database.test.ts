import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  refuse,
  seed,
  remember,
  imageSeed,
  image,
} from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  auth,
  begin,
  invalid,
  captureStage,
  runRestoreControl,
  settings,
  stage,
  target,
  theme,
} from "./portable-restore-fixture.js";

const map = (selected = `ARRAY[${target}]`) =>
  `eb_private.fn_portable_restore_map(${target},${selected})`;
const key = (kind: string, original: unknown[], source = target) =>
  `eb_private.fn_portable_restore_key(${source},'${kind}',${json(original)})`;
const conflict = (expression: string) =>
  refuse(`PERFORM ${expression}`, "40001", "EB_CONFLICT");
const unmapped = `SELECT (SELECT count(*) FROM eb_private.portable_restore_rows WHERE destination_id IS NOT NULL),
  (SELECT count(*) FROM eb_private.portable_restore_sessions WHERE mapping_selection IS NOT NULL);`;

describe("private replay-stable portable destination mapping", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest: migrations, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(migrations, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("binds every primary-key component to an explicit allocation, ownership, reference or literal rule", async () => {
    expect(
      await database.sql(`SELECT count(*) FROM jsonb_each(eb_private.fn_portable_row_profile()) p,
      LATERAL jsonb_array_elements_text(p.value->'key') k(column_name)
      WHERE NOT (p.value->'key'='["id"]'::jsonb OR p.value->'ownership' ? k.column_name
        OR p.value->'columns'->>k.column_name IN ('text','int8')
        OR (SELECT count(*)=1 FROM jsonb_array_elements(eb_private.fn_portable_reference_profile()) r(value)
          WHERE r.value->>'source'=p.key AND ((r.value->>'mode'='retained'
          AND eb_private.fn_portable_row_profile()->(r.value->>'target')->'key'='["id"]'::jsonb
          AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(r.value->'sourceColumns') WITH ORDINALITY c(name,position)
            WHERE c.name=k.column_name AND r.value->'targetColumns'->>(c.position::integer-1)='id'))
            OR (r.value->>'mode'='budget-selection' AND r.value->'sourceColumns'->>0=k.column_name))))`),
    ).toBe("0");
  });

  it("maps a captured schedule-position key through the corresponding schedule ID", async () => {
    const a = id(15500),
      c = id(15501),
      f = id(15502),
      schedule = id(15503),
      history = id(15504);
    const snapshots = {
      account: {
        id: a,
        name: "Synthetic account",
        type: "checking",
        iconName: null,
      },
      category: {
        id: c,
        name: "Synthetic category",
        type: "expense",
        iconName: null,
        parent: null,
        paletteIndex: 0,
      },
      schedule: {
        id: schedule,
        flowId: f,
        amount: 123,
        timing: {
          kind: "one-time",
          oneTimeDate: "2024-02-29",
          endDate: null,
          startingPosition: 1,
        },
      },
    };
    expect(
      await last(`${seed}
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${a}','${budget}','Synthetic position account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES('${c}','${budget}','Synthetic position category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${f}','${budget}','${a}','${c}','Synthetic position flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${schedule}','${budget}','${f}',123,'one-time','2024-02-29');
      INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot)
       VALUES('${history}','${budget}','${f}','${schedule}','${schedule}',1,'resolved','2024-02-29','2024-02-29','Synthetic closed occurrence',-123,'${a}','${c}',${json(snapshots.account)},${json(snapshots.category)},${json(snapshots.schedule)});
      INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${schedule}',1,'resolved','${history}');
      ${remember}${captureStage}SELECT ${map()};
      ${invalid(key("schedule-position", [schedule, 1]))}
      SELECT ${key("schedule-position", [schedule, "1"])}=(${key("schedule", [schedule])}||jsonb_build_array('1'::text)),
       ${key("schedule-position", [schedule, "1"])}->>0<>${key("history", [history])}->>0,
       (SELECT count(*) FROM public.schedule_positions);`),
    ).toBe("t|t|1");
  });
  it("allocates new IDs once without changing source rows or existing destination data", async () => {
    expect(
      await last(`${stage({ account: [account] })}
      SELECT set_config('synthetic.before',(SELECT jsonb_agg(payload ORDER BY entity,ordinal)::text FROM eb_private.portable_restore_rows),true);
      SELECT set_config('synthetic.first',${map()}::text,true);
      SELECT ${map()}=current_setting('synthetic.first')::jsonb,
        ${key("budget", [budget])}<>${json([budget])},
        ${key("budget-guard", [budget])}=${key("budget", [budget])},
        ${key("account", [account.id])}<>${json([account.id])},
        (SELECT jsonb_agg(payload ORDER BY entity,ordinal)=current_setting('synthetic.before')::jsonb FROM eb_private.portable_restore_rows),
        (SELECT name FROM public.budgets WHERE id='${budget}'),(SELECT count(*) FROM public.accounts);`),
    ).toBe("t|t|t|t|t|Synthetic original|0");
  });

  it("maps actual captured ready bank connections without restoring credentials", async () => {
    expect(
      await last(`${seed}
      INSERT INTO public.bank_connections(id,budget_id,owner_user_id,secret_ref,state) VALUES('${id(4000)}','${budget}','${id(1)}','${id(4001)}','ready');
      INSERT INTO public.bank_connections(id,budget_id,state) VALUES('${id(4002)}','${budget}','disabled');
      INSERT INTO public.bank_sync_checkpoints(connection_id,budget_id) VALUES('${id(4000)}','${budget}');
      ${remember}${captureStage}SELECT ${map()};
      SELECT ${key("bank-sync-checkpoint", [id(4000)])}=${key("bank-connection", [id(4000)])},
        (SELECT payload->>'state' FROM eb_private.portable_restore_rows WHERE entity='bank-connection' AND source_key=${json([id(4000)])}),
        (SELECT bool_or(payload ? 'secret_ref') FROM eb_private.portable_restore_rows WHERE entity='bank-connection'),
        (SELECT secret_ref='${id(4001)}' AND state='ready' FROM public.bank_connections WHERE id='${id(4000)}');`),
    ).toBe("t|ready|f|t");
  });

  it("preserves ready-state owner constraints despite excluded credential validation", async () => {
    expect(
      await last(`${seed}
      INSERT INTO public.bank_connections(id,budget_id,owner_user_id,secret_ref,state) VALUES('${id(4000)}','${budget}','${id(1)}','${id(4001)}','ready');
      ${remember}
      UPDATE eb_private.backup_snapshot_rows SET payload=jsonb_set(payload::jsonb,'{owner_user_id}','null')::text||E'\\n' WHERE entity='bank-connection';
      ${captureStage}${invalid(map())}${unmapped}`),
    ).toBe("0|0");
  });

  it("maps captured composite references while preserving exact large integer key components", async () => {
    expect(
      await last(`${seed}${imageSeed}
      INSERT INTO public.receipts(id,budget_id,currency) VALUES('${id(4003)}','${budget}','JPY');
      INSERT INTO public.receipt_images(receipt_id,budget_id,object_id,position) VALUES('${id(4003)}','${budget}','${image}',9007199254740991);
      INSERT INTO public.source_identities(id,budget_id,source,source_account_key,source_key) VALUES('${id(4004)}','${budget}','manual','synthetic','source');
      INSERT INTO public.receipt_match_dismissals(receipt_id,budget_id,source_identity_id) VALUES('${id(4003)}','${budget}','${id(4004)}');
      ${remember}${captureStage}SELECT ${map()};
      SELECT ${key("receipt-image", [id(4003), "9007199254740991"])}=jsonb_build_array(${key("receipt", [id(4003)])}->0,'9007199254740991'::text),
        ${key("receipt-match-dismissal", [id(4003), id(4004)])}=jsonb_build_array(${key("receipt", [id(4003)])}->0,${key("source-identity", [id(4004)])}->0),
        (SELECT position::text FROM public.receipt_images);`),
    ).toBe("t|t|9007199254740991");
  });

  it("maps personal ownership to the destination actor and preserves literal key components", async () => {
    expect(
      await last(`${auth(2)}${stage({ "notification-kind-preferences": [{ user_id: id(1), kind: "system", enabled: false }] }, true)}
      SELECT ${map()};SELECT ${key("user-settings", [id(1)])}=${json([id(2)])},
        ${key("notification-kind-preferences", [id(1), "system"])}=${json([id(2), "system"])},
        (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access);`),
    ).toBe("t|t|6|4");
  });

  it("binds a selection immutably and maps cross-source composite keys", async () => {
    const selection = `ARRAY[${target},current_setting('synthetic.budget')::uuid]`;
    expect(
      await last(`${stage()}SELECT set_config('synthetic.budget',${target}::text,true);
      ${stage({ "user-settings": [{ ...settings, last_selected_budget_id: budget }], "user-budget-sort": [{ user_id: id(1), budget_id: budget, sort_order: "1", version: "1" }], "user-theme": [theme] }, true, id(4101))}
      SELECT ${map(selection)};SELECT set_config('synthetic.mapped',${key("user-theme", [theme.id])}::text,true);
      SELECT ${map(`ARRAY[current_setting('synthetic.budget')::uuid,${target}]`)};
      ${conflict(`eb_private.fn_portable_restore_map(current_setting('synthetic.budget')::uuid,ARRAY[current_setting('synthetic.budget')::uuid])`)}
      SELECT ${key("user-budget-sort", [id(1), budget])}=jsonb_build_array('${id(1)}'::text,${key("budget", [budget], "current_setting('synthetic.budget')::uuid")}->0),
        ${key("user-theme", [theme.id])}=current_setting('synthetic.mapped')::jsonb;`),
    ).toBe("t|t");
  });

  it("does not allocate or bind any stage when source validation fails", async () => {
    expect(
      await last(
        `${stage({ account: [{ ...account, name: " " }] })}${invalid(map())}${unmapped}`,
      ),
    ).toBe("0|0");
    expect(
      await last(
        `SELECT set_config('synthetic.restore',(${begin()}->>'stageId'),true);${invalid(map())}${unmapped}`,
      ),
    ).toBe("0|0");
  });

  it("refuses unknown keys, unallocated rows and unauthorized mappings", async () => {
    expect(
      await last(`${stage()}${invalid(key("budget", [budget]))}SELECT ${map()};
      ${invalid(key("budget", [id(9999)]))}${invalid(key("unknown", [budget]))}
      ${invalid(`eb_private.fn_portable_restore_key(${target},'budget','{}')`)}
      ${auth(2)}${refuse(`PERFORM ${key("budget", [budget])}`, "42501", "EB_DENIED")}
      ${refuse(`PERFORM ${map()}`, "42501", "EB_DENIED")}
      SELECT count(*) FROM eb_private.portable_restore_rows WHERE destination_id IS NOT NULL;`),
    ).toBe("1");
  });

  it("rolls back new allocations after late lease expiry", async () => {
    expect(
      await last(`${stage({ account: [account] })}
      CREATE FUNCTION pg_temp.expire_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_mapping_expiry AFTER UPDATE OF destination_id ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_mapping();
      ${refuse(`PERFORM ${map()}`, "55000", "EB_RECOVERY_FAILED")}${unmapped}`),
    ).toBe("0|0");
  });

  it("refuses an existing destination collision without partial mapping", async () => {
    expect(
      await last(`${stage()}
      INSERT INTO public.budgets(id,name,currency) VALUES('${id(4200)}','Synthetic collision','JPY');
      CREATE OR REPLACE FUNCTION public.fn_uuid_v7() RETURNS uuid LANGUAGE sql AS $fixed$ SELECT '${id(4200)}'::uuid $fixed$;
      ${conflict(map())}${unmapped}`),
    ).toBe("0|0");
  });

  it("invalidates a mapped group if any selected source is cancelled", async () => {
    expect(
      await last(`${stage()}SELECT set_config('synthetic.budget',${target}::text,true);
      ${stage({}, true, id(4102))}SELECT ${map(`ARRAY[${target},current_setting('synthetic.budget')::uuid]`)};
      SELECT eb_private.fn_portable_restore_purge(current_setting('synthetic.budget')::uuid,false);
      ${refuse(`PERFORM ${key("user-settings", [id(1)])}`, "42501", "EB_DENIED")}
      SELECT eb_private.fn_portable_restore_purge(${target},false);
      SELECT (SELECT count(*) FROM eb_private.portable_restore_rows),(SELECT count(*) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|0");
  });

  it("serializes concurrent retries to exactly the same committed mapping", async () => {
    const opened = await database.sql(
      `BEGIN;${auth()}${stage({ account: [account] })}SELECT ${target};COMMIT;`,
    );
    const source = opened.split("\n").at(-2)!;
    try {
      const expression = `eb_private.fn_portable_restore_map('${source}',ARRAY['${source}'::uuid])`;
      const results = await synchronizedSql(
        database,
        "READ COMMITTED",
        [1, 2].map(() => ({
          prepare: "",
          run: `${auth()}SELECT ${expression}; SELECT jsonb_agg(jsonb_build_array(entity,destination_id) ORDER BY entity,ordinal) FROM eb_private.portable_restore_rows WHERE stage_id='${source}';`,
        })),
      );
      expect(results).toHaveLength(2);
      expect(results[0]).toBe(results[1]);
      expect(
        await database.sql(
          `SELECT count(*),count(DISTINCT destination_id) FROM eb_private.portable_restore_rows WHERE stage_id='${source}' AND destination_id IS NOT NULL`,
        ),
      ).toBe("2|2");
      expect(
        await database.sql(
          `BEGIN;${auth()}SELECT ${expression}=${expression};ROLLBACK;`,
        ),
      ).toContain("\nt\n");
    } finally {
      await database.sql(
        `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge('${source}',false);COMMIT;`,
      );
    }
  });

  it("keeps both mapping routines private and hardened", async () => {
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog'])
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_restore_map','fn_portable_restore_key')`),
    ).toBe("2|t|t");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(`SELECT bool_or(has_function_privilege('${role}',p.oid,'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_restore_map','fn_portable_restore_key')`),
      ).toBe("f");
  });
});
