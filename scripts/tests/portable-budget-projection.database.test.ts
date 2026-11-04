import { emptyReceiptProposal } from "../../packages/core/tests/receipt-proposal-fixture.js";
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
  captureStage,
  invalid,
  runRestoreControl,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";

const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = (kind: string, key: unknown[]) =>
  `eb_private.fn_portable_restore_project_budget_row(${target},'${kind}',${json(key)})`;
const mapped = (kind: string, key: unknown[]) =>
  `eb_private.fn_portable_restore_key(${target},'${kind}',${json(key)})->>0`;
const captured = `${remember}${captureStage}${prepare}`;
const accountId = id(10000),
  categoryId = id(10001),
  flowId = id(10002),
  scheduleId = id(10003),
  historyId = id(10004),
  changeId = id(10005);
const liveGraph = `INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${accountId}','${budget}','Synthetic captured account','checking');
 INSERT INTO public.categories(id,budget_id,name,type) VALUES('${categoryId}','${budget}','Synthetic category','expense');
 INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${flowId}','${budget}','${accountId}','${categoryId}','Synthetic flow');
 INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${scheduleId}','${budget}','${flowId}',123,'one-time','2024-02-29');`;
const snapshotAccount = {
  id: accountId,
  name: "Synthetic previous account",
  type: "checking",
  iconName: null,
};
const snapshotCategory = {
  id: categoryId,
  name: "Synthetic previous category",
  type: "expense",
  iconName: null,
  parent: null,
  paletteIndex: 0,
};
const snapshotSchedule = {
  id: scheduleId,
  flowId,
  amount: 9007199254740991,
  timing: {
    kind: "one-time",
    oneTimeDate: "2024-02-29",
    endDate: null,
    startingPosition: 1,
  },
};
const historical = `INSERT INTO public.history(id,budget_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot) VALUES
 ('${historyId}','${budget}','${scheduleId}',1,'resolved','2024-02-29','2024-02-29','Synthetic retained history',-123,${json(snapshotAccount)},${json(snapshotCategory)},${json(snapshotSchedule)});`;

describe("provisional budget row projection", () => {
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

  it("classifies every budget UUID field against the actual fixed reference profile", async () => {
    expect(
      await database.sql(`SELECT count(*) FROM jsonb_each(eb_private.fn_portable_row_profile()) p,
   LATERAL jsonb_each_text(p.value->'columns') c(name,type)
   WHERE p.value->>'scope' IN ('budget','dual') AND c.type IN ('uuid','uuid?') AND NOT(
    (c.name='id' AND p.value->'key'='["id"]'::jsonb) OR c.name='budget_id'
    OR p.value->'ownership' ? c.name OR p.value->'attribution' ? c.name
    OR (p.key='attribution' AND c.name IN ('source_budget_id','source_actor_id'))
    OR (p.key IN ('history','transaction','receipt','receipt-posting') AND c.name='schedule_id')
    OR (p.key='occurrence-change' AND c.name='flow_id') OR (p.key='receipt-posting-line' AND c.name='receipt_id')
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(eb_private.fn_portable_reference_profile()) r(value),
      LATERAL jsonb_array_elements_text(r.value->'sourceColumns') WITH ORDINALITY k(name,position)
      WHERE r.value->>'source'=p.key AND r.value->>'mode'='retained' AND k.name=c.name AND r.value->'targetColumns'->>(k.position::integer-1)='id'))`),
    ).toBe("0");
  });
  it("preserves exact nonidentity fields and original payloads while projecting an inert actor", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}
    SELECT set_config('synthetic.projected',${project("account", [account.id])}::text,true);
    SELECT (current_setting('synthetic.projected')::jsonb)-ARRAY['id','budget_id','last_modified_by','last_modified_by_attribution_id']=${json(account)}-ARRAY['id','budget_id','last_modified_by','last_modified_by_attribution_id'],
      current_setting('synthetic.projected')::jsonb->>'id'=${mapped("account", [account.id])},
      current_setting('synthetic.projected')::jsonb->>'budget_id'=${mapped("budget", [budget])},
      current_setting('synthetic.projected')::jsonb->'last_modified_by'='null'::jsonb,
      current_setting('synthetic.projected')::jsonb->>'last_modified_by_attribution_id'=eb_private.fn_portable_restore_actor_key(${target},'${id(4)}')::text,
      (SELECT payload=${json(account)} FROM eb_private.portable_restore_rows WHERE entity='account'),
      ${project("account", [account.id])}=current_setting('synthetic.projected')::jsonb,
      (SELECT count(*) FROM public.accounts);`),
    ).toBe("t|t|t|t|t|t|t|0");
  });
  it("maps selected inert alternatives and preserves their original source namespace", async () => {
    const inert = id(10100),
      origin = id(10101),
      oldActor = id(10102);
    const row = {
      id: inert,
      budget_id: budget,
      source_budget_id: origin,
      source_actor_id: oldActor,
    };
    expect(
      await last(`${stage({ account: [{ ...account, last_modified_by: null, last_modified_by_attribution_id: inert }], attribution: [row] })}${prepare}
   SELECT ${project("account", [account.id])}->>'last_modified_by_attribution_id'=${mapped("attribution", [inert])},
    ${project("attribution", [inert])}->>'source_budget_id'='${origin}',${project("attribution", [inert])}->>'source_actor_id'='${oldActor}',
    (SELECT count(*) FROM eb_private.portable_restore_actor_ids);`),
    ).toBe("t|t|t|0");
  });
  it("projects actual captured flow and schedule references and composite budget guard keys", async () => {
    expect(
      await last(`${seed}${liveGraph}${captured}
   SELECT ${project("flow", [flowId])}->>'account_id'=${mapped("account", [accountId])},
    ${project("flow", [flowId])}->>'category_id'=${mapped("category", [categoryId])},
    ${project("schedule", [scheduleId])}->>'flow_id'=${mapped("flow", [flowId])},
    ${project("budget-guard", [budget])}->>'budget_id'=${mapped("budget", [budget])};`),
    ).toBe("t|t|t|t");
  });
  it("projects deleted historical identities without changing labels, timing or safe integer precision", async () => {
    expect(
      await last(`${seed}${historical}${captured}
   SELECT set_config('synthetic.projected',${project("history", [historyId])}::text,true);
   SELECT (current_setting('synthetic.projected')::jsonb->>'account_snapshot')::jsonb-'id'=${json(snapshotAccount)}-'id',
    (current_setting('synthetic.projected')::jsonb->>'category_snapshot')::jsonb-'id'=${json(snapshotCategory)}-'id',
    (current_setting('synthetic.projected')::jsonb->>'schedule_snapshot')::jsonb-ARRAY['id','flowId']=${json(snapshotSchedule)}-ARRAY['id','flowId'],
    (current_setting('synthetic.projected')::jsonb->>'schedule_snapshot')::jsonb->>'id'=current_setting('synthetic.projected')::jsonb->>'schedule_id',
    (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.categories),(SELECT count(*) FROM public.schedules);`),
    ).toBe("t|t|t|t|0|0|0");
  });
  it("keeps projected history consistent with native live-reference CHECKs", async () => {
    expect(
      await last(`${seed}${liveGraph}${historical}
   UPDATE public.history SET account_id='${accountId}',category_id='${categoryId}',flow_id='${flowId}',live_schedule_id='${scheduleId}' WHERE id='${historyId}';
   ${captured}SELECT set_config('synthetic.projected',${project("history", [historyId])}::text,true);
   CREATE TEMP TABLE projected_history (LIKE public.history INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
   DO $native$ DECLARE columns text;row_value jsonb:=current_setting('synthetic.projected')::jsonb;BEGIN
    SELECT string_agg(quote_ident(key),',' ORDER BY key) INTO columns FROM jsonb_each(eb_private.fn_portable_row_profile()->'history'->'columns');
    row_value:=row_value||jsonb_build_object('account_snapshot',(row_value->>'account_snapshot')::jsonb,
      'category_snapshot',(row_value->>'category_snapshot')::jsonb,'schedule_snapshot',(row_value->>'schedule_snapshot')::jsonb);
    EXECUTE format('INSERT INTO pg_temp.projected_history (%s) SELECT %s FROM jsonb_populate_record(NULL::public.history,$1)',columns,columns) USING row_value;
   END $native$;
   SELECT account_id::text=account_snapshot->>'id',category_id::text=category_snapshot->>'id',flow_id::text=schedule_snapshot->>'flowId',schedule_id::text=schedule_snapshot->>'id' FROM projected_history;`),
    ).toBe("t|t|t|t");
  });
  it("maps historical transfer and parent identities while preserving their distinctness", async () => {
    const category = {
      ...snapshotCategory,
      type: "transfer",
      parent: { id: id(10200), name: "Synthetic parent", iconName: null },
    };
    const transfer = {
      ...snapshotAccount,
      id: id(10201),
      name: "Synthetic destination",
      type: "savings",
    };
    expect(
      await last(`${seed}${historical}UPDATE public.history SET category_snapshot=${json(category)},transfer_snapshot=${json(transfer)} WHERE id='${historyId}';
   ${captured}SELECT set_config('synthetic.projected',${project("history", [historyId])}::text,true);
   SELECT (current_setting('synthetic.projected')::jsonb->>'category_snapshot')::jsonb->'parent'->>'id'=eb_private.fn_portable_restore_history_key(${target},'category','${id(10200)}')::text,
    (current_setting('synthetic.projected')::jsonb->>'transfer_snapshot')::jsonb->>'id'=eb_private.fn_portable_restore_history_key(${target},'account','${id(10201)}')::text,
    (current_setting('synthetic.projected')::jsonb->>'transfer_snapshot')::jsonb->>'id'<>(current_setting('synthetic.projected')::jsonb->>'account_snapshot')::jsonb->>'id';`),
    ).toBe("t|t|t");
  });
  it("remaps explicit occurrence overrides while retaining null and scalar overrides", async () => {
    const patch = {
      accountId,
      categoryId,
      transferToAccountId: null,
      name: "Synthetic occurrence",
      amount: 9007199254740991,
    };
    expect(
      await last(`${seed}${liveGraph}
   INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES('${changeId}','${budget}','${flowId}','${scheduleId}',1,${json(patch)});
   ${captured}SELECT set_config('synthetic.patch',(${project("occurrence-change", [changeId])}->>'patch'),true);
   SELECT current_setting('synthetic.patch')::jsonb->>'accountId'=${mapped("account", [accountId])},
    current_setting('synthetic.patch')::jsonb->>'categoryId'=${mapped("category", [categoryId])},
    current_setting('synthetic.patch')::jsonb-ARRAY['accountId','categoryId']=${json(patch)}-ARRAY['accountId','categoryId'];`),
    ).toBe("t|t|t");
  });
  it("refuses an occurrence override reference missing from its selected source", async () => {
    expect(
      await last(`${seed}${liveGraph}
   INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES('${changeId}','${budget}','${flowId}','${scheduleId}',1,${json({ accountId: id(10999) })});
   ${captured}${invalid(project("occurrence-change", [changeId]))}SELECT count(*) FROM public.occurrence_changes;`),
    ).toBe("1");
  });
  it("requires fresh bank authorization while preserving a deliberately disabled connection", async () => {
    expect(
      await last(`${seed}
   INSERT INTO public.bank_connections(id,budget_id,owner_user_id,secret_ref,state) VALUES('${id(10300)}','${budget}','${id(4)}','${id(10301)}','ready'),('${id(10302)}','${budget}',NULL,NULL,'disabled');
   ${captured}SELECT ${project("bank-connection", [id(10300)])}->>'owner_user_id'='${id(1)}',
    ${project("bank-connection", [id(10300)])}->>'state'='needs-auth',NOT ${project("bank-connection", [id(10300)])} ? 'secret_ref',
    ${project("bank-connection", [id(10302)])}->>'state'='disabled',${project("bank-connection", [id(10302)])}->'owner_user_id'='null'::jsonb;`),
    ).toBe("t|t|t|t|t");
  });
  it("maps file-object budget scope even without a catalog foreign key", async () => {
    expect(
      await last(`${seed}${imageSeed}${captured}
   SELECT bool_and(eb_private.fn_portable_restore_project_budget_row(${target},entity,source_key)->>'budget_id'=${mapped("budget", [budget])}) FROM eb_private.portable_restore_rows WHERE entity='file-object';`),
    ).toBe("t");
  });
  it("refuses missing mappings, missing rows, personal scope and foreign or expired callers", async () => {
    expect(
      await last(`${stage({ account: [account] })}${invalid(project("account", [account.id]))}
   SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);${invalid(project("account", [account.id]))}
   SELECT eb_private.fn_portable_restore_actor_map(${target});${invalid(project("account", [id(10999)]))}${invalid(project("users", [id(1)]))}
   ${auth(2)}${refuse(`PERFORM ${project("account", [account.id])}`, "42501", "EB_DENIED")}${auth()}
   UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
   ${refuse(`PERFORM ${project("account", [account.id])}`, "55000", "EB_RECOVERY_FAILED")}SELECT count(*) FROM public.accounts;`),
    ).toBe("0");
    expect(
      await last(
        `${stage({ "user-settings": [settings] }, true)}${prepare}${invalid(project("user-settings", [id(1)]))}SELECT count(*) FROM public.accounts;`,
      ),
    ).toBe("0");
  });
  it("maps actual receipt posting composite keys and their shared parent receipt", async () => {
    const receipt = id(10400),
      line = id(10401),
      posting = id(10402);
    expect(
      await last(`${seed}
    INSERT INTO public.receipts(id,budget_id,currency) VALUES('${receipt}','${budget}','JPY');
    INSERT INTO public.receipt_lines(id,budget_id,receipt_id,line_number,raw_text,total_price) VALUES('${line}','${budget}','${receipt}',1,'Synthetic receipt item',123);
    INSERT INTO public.receipt_postings(id,budget_id,receipt_id,amount,state) VALUES('${posting}','${budget}','${receipt}',123,'inert');
    INSERT INTO public.receipt_posting_lines(posting_id,budget_id,receipt_id,line_id,amount) VALUES('${posting}','${budget}','${receipt}','${line}',123);
    ${captured}SELECT ${project("receipt-posting-line", [posting, line])}->>'receipt_id'=${mapped("receipt", [receipt])},
     ${project("receipt-posting-line", [posting, line])}->>'line_id'=${mapped("receipt-line", [line])},
     ${project("receipt-posting-line", [posting, line])}->>'posting_id'=${mapped("receipt-posting", [posting])},
     ${project("receipt-posting-line", [posting, line])}->>'amount'='123';`),
    ).toBe("t|t|t|t");
  });
  it("retains required request attribution as one shared inert actor", async () => {
    expect(
      await last(`${seed}
    INSERT INTO public.package_reads(id,budget_id,actor_id,photo_sha256,provider_model) VALUES('${id(10500)}','${budget}','${id(4)}',repeat('a',64),'synthetic-capability');
    INSERT INTO public.receipt_sync_proposals(id,budget_id,requested_by,input_revision,input_sha256,schema_version,taxonomy_version,currency,provider_model,proposal,expires_at)
      VALUES('${id(10501)}','${budget}','${id(4)}',1,repeat('b',64),1,1,'JPY','synthetic-capability',${json(emptyReceiptProposal())},clock_timestamp()+interval '1 hour');
    ${captured}SELECT ${project("package-read", [id(10500)])}->'actor_id'='null'::jsonb,
     ${project("receipt-sync-proposal", [id(10501)])}->'requested_by'='null'::jsonb,
     ${project("package-read", [id(10500)])}->>'actor_attribution_id'=${project("receipt-sync-proposal", [id(10501)])}->>'requested_by_attribution_id',
     ${project("receipt-sync-proposal", [id(10501)])}->>'requested_by_attribution_id'=eb_private.fn_portable_restore_actor_key(${target},'${id(4)}')::text;`),
    ).toBe("t|t|t|t");
  });
  it("separates equal original IDs by source budget and authorizes every selected stage", async () => {
    expect(
      await last(`${stage({ account: [account] })}SELECT set_config('synthetic.first',${target}::text,true);
    ${stage({ account: [{ ...account, budget_id: id(21) }] }, false, id(10600), id(21))}
    SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.first')::uuid]);SELECT eb_private.fn_portable_restore_actor_map(${target});
    DO $distinct$ BEGIN IF eb_private.fn_portable_restore_project_budget_row(current_setting('synthetic.first')::uuid,'account',${json([account.id])})->>'id'=${project("account", [account.id])}->>'id' THEN RAISE EXCEPTION 'Synthetic source budgets merged';END IF;END $distinct$;
    UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=current_setting('synthetic.first')::uuid;
    ${refuse(`PERFORM ${project("account", [account.id])}`, "55000", "EB_RECOVERY_FAILED")}SELECT count(*) FROM public.accounts;`),
    ).toBe("0");
  });
  it("rejects unrecognized and invalid occurrence JSON at the projection boundary", async () => {
    for (const patch of [
      { unknownReference: accountId },
      { accountId: "invalid" },
      { amount: -1 },
    ]) {
      expect(
        await last(`${seed}${liveGraph}
     INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES('${changeId}','${budget}','${flowId}','${scheduleId}',1,${json(patch)});
     ${captured}${invalid(project("occurrence-change", [changeId]))}SELECT count(*) FROM public.occurrence_changes;`),
      ).toBe("1");
    }
  });
  it("keeps projection private and uses an invoker with a hardened search path", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_portable_restore_project_budget_row(uuid,text,jsonb)','EXECUTE')`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='eb_private.fn_portable_restore_project_budget_row(uuid,text,jsonb)'::regprocedure`,
      ),
    ).toBe("t|t");
  });
});
