import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  category,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});SELECT eb_private.fn_portable_restore_project_step(${target},0);`;
const materialize = `eb_private.fn_portable_restore_materialize_graph(${target})`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;
const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
const setup = (locked = false, rows: Record<string, unknown[]> = {}) =>
  `${stage(rows, false, id(3100), budget, locked)}${prepare}`;
const noWork = `SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND (relname LIKE 'portable_trial_%' OR relname LIKE 'portable_projected_%' OR relname LIKE 'portable_native_%');`;
const balances = {
  ...account,
  balance: "123",
  last_modified_by: null,
  last_modified_by_attribution_id: null,
};

describe("shared private native restore graph writer", () => {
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
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it.each([false, true])(
    "writes actual native rows and preserves the currency guard within the caller transaction: %s",
    async (locked) => {
      expect(
        await last(`${setup(locked)}SELECT set_config('synthetic.materialized',${materialize}::text,true);
      SELECT current_setting('synthetic.materialized')::jsonb->>'state',current_setting('synthetic.materialized')::jsonb->>'sourceRows',current_setting('synthetic.materialized')::jsonb->>'trialRows',
      (SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id=${destination}),(SELECT count(*) FROM public.budgets),
      (SELECT count(*) FROM public.budget_access WHERE budget_id=${destination}),(SELECT count(*) FROM public.jobs);`),
      ).toBe(`materialized|2|2|${locked ? "t" : "f"}|2|0|0`);
      expect(
        await last(`${setup(locked)}SELECT ${materialize};${noWork}`),
      ).toBe("0");
    },
  );
  it("preserves real financial values without applying balances twice", async () => {
    expect(
      await last(
        `${setup(true, { account: [balances] })}SELECT ${materialize};SELECT balance,version,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM public.accounts WHERE budget_id=${destination};`,
      ),
    ).toBe(`123|1|${account.created_at}`);
  });
  it("keeps the original trial result and rolls back the common writer on every successful retry", async () => {
    expect(
      await last(
        `${setup(true, { account: [balances] })}SELECT set_config('synthetic.trial',${trial}::text,true);SELECT ${trial}=current_setting('synthetic.trial')::jsonb,${trial}->>'state',${trial}->>'sourceRows',(SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.jobs);`,
      ),
    ).toBe("t|native-validated|3|1|0|0");
    expect(await last(`${setup()}SELECT ${trial};${noWork}`)).toBe("0");
  });
  it("refuses a repeated direct materialization instead of creating duplicate live rows", async () => {
    expect(
      await last(
        `${setup()}SELECT ${materialize};${refuse(`PERFORM ${materialize}`, "40001", "EB_CONFLICT")}SELECT count(*) FROM public.budgets;`,
      ),
    ).toBe("2");
    expect(
      await last(
        `${setup()}SELECT ${materialize};${refuse(`PERFORM ${materialize}`, "40001", "EB_CONFLICT")}${noWork}`,
      ),
    ).toBe("0");
  });
  it("executes native financial checks and rolls back all writes on an invalid source guard", async () => {
    expect(
      await last(
        `${setup(false, { account: [balances] })}${invalid(materialize)}SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts);`,
      ),
    ).toBe("1|0");
    expect(
      await last(
        `${setup(false, { account: [balances] })}${invalid(materialize)}${noWork}`,
      ),
    ).toBe("0");
  });
  it("preserves native category triggers and rolls back an invalid tree", async () => {
    const rows = [
      category,
      {
        ...category,
        id: id(30500),
        name: "Synthetic child",
        parent_id: category.id,
      },
      {
        ...category,
        id: id(30501),
        name: "Synthetic grandchild",
        parent_id: id(30500),
      },
    ];
    expect(
      await last(`${setup(false, { category: rows })}DO $tree$ BEGIN BEGIN PERFORM ${materialize};EXCEPTION WHEN check_violation OR foreign_key_violation THEN
      IF SQLERRM IN ('EB_CATEGORY_DEPTH','EB_CATEGORY_PARENT_NOT_FOUND') THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected native category refusal';END $tree$;
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.categories);`),
    ).toBe("1|0");
  });
  it("rechecks projected data rather than trusting a prior successful trial", async () => {
    expect(
      await last(
        `${setup()}SELECT ${trial};UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{currency}','"USD"') WHERE stage_id=${target} AND entity='budget';${invalid(materialize)}SELECT count(*) FROM public.budgets;`,
      ),
    ).toBe("1");
  });
  it("refuses foreign actors and rolls back native writes after late stage expiry", async () => {
    expect(
      await last(`${setup()}${auth(2)}${refuse(`PERFORM ${materialize}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_native_materialization() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_materialization_expiry AFTER INSERT ON public.budgets FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_native_materialization();
      ${refuse(`PERFORM ${materialize}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM public.budgets),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("1|t");
  });
  it("does not swallow an unrelated use of the trial rollback SQLSTATE", async () => {
    expect(
      await last(`${setup()}
      CREATE FUNCTION pg_temp.reject_native_materialization() RETURNS trigger LANGUAGE plpgsql AS $unexpected$ BEGIN RAISE EXCEPTION 'Synthetic native refusal' USING ERRCODE='PZ001';END $unexpected$;
      CREATE TRIGGER synthetic_materialization_refusal BEFORE INSERT ON public.budgets FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_native_materialization();
      ${refuse(`PERFORM ${trial}`, "PZ001", "Synthetic native refusal")}
      SELECT count(*) FROM public.budgets;`),
    ).toBe("1");
  });
  it("exposes neither the writer nor the trial to application or service roles", async () => {
    for (const name of [
      "fn_portable_restore_materialize_graph",
      "fn_portable_restore_validate_financial",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${name}(uuid)'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});
