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
} from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  category,
  captureStage,
  invalid,
  runRestoreControl,
  stage,
  target,
  theme,
  budgetRow,
} from "./portable-restore-fixture.js";
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});SELECT eb_private.fn_portable_restore_project_step(${target},0);`;
const captured = `${remember}${captureStage}${prepare}`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;
const a = id(16000),
  c = id(16001),
  f = id(16002),
  s = id(16003),
  t = id(16004),
  identity = id(16005),
  bank = id(16006),
  receipt = id(16007);
const graph = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${a}','${budget}','Synthetic trial account','checking',123);
 INSERT INTO public.categories(id,budget_id,name,type) VALUES('${c}','${budget}','Synthetic trial category','expense');
 INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${f}','${budget}','${a}','${c}','Synthetic trial flow');
 INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${s}','${budget}','${f}',123,'one-time','2024-02-29');`;
const noTrial =
  "SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND (relname LIKE 'portable_trial_%' OR relname LIKE 'portable_projected_%' OR relname LIKE 'portable_native_%');";
describe("rollback-only native financial restore trial", () => {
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
  it("binds every trial kind and dependency order to the fixed catalog", async () => {
    expect(
      await database.sql(`SELECT jsonb_array_length(eb_private.fn_portable_restore_trial_order()),
   (SELECT count(*) FROM jsonb_object_keys(eb_private.fn_portable_row_profile()) p(name) WHERE NOT eb_private.fn_portable_restore_trial_order() ? p.name
    AND p.name NOT IN ('user-settings','user-budget-sort','notification','notification-preferences','notification-kind-preferences')),
   (SELECT count(*) FROM jsonb_array_elements(eb_private.fn_portable_reference_profile()) r(value),
    LATERAL jsonb_array_elements_text(eb_private.fn_portable_restore_trial_order()) WITH ORDINALITY a(name,n),
    LATERAL jsonb_array_elements_text(eb_private.fn_portable_restore_trial_order()) WITH ORDINALITY b(name,n)
    WHERE r.value->>'source'=a.name AND r.value->>'target'=b.name AND r.value->>'mode'='retained' AND b.n>=a.n
     AND r.value->>'name' NOT IN ('fk_categories_parent','fk_receipts_adjustment','fk_receipts_duplicate','fk_bank_transactions_match','fk_source_identities_transaction'));`),
    ).toBe("43|0|0");
  });
  it.each([false, true])(
    "preserves a permanent currency guard without financial rows: %s",
    async (locked) => {
      expect(
        await last(`${seed}UPDATE eb_private.budget_guards SET currency_locked=${locked} WHERE budget_id='${budget}';${captured}
   SELECT ${trial}->>'state',${trial}->>'trialRows',(SELECT count(*) FROM public.budgets),
    (SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id='${budget}');`),
      ).toBe(`native-validated|2|1|${locked ? "t" : "f"}`);
    },
  );
  it("executes actual financial rows and rolls back every trial effect on success", async () => {
    expect(
      await last(`${seed}${graph}INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
   VALUES('${t}','${budget}','${f}','${s}','${s}',1,'2024-02-29',123,'manual','applied');${captured}
   SELECT set_config('synthetic.original',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id)::text FROM public.accounts r),true);
   DO $unchanged$ BEGIN
    IF ${trial}->>'trialRows'<>'7' OR (SELECT jsonb_agg(to_jsonb(r) ORDER BY id)<>current_setting('synthetic.original')::jsonb FROM public.accounts r)
      OR (SELECT count(*) FROM public.budgets)<>1 OR (SELECT count(*) FROM public.transactions)<>1 OR (SELECT count(*) FROM public.budget_access)<>4 THEN
     RAISE EXCEPTION 'Synthetic successful native trial leaked or changed financial rows';END IF;END $unchanged$;
   ${noTrial}`),
    ).toBe("0");
  });
  it("lets native category triggers reject a deeper staged tree before exposure", async () => {
    const rows = [
      category,
      {
        ...category,
        id: id(16010),
        name: "Synthetic child",
        parent_id: category.id,
      },
      {
        ...category,
        id: id(16011),
        name: "Synthetic grandchild",
        parent_id: id(16010),
      },
    ];
    expect(
      await last(`${stage({ category: rows })}${prepare}
   DO $tree$ BEGIN BEGIN PERFORM ${trial};EXCEPTION WHEN check_violation OR foreign_key_violation THEN
    IF SQLERRM IN ('EB_CATEGORY_DEPTH','EB_CATEGORY_PARENT_NOT_FOUND') THEN RETURN;END IF;RAISE;END;
    RAISE EXCEPTION 'Expected native category refusal';END $tree$;
   SELECT (SELECT count(*) FROM public.categories),(SELECT count(*) FROM public.budgets);`),
    ).toBe("0|1");
  });
  it("rejects aggregate account overflow through the existing native total function", async () => {
    expect(
      await last(`${seed}INSERT INTO public.accounts(budget_id,name,type,balance) VALUES
   ('${budget}','Synthetic large one','checking',9007199254740991),('${budget}','Synthetic large two','checking',1);${captured}
   ${refuse(`PERFORM ${trial}`, "22003", "EB_AMOUNT_OVERFLOW")}SELECT count(*) FROM public.accounts;`),
    ).toBe("2");
  });
  it("rejects unsafe per-occurrence totals without applying balances again", async () => {
    expect(
      await last(`${seed}${graph}INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
   ('${budget}','${f}','${s}','${s}',1,'2024-02-29',9007199254740991,'manual','applied'),
   ('${budget}','${f}','${s}','${s}',1,'2024-02-29',1,'manual','applied');${captured}
   ${refuse(`PERFORM ${trial}`, "22003", "EB_AMOUNT_OVERFLOW")}SELECT balance FROM public.accounts WHERE id='${a}';`),
    ).toBe("123");
  });
  it("rejects incoherent effective occurrence transfers through the shared context", async () => {
    expect(
      await last(`${seed}${graph}INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch)
   VALUES('${budget}','${f}','${s}',1,${json({ transferToAccountId: a })});${captured}
   ${refuse(`PERFORM ${trial}`, "23514", "EB_TRANSFER_CATEGORY")}${noTrial}`),
    ).toBe("0");
  });
  it("refuses a false archived currency guard when actual financial triggers lock it", async () => {
    expect(
      await last(`${stage({ account: [{ ...account, last_modified_by: null, balance: "100" }] })}${prepare}${invalid(trial)}
   SELECT (SELECT count(*) FROM public.accounts),(SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id='${budget}');`),
    ).toBe("0|f");
  });
  it("allows independently valid mixed receipt links and rejects a duplicate ancestry cycle", async () => {
    const other = id(16020);
    expect(
      await last(`${seed}INSERT INTO public.receipts(id,budget_id,currency) VALUES('${receipt}','${budget}','JPY'),('${other}','${budget}','JPY');
   UPDATE public.receipts SET duplicate_of_id='${other}' WHERE id='${receipt}';UPDATE public.receipts SET adjusts_receipt_id='${receipt}' WHERE id='${other}';
   ${captured}SELECT ${trial}->>'trialRows';`),
    ).toBe("4");
    expect(
      await last(`${seed}INSERT INTO public.receipts(id,budget_id,currency) VALUES('${receipt}','${budget}','JPY'),('${other}','${budget}','JPY');${captured}
   UPDATE eb_private.portable_restore_rows r SET payload=jsonb_set(payload,'{duplicate_of_id}',to_jsonb(CASE WHEN payload->>'id'='${receipt}' THEN '${other}' ELSE '${receipt}' END)),
    projected_payload=jsonb_set(projected_payload,'{duplicate_of_id}',(SELECT to_jsonb(x.destination_id) FROM eb_private.portable_restore_rows x
     WHERE x.stage_id=r.stage_id AND x.entity='receipt' AND x.source_key=jsonb_build_array(CASE WHEN r.payload->>'id'='${receipt}' THEN '${other}' ELSE '${receipt}' END)))
    WHERE r.entity='receipt';
   ${refuse(`PERFORM ${trial}`, "23514", "EB_RECEIPT_LINK_CYCLE")}SELECT count(*) FROM public.receipts;`),
    ).toBe("2");
  });
  it("preserves the deferred import pair through a bank-receipt-transaction cycle", async () => {
    expect(
      await last(`${seed}${graph}
   INSERT INTO public.source_identities(id,budget_id,source,source_key,source_account_key,transaction_id) VALUES('${identity}','${budget}','file','synthetic-row','synthetic-account','${t}');
   INSERT INTO public.bank_transactions(id,budget_id,source_identity_id,source_kind,posted_date,description,amount,currency)
    VALUES('${bank}','${budget}','${identity}','file','2024-02-29','Synthetic bank row',123,'JPY');
   INSERT INTO public.receipts(id,budget_id,currency,matched_bank_transaction_id) VALUES('${receipt}','${budget}','JPY','${bank}');
   INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,source_identity,receipt_id,balance_state)
    VALUES('${t}','${budget}','${f}','${s}','${s}',1,'2024-02-29',123,'bank-reconciled','${identity}','${receipt}','applied');
   UPDATE public.bank_transactions SET matched_transaction_id='${t}' WHERE id='${bank}';
   ${captured}SELECT ${trial}->>'trialRows',(SELECT transaction_id='${t}' FROM public.source_identities WHERE id='${identity}');`),
    ).toBe("10|t");
  });
  it("rolls back all actual writes when a native trigger refuses a later row", async () => {
    expect(
      await last(`${seed}${graph}${captured}
   CREATE FUNCTION eb_private.synthetic_trial_failure() RETURNS trigger LANGUAGE plpgsql AS $failure$ BEGIN
    IF NEW.budget_id<>'${budget}'::uuid THEN RAISE EXCEPTION 'Synthetic native trial failed' USING ERRCODE='P0001';END IF;RETURN NEW;END $failure$;
   CREATE TRIGGER synthetic_trial_failure BEFORE INSERT ON public.schedules FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_trial_failure();
   ${refuse(`PERFORM ${trial}`, "P0001", "Synthetic native trial failed")}
   SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.schedules);`),
    ).toBe("1|1|1");
  });
  it("rejects late expiry after actual inserts while preserving the original stage", async () => {
    expect(
      await last(`${seed}${graph}${captured}
   CREATE FUNCTION eb_private.synthetic_trial_expiry() RETURNS trigger LANGUAGE plpgsql AS $expiry$ BEGIN
    IF NEW.budget_id<>'${budget}'::uuid THEN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};END IF;RETURN NEW;END $expiry$;
   CREATE TRIGGER synthetic_trial_expiry AFTER INSERT ON public.schedules FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_trial_expiry();
   ${refuse(`PERFORM ${trial}`, "55000", "EB_RECOVERY_FAILED")}
   SELECT (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target}),(SELECT count(*) FROM public.schedules);`),
    ).toBe("t|1");
  });
  it("forces deferred inert-actor constraints before accepting a trial", async () => {
    expect(
      await last(`${seed}${graph}UPDATE public.accounts SET last_modified_by='${id(4)}' WHERE id='${a}';${captured}
   CREATE FUNCTION eb_private.synthetic_trial_actor() RETURNS trigger LANGUAGE plpgsql AS $actor$ BEGIN
    IF NEW.budget_id<>'${budget}'::uuid THEN NEW.last_modified_by_attribution_id:='${id(16050)}';END IF;RETURN NEW;END $actor$;
   CREATE TRIGGER synthetic_trial_actor BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_trial_actor();
   DO $deferred$ DECLARE constraint_name text;BEGIN BEGIN PERFORM ${trial};EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS constraint_name=CONSTRAINT_NAME;
    IF constraint_name='fk_accounts_last_modified_by_attribution' THEN RETURN;END IF;RAISE;END;
    RAISE EXCEPTION 'Expected native deferred actor constraint';END $deferred$;
   SELECT (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.budget_attributions);`),
    ).toBe("1|0");
  });
  it("restores the caller's deferred constraint mode after successful trial rollback", async () => {
    expect(
      await last(`${stage()}${prepare}SELECT ${trial};
   INSERT INTO public.source_identities(budget_id,source,source_key,source_account_key,transaction_id)
    VALUES('${budget}','file','synthetic-deferred','synthetic-account','${id(16060)}');
   SELECT count(*) FROM public.source_identities;`),
    ).toBe("1");
  });
  it("trials selected personal appearance dependencies without publishing personal data", async () => {
    expect(
      await last(`${stage({ budget: [{ ...budgetRow, theme_id: theme.id }] })}SELECT set_config('synthetic.budget_trial',${target}::text,true);
   ${stage({ "user-theme": [theme] }, true, id(16070))}
   SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.budget_trial')::uuid]);
   SELECT eb_private.fn_portable_restore_project_step(${target},0);SELECT eb_private.fn_portable_restore_project_step(current_setting('synthetic.budget_trial')::uuid,0);
   SELECT ${trial}->>'trialRows',(SELECT count(*) FROM public.user_themes),(SELECT count(*) FROM public.budgets);`),
    ).toBe("3|0|1");
  });
  it("uses native confirmed-file reference guards without claiming verified image bytes", async () => {
    expect(
      await last(`${seed}${imageSeed}
   INSERT INTO public.receipts(id,budget_id,currency,thumbnail_id) VALUES('${receipt}','${budget}','JPY','${id(82)}');${captured}
   SELECT ${trial}->>'trialRows',(SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM public.receipts);`),
    ).toBe("4|1|1");
  });
  it("preserves native integer composite keys and historical schedule membership", async () => {
    const history = id(16080);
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
        id: s,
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
      await last(`${seed}${graph}
   INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot)
    VALUES('${history}','${budget}','${f}','${s}','${s}',1,'resolved','2024-02-29','2024-02-29','Synthetic closed occurrence',-123,'${a}','${c}',${json(snapshots.account)},${json(snapshots.category)},${json(snapshots.schedule)});
   INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${s}',1,'resolved','${history}');
   ${captured}SELECT ${trial}->>'trialRows',(SELECT count(*) FROM public.schedule_positions);`),
    ).toBe("8|1");
  });
  it("preserves exact nested JSON in actual native rows before rollback", async () => {
    expect(
      await last(`${seed}INSERT INTO public.source_identities(budget_id,source,source_key,source_account_key,canonical_content)
    VALUES('${budget}','file','synthetic-exact','synthetic-account','{"exact":90071992547409931234567890,"literal":null}');
   ${captured}SELECT ${trial}->>'trialRows';`),
    ).toBe("3");
  });
  it("refuses unsupported or unconfirmed file metadata before its native trial", async () => {
    for (const file of [
      {
        kind: "image",
        state: "pending",
        mime_type: "image/png",
        width: 1,
        height: 1,
        confirmed_at: null,
      },
      {
        kind: "document",
        state: "confirmed",
        mime_type: "application/pdf",
        width: null,
        height: null,
        confirmed_at: account.created_at,
      },
    ]) {
      expect(
        await last(`${stage({ "file-object": [{ id: id(16090), budget_id: budget, owner_user_id: null, byte_size: "100", sha256: "a".repeat(64), created_at: account.created_at, ...file }] })}${prepare}
    ${invalid(trial)}SELECT count(*) FROM public.file_objects;`),
      ).toBe("0");
    }
  });
  it("does not mistake an early matching SQLSTATE for successful trial rollback", async () => {
    expect(
      await last(`${seed}${graph}${captured}
   CREATE FUNCTION eb_private.synthetic_trial_sentinel() RETURNS trigger LANGUAGE plpgsql AS $sentinel$ BEGIN
    IF NEW.budget_id<>'${budget}'::uuid THEN RAISE EXCEPTION 'Synthetic early sentinel' USING ERRCODE='PZ001';END IF;RETURN NEW;END $sentinel$;
   CREATE TRIGGER synthetic_trial_sentinel BEFORE INSERT ON public.schedules FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_trial_sentinel();
   ${refuse(`PERFORM ${trial}`, "PZ001", "Synthetic early sentinel")}SELECT count(*) FROM public.budgets;`),
    ).toBe("1");
  });
  it("rejects an ID occupied after preflight and rolls back the competing trial insert", async () => {
    expect(
      await last(`${seed}${graph}${captured}
     CREATE FUNCTION eb_private.synthetic_trial_collision() RETURNS trigger LANGUAGE plpgsql AS $collision$ BEGIN
      IF NEW.budget_id<>'${budget}'::uuid THEN
       INSERT INTO public.accounts(id,budget_id,name,type) VALUES(NEW.id,'${budget}','Synthetic late collision','checking');
      END IF;RETURN NEW;END $collision$;
     CREATE TRIGGER synthetic_trial_collision BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION eb_private.synthetic_trial_collision();
     DO $conflict$ DECLARE name text;BEGIN BEGIN PERFORM ${trial};EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS name=CONSTRAINT_NAME;IF name='idx_accounts_pk' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected native destination collision';END $conflict$;
     SELECT (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.budgets);`),
    ).toBe("1|1");
  });
  it("denies foreign callers and leaves native trial routines unavailable to application roles", async () => {
    expect(
      await last(
        `${stage()}${prepare}${auth(2)}${refuse(`PERFORM ${trial}`, "42501", "EB_DENIED")}${noTrial}`,
      ),
    ).toBe("0");
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog']),
   bool_and(NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_restore_trial_order','fn_portable_restore_validate_financial');`),
    ).toBe("2|t|t|t");
  });
});
