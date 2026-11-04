import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { seed, remember } from "./backup-snapshot-fixture.js";
import {
  captureStage,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";

const inert = id(8802),
  origin = id(8800),
  originalActor = id(8801),
  account = id(8803);
const attribution = `INSERT INTO public.budget_attributions(id,budget_id,source_budget_id,source_actor_id) VALUES('${inert}','${budget}','${origin}','${originalActor}');`;
const accountRow = `INSERT INTO public.accounts(id,budget_id,name,type,last_modified_by_attribution_id) VALUES('${account}','${budget}','Synthetic restored account','checking','${inert}');`;
const packageRead = (actor: string, archived: string) =>
  `INSERT INTO public.package_reads(id,budget_id,actor_id,actor_attribution_id,photo_sha256,provider_model) VALUES('${id(8810)}','${budget}',${actor},${archived},repeat('a',64),'synthetic-capability')`;
const proposal = (
  actor: string,
  archived: string,
) => `INSERT INTO public.receipt_sync_proposals(budget_id,requested_by,requested_by_attribution_id,input_revision,input_sha256,schema_version,taxonomy_version,currency,provider_model,proposal,expires_at)
  VALUES('${budget}',${actor},${archived},1,repeat('b',64),1,1,'JPY','synthetic-capability','{}',clock_timestamp()+interval '1 hour')`;
const rejects = (statement: string, code = "23514") =>
  `DO $deny$ BEGIN BEGIN ${statement};EXCEPTION WHEN SQLSTATE '${code}' THEN RETURN;END;RAISE EXCEPTION 'Synthetic attribution refusal missing';END $deny$;`;

describe("inert historical budget actors and portable codecs", () => {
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

  it("keeps original actor identity inert and immutable without creating users or grants", async () => {
    expect(
      await last(`${attribution}${accountRow}
      ${rejects(`UPDATE public.budget_attributions SET source_actor_id='${id(1)}' WHERE id='${inert}'`)}
      ${rejects(`UPDATE public.budget_attributions SET source_budget_id='${budget}' WHERE id='${inert}'`)}
      SELECT (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),
        (SELECT count(*) FROM public.users WHERE id='${originalActor}'),
        (SELECT last_modified_by IS NULL AND last_modified_by_attribution_id='${inert}' FROM public.accounts WHERE id='${account}');`),
    ).toBe("6|4|0|t");
  });

  it("requires exactly one live or inert actor for observations and proposals", async () => {
    expect(
      await last(`${attribution}
      ${rejects(packageRead("NULL", "NULL"))}${rejects(packageRead(`'${id(1)}'`, `'${inert}'`))}
      ${packageRead("NULL", `'${inert}'`)};
      ${rejects(proposal("NULL", "NULL"))}${rejects(proposal(`'${id(1)}'`, `'${inert}'`))}
      ${proposal("NULL", `'${inert}'`)};SET CONSTRAINTS ALL IMMEDIATE;
      SELECT (SELECT actor_id IS NULL AND actor_attribution_id='${inert}' FROM public.package_reads),
        (SELECT requested_by IS NULL AND requested_by_attribution_id='${inert}' FROM public.receipt_sync_proposals);`),
    ).toBe("t|t");
  });

  it("preserves requester uniqueness for both live and historical actors", async () => {
    expect(
      await last(`${attribution}${proposal("NULL", `'${inert}'`)};
      ${rejects(proposal("NULL", `'${inert}'`), "23505")}${proposal(`'${id(1)}'`, "NULL")};
      ${rejects(proposal(`'${id(1)}'`, "NULL"), "23505")}
      SELECT count(*) FROM public.receipt_sync_proposals;`),
    ).toBe("2");
  });

  it("rejects foreign-budget attribution and missing budget scope", async () => {
    expect(
      await last(`${attribution}INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','JPY');
      ${rejects(`INSERT INTO public.accounts(budget_id,name,type,last_modified_by_attribution_id) VALUES('${id(21)}','Foreign attribution','checking','${inert}');SET CONSTRAINTS ALL IMMEDIATE`, "23503")}
      DO $scope$ DECLARE violated text;BEGIN BEGIN
        INSERT INTO public.access_audit(actor_attribution_id,action) VALUES('${inert}','grant');
        EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS violated=CONSTRAINT_NAME;
        IF violated='ck_access_audit_actor_id_attribution' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Synthetic attribution scope refusal missing';END $scope$;
      SELECT count(*) FROM public.accounts;`),
    ).toBe("0");
  });

  it("prevents orphaning required history while permitting complete budget deletion", async () => {
    expect(
      await last(`${attribution}${accountRow}${packageRead("NULL", `'${inert}'`)};
      ${rejects(`DELETE FROM public.budget_attributions WHERE id='${inert}';SET CONSTRAINTS ALL IMMEDIATE`, "23503")}
      DELETE FROM public.budgets WHERE id='${budget}';SET CONSTRAINTS ALL IMMEDIATE;
      SELECT (SELECT count(*) FROM public.budget_attributions),(SELECT count(*) FROM public.package_reads),(SELECT count(*) FROM public.accounts);`),
    ).toBe("0|0|0");
  });

  it("records a new authenticated mutation actor after editing a restored account", async () => {
    const command = {
      command: "account.update",
      requestId: id(8820),
      budgetId: budget,
      accountId: account,
      expectedVersion: 1,
      patch: { name: "Synthetic current edit" },
    };
    expect(
      await last(`${attribution}${accountRow}${claims(2)}
      SELECT public.fn_account_mutate(${json(command)});RESET ROLE;
      SELECT last_modified_by='${id(2)}',last_modified_by_attribution_id IS NULL,name FROM public.accounts WHERE id='${account}';`),
    ).toBe("t|t|Synthetic current edit");
  });

  it("captures every inert actor field and maps its selected dependency without creating authority", async () => {
    expect(
      await last(`${attribution}${accountRow}${packageRead("NULL", `'${inert}'`)};${proposal("NULL", `'${inert}'`)};
      ${seed}${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_validate(${target},ARRAY[${target}]);
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
      SELECT (SELECT count(*) FROM eb_private.backup_snapshot_rows WHERE entity='attribution'),
        (SELECT bool_and(eb_private.fn_portable_row_validate(entity,'budget',payload)=payload::jsonb) FROM eb_private.backup_snapshot_rows),
        eb_private.fn_portable_restore_key(${target},'attribution',${json([inert])})<>${json([inert])},
        (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access);`),
    ).toBe("1|t|t|6|4");
  });

  it("preserves origin namespaces and refuses explicitly conflicting update alternatives", async () => {
    expect(
      await last(`${attribution}${accountRow}
      ${rejects(`INSERT INTO public.budget_attributions(budget_id,source_budget_id,source_actor_id) VALUES('${budget}','${origin}','${originalActor}')`, "23505")}
      INSERT INTO public.budget_attributions(id,budget_id,source_budget_id,source_actor_id) VALUES('${id(8830)}','${budget}','${id(8831)}','${originalActor}');
      ${rejects(`UPDATE public.accounts SET last_modified_by='${id(1)}',last_modified_by_attribution_id='${id(8830)}' WHERE id='${account}'`)}
      UPDATE public.accounts SET last_modified_by=NULL WHERE id='${account}';
      SELECT (SELECT count(*) FROM public.budget_attributions),
        (SELECT last_modified_by IS NULL AND last_modified_by_attribution_id='${inert}' FROM public.accounts WHERE id='${account}');`),
    ).toBe("2|t");
  });

  it("rejects an unchecked historical checker and clears only superseded check attribution", async () => {
    expect(
      await last(`${attribution}
      INSERT INTO public.shopping_lists(id,budget_id,name) VALUES('${id(8840)}','${budget}','Synthetic restored list');
      ${rejects(`INSERT INTO public.shopping_items(id,budget_id,list_id,name,checked_by_attribution_id) VALUES('${id(8841)}','${budget}','${id(8840)}','Invalid unchecked item','${inert}')`)}
      INSERT INTO public.shopping_items(id,budget_id,list_id,name,checked,checked_at,checked_by_attribution_id,added_by_attribution_id,assigned_to_attribution_id)
        VALUES('${id(8841)}','${budget}','${id(8840)}','Synthetic restored item',true,'2026-01-01T01:02:03.123456Z','${inert}','${inert}','${inert}');
      UPDATE public.shopping_items SET note='Unrelated edit' WHERE id='${id(8841)}';
      DO $retained$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.shopping_items WHERE id='${id(8841)}' AND checked_by_attribution_id='${inert}' AND checked_at='2026-01-01T01:02:03.123456Z') THEN RAISE EXCEPTION 'Synthetic checker changed prematurely';END IF;END $retained$;
      INSERT INTO public.budget_attributions(id,budget_id,source_budget_id,source_actor_id) VALUES('${id(8842)}','${budget}','${origin}','${id(8843)}');
      ${rejects(`UPDATE public.shopping_items SET checked=false,checked_at=NULL,checked_by_attribution_id='${id(8842)}' WHERE id='${id(8841)}'`)}
      UPDATE public.shopping_items SET checked=false,checked_at=NULL WHERE id='${id(8841)}';
      SELECT NOT checked,checked_by IS NULL,checked_by_attribution_id IS NULL,added_by_attribution_id='${inert}',assigned_to_attribution_id='${inert}' FROM public.shopping_items WHERE id='${id(8841)}';`),
    ).toBe("t|t|t|t|t");
  });

  it("keeps inert fields unassignable by application DML and unrecognized mutation input", async () => {
    const command = {
      command: "account.create",
      requestId: id(8821),
      budgetId: budget,
      input: {
        name: "Untrusted attribution",
        lastModifiedByAttributionId: inert,
      },
    };
    expect(
      await last(`${attribution}${claims(2)}
      ${rejects(`INSERT INTO public.budget_attributions(budget_id,source_budget_id,source_actor_id) VALUES('${budget}','${origin}','${id(1)}')`, "42501")}
      ${rejects(`PERFORM public.fn_account_mutate(${json(command)})`, "22023")}
      RESET ROLE;SELECT count(*) FROM public.accounts;`),
    ).toBe("0");
  });

  it("binds all sixteen actor alternatives and denies direct table/function privileges", async () => {
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgfoid='eb_private.fn_replace_inert_attribution()'::regprocedure`,
      ),
    ).toBe("16");
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_constraint WHERE contype='f' AND confrelid='public.budget_attributions'::regclass`,
      ),
    ).toBe("16");
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_constraint WHERE contype='f' AND conrelid='public.budget_attributions'::regclass AND confrelid='public.users'::regclass`,
      ),
    ).toBe("0");
    expect(
      await database.sql(
        `SELECT relrowsecurity FROM pg_class WHERE oid='public.budget_attributions'::regclass`,
      ),
    ).toBe("t");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_table_privilege('${role}','public.budget_attributions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_function_privilege('${role}','eb_private.fn_guard_attribution_identity()','EXECUTE')`,
        ),
      ).toBe("f|f");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_replace_inert_attribution()','EXECUTE')`,
        ),
      ).toBe("f");
  });
});
