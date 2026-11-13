import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowEntitySchema } from "../../packages/core/src/flows.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, flow, schedule, history, fixture } from "./history-fixture.js";
import {
  budget as ownedBudget,
  fixture as authority,
  id,
  json,
} from "./mutation-fixture.js";
import {
  seed,
  remember,
  refuse,
  completeSnapshotData,
  completeSnapshotCatalogs,
} from "./backup-snapshot-fixture.js";
import {
  auth,
  captureStage,
  quote,
  target,
  runRestoreControl,
} from "./portable-restore-fixture.js";

const initialize = async (mode: "local" | "hosted") => {
  const db = await DisposableDatabase.create();
  try {
    if (mode === "hosted")
      await db.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, mode, sources));
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
};
const marker = (state: string, reference = "NULL") =>
  `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${schedule}',1,'${state}',${reference});`;
const last = (db: DisposableDatabase, sql: string) =>
  db
    .sql(`BEGIN;${fixture}${sql}ROLLBACK;`)
    .then((output) => output.split("\n").at(-2));

describe("concurrent closure membership", () => {
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "permits only one of a removed marker and History under %s",
    async (isolation) => {
      const database = await initialize("local");
      try {
        await database.sql(
          `${fixture}CREATE TABLE eb_private.synthetic_history_copy AS SELECT * FROM public.history;DELETE FROM public.history;`,
        );
        const results = await synchronizedSql(
          database,
          isolation,
          [
            marker("resolved"),
            "INSERT INTO public.history SELECT * FROM eb_private.synthetic_history_copy;",
          ].map((statement) => ({
            prepare: `CREATE FUNCTION pg_temp.write_closed_position() RETURNS text LANGUAGE plpgsql AS $write$
            BEGIN ${statement}SET CONSTRAINTS ALL IMMEDIATE;RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale';
              WHEN deadlock_detected THEN RETURN 'deadlock';
              WHEN check_violation THEN IF SQLERRM='EB_REMOVED_HISTORY_POSITION' THEN RETURN 'conflict';END IF;RAISE;
            END $write$;`,
            run: "SELECT pg_temp.write_closed_position()",
          })),
        );
        expect(results.filter((result) => result === "committed")).toHaveLength(
          1,
        );
        expect(
          results.filter((result) =>
            ["stale", "deadlock", "conflict"].includes(result),
          ),
        ).toHaveLength(1);
        expect(
          await database.sql(
            `SELECT (SELECT count(*) FROM public.history)+(SELECT count(*) FROM public.schedule_positions);`,
          ),
        ).toBe("1");
      } finally {
        await database.dispose();
      }
    },
  );
});

describe.each(["local", "hosted"] as const)(
  "%s removed-History position invariants",
  (mode) => {
    let database: DisposableDatabase;
    beforeAll(async () => {
      database = await initialize(mode);
    });
    afterAll(async () => {
      await database?.dispose();
    });

    it.each(["resolved", "deleted"])(
      "represents a closed %s ordinal without a History record",
      async (state) => {
        const output = await last(
          database,
          `DELETE FROM public.history WHERE id='${history}';${marker(state)}SET CONSTRAINTS ALL IMMEDIATE;
      SELECT eb_private.fn_flow_json('${budget}','${flow}');`,
        );
        const value = flowEntitySchema.parse(JSON.parse(output ?? ""));
        expect(value.schedules[0]).toMatchObject({
          id: schedule,
          resolvedPositions: state === "resolved" ? [1] : [],
          deletedPositions: state === "deleted" ? [1] : [],
          removedHistoryPositions: [1],
        });
      },
    );

    it("retains the existing wire shape and restrictive membership FK for ordinary History", async () => {
      const output = await last(
        database,
        `${marker("resolved", `'${history}'`)}
      ${refuse(`DELETE FROM public.history WHERE id='${history}'`, "23503", 'update or delete on table "history" violates foreign key constraint "fk_schedule_positions_history" on table "schedule_positions"')}
      SELECT eb_private.fn_flow_json('${budget}','${flow}');`,
      );
      const value = flowEntitySchema.parse(JSON.parse(output ?? ""));
      expect(value.schedules[0]!.resolvedPositions).toEqual([1]);
      expect(value.schedules[0]).not.toHaveProperty("removedHistoryPositions");
    });

    it("allows the link and record to be removed atomically without removing the closure", async () => {
      expect(
        await last(
          database,
          `${marker("resolved", `'${history}'`)}
      UPDATE public.schedule_positions SET history_id=NULL;
      DELETE FROM public.history WHERE id='${history}';SET CONSTRAINTS ALL IMMEDIATE;
      SELECT (SELECT count(*) FROM public.history),(SELECT count(*) FROM public.schedule_positions WHERE history_id IS NULL);`,
        ),
      ).toBe("0|1");
    });

    it("rejects a removed marker that still has History and rolls back the invalid marker", async () => {
      expect(
        await last(
          database,
          `${refuse(`${marker("resolved")}SET CONSTRAINTS ALL IMMEDIATE`, "23514", "EB_REMOVED_HISTORY_POSITION")}
      SELECT (SELECT count(*) FROM public.history),(SELECT count(*) FROM public.schedule_positions);`,
        ),
      ).toBe("1|0");
    });

    it("rejects a later History insertion into a removed position", async () => {
      expect(
        await last(
          database,
          `CREATE TEMP TABLE synthetic_history_copy ON COMMIT DROP AS SELECT * FROM public.history;
      DELETE FROM public.history;${marker("deleted")}SET CONSTRAINTS ALL IMMEDIATE;
      ${refuse("INSERT INTO public.history SELECT * FROM pg_temp.synthetic_history_copy", "23514", "EB_REMOVED_HISTORY_POSITION")}
      SELECT (SELECT count(*) FROM public.history),(SELECT count(*) FROM public.schedule_positions);`,
        ),
      ).toBe("0|1");
    });

    it("removes an obsolete guard when its schedule is explicitly removed", async () => {
      expect(
        await last(
          database,
          `DELETE FROM public.history;${marker("resolved")}
      DELETE FROM public.schedules WHERE id='${schedule}';SET CONSTRAINTS ALL IMMEDIATE;
      SELECT count(*) FROM public.schedule_positions;`,
        ),
      ).toBe("0");
    });

    it("permits budget removal before deferred History and marker events drain", async () => {
      expect(
        await last(
          database,
          `${marker("resolved", `'${history}'`)}
      UPDATE public.schedule_positions SET history_id=NULL;DELETE FROM public.history;
      DELETE FROM public.budgets WHERE id='${budget}';SET CONSTRAINTS ALL IMMEDIATE;
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.schedule_positions);`,
        ),
      ).toBe("0|0");
    });

    it("keeps old row versions strict and declares absent History only in version 3", async () => {
      const row = {
        budget_id: budget,
        schedule_id: schedule,
        position: "1",
        state: "resolved",
        history_id: null,
      };
      const validate = (value: unknown, version: number) =>
        `eb_private.fn_portable_row_validate_version('schedule-position','budget',${quote(JSON.stringify(value))},${version})`;
      expect(
        await database.sql(
          `SELECT ${validate(row, 3)}=${json(row)},eb_private.fn_portable_row_validate('schedule-position','budget',${quote(JSON.stringify(row))})=${json(row)};`,
        ),
      ).toBe("t|t");
      for (const version of [1, 2, 3])
        expect(
          await database.sql(
            `SELECT ${validate({ ...row, history_id: history }, version)}->>'history_id';`,
          ),
        ).toBe(history);
      for (const version of [1, 2, 4])
        await database.sql(
          refuse(
            `PERFORM ${validate(row, version)}`,
            "22023",
            "EB_RECOVERY_INVALID",
          ),
        );
    });

    it("grants no direct marker writes or execution of its private invariant", async () => {
      for (const role of mode === "local"
        ? ["eb_local_app"]
        : ["anon", "authenticated", "service_role"])
        expect(
          await database.sql(`SELECT has_table_privilege('${role}','public.schedule_positions','INSERT,UPDATE,DELETE'),
        has_function_privilege('${role}','eb_private.fn_guard_removed_history_position()','EXECUTE');`),
        ).toBe("f|f");
    });
  },
);

describe("captured removed-History positions through complete native recovery", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await initialize("hosted");
    await database.sql(authority);
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const accountId = id(6000),
    categoryId = id(6001),
    flowId = id(6002),
    scheduleId = id(6003),
    transactionId = id(6004);
  const source = (state: string) => `
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${accountId}','${ownedBudget}','Synthetic checking','checking',877);
    INSERT INTO public.categories(id,budget_id,name,type) VALUES('${categoryId}','${ownedBudget}','Synthetic expense','expense');
    INSERT INTO public.flows(id,budget_id,name,account_id,category_id) VALUES('${flowId}','${ownedBudget}','Synthetic closed flow','${accountId}','${categoryId}');
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${scheduleId}','${ownedBudget}','${flowId}',123,'one-time','2026-01-01');
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${ownedBudget}','${scheduleId}',1,'${state}',NULL);
    INSERT INTO public.transactions(id,budget_id,schedule_id,position,date,amount,description,source,balance_state)
      VALUES('${transactionId}','${ownedBudget}','${scheduleId}',1,'2026-01-01',123,'Synthetic preserved payment','manual','applied');`;
  const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([ownedBudget])})->>0)::uuid`;
  const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
    SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
    SELECT eb_private.fn_portable_restore_project_step(${target},0);`;

  it.each(["resolved", "deleted"])(
    "recovers %s closure and detached actual payments without replaying balances",
    async (state) => {
      const output = await runRestoreControl(
        database,
        `${seed}${source(state)}${remember}${captureStage}${prepare}
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});SET CONSTRAINTS ALL IMMEDIATE;
      SELECT jsonb_build_object(
        'contentVersion',(SELECT content_version FROM eb_private.backup_snapshots),
        'state',(SELECT state FROM public.schedule_positions WHERE budget_id=${destination}),
        'guardDetached',(SELECT history_id IS NULL FROM public.schedule_positions WHERE budget_id=${destination}),
        'history',(SELECT count(*) FROM public.history WHERE budget_id=${destination}),
        'balance',(SELECT balance FROM public.accounts WHERE budget_id=${destination}),
        'payment',(SELECT jsonb_build_object('amount',amount,'state',balance_state,'flowId',flow_id,'liveScheduleId',live_schedule_id,'historyId',history_id,'description',description,
          'newIdentity',id<>'${transactionId}'::uuid,'sameOrdinal',position=1,
          'mappedSchedule',schedule_id=(SELECT schedule_id FROM public.schedule_positions WHERE budget_id=${destination})) FROM public.transactions WHERE budget_id=${destination}),
        'openPayments',(SELECT count(*) FROM eb_private.fn_budget_occurrence_ids(${destination},'openTransactions')),
        'schemaValid',eb_private.fn_backup_snapshot_schema_valid());`,
      );
      expect(JSON.parse(output ?? "")).toEqual({
        contentVersion: 3,
        state,
        guardDetached: true,
        history: 0,
        balance: 877,
        payment: {
          amount: 123,
          state: "applied",
          flowId: null,
          liveScheduleId: null,
          historyId: null,
          description: "Synthetic preserved payment",
          newIdentity: true,
          sameOrdinal: true,
          mappedSchedule: true,
        },
        openPayments: 0,
        schemaValid: true,
      });
    },
  );

  it("rolls back native recovery when an archive claims both a removed position and its History", async () => {
    const historyId = id(6005);
    expect(
      await runRestoreControl(
        database,
        `${seed}${source("resolved")}
      INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,paid_date,
        name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot)
      VALUES('${historyId}','${ownedBudget}','${flowId}','${scheduleId}','${scheduleId}',1,'resolved','2026-01-01','2026-01-01','2026-01-01',
        'Synthetic retained History',-123,'${accountId}','${categoryId}',
        '${JSON.stringify({ id: accountId, name: "Synthetic checking", type: "checking", iconName: null })}'::jsonb,
        eb_private.fn_category_snapshot('${ownedBudget}','${categoryId}'),
        eb_private.fn_schedule_definition('${ownedBudget}','${scheduleId}')||jsonb_build_object('flowId','${flowId}'));
      UPDATE public.schedule_positions SET history_id='${historyId}' WHERE budget_id='${ownedBudget}';
      SET CONSTRAINTS ALL IMMEDIATE;${remember}${captureStage}
      UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{history_id}','null'::jsonb)
        WHERE stage_id=${target} AND entity='schedule-position';
      ${prepare}
      ${refuse(`PERFORM eb_private.fn_portable_restore_materialize_graph(${target})`, "23514", "EB_REMOVED_HISTORY_POSITION")}
      SELECT (SELECT count(*) FROM public.budgets WHERE id=${destination}),
        (SELECT count(*) FROM public.history WHERE id='${historyId}'),
        (SELECT balance FROM public.accounts WHERE id='${accountId}');`,
      ),
    ).toBe("0|1|877");
  });

  it("preserves older immutable snapshot versions through the migration", async () => {
    const upgrade = await DisposableDatabase.create();
    try {
      await upgrade.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      const previous = {
        ...manifest,
        migrations: manifest.migrations.filter((row) => row.id < "0154"),
      };
      await upgrade.sql(migrationTransaction(previous, "hosted", sources));
      await upgrade.sql(authority);
      await upgrade.sql(`BEGIN;${auth()}${seed}${remember}COMMIT;`);
      const rows = await upgrade.sql(
        "SELECT jsonb_agg(payload ORDER BY ordinal) FROM eb_private.backup_snapshot_rows",
      );
      expect(
        await upgrade.sql(
          "SELECT content_version FROM eb_private.backup_snapshots",
        ),
      ).toBe("2");
      // Apply only these reviewed bodies on the owned disposable fixture. This
      // is an upgrade control, not the production verified-backup workflow.
      await upgrade.sql(
        "BEGIN;" +
          manifest.migrations
            .filter((row) => row.id >= "0154")
            .map((row) => readFileSync(row.file, "utf8"))
            .join("\n") +
          "COMMIT;",
      );
      expect(
        await upgrade.sql(
          "SELECT jsonb_agg(payload ORDER BY ordinal) FROM eb_private.backup_snapshot_rows",
        ),
      ).toBe(rows);
      expect(
        await runRestoreControl(
          upgrade,
          `${completeSnapshotData}${completeSnapshotCatalogs}
        SELECT content_version,eb_private.fn_backup_export_context(generation_id)->>'contentVersion' FROM eb_private.backup_snapshots;`,
        ),
      ).toBe("2|2");
      expect(
        await upgrade.sql(
          "SELECT column_default FROM information_schema.columns WHERE table_schema='eb_private' AND table_name='backup_snapshots' AND column_name='content_version'",
        ),
      ).toBe("3");
    } finally {
      await upgrade.dispose();
    }
  });
});
