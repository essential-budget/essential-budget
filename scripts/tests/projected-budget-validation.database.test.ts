import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id } from "./mutation-fixture.js";
import { refuse, seed, remember } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  budgetRow,
  captureStage,
  invalid,
  pairing,
  product,
  runRestoreControl,
  stage,
  target,
  theme,
} from "./portable-restore-fixture.js";
const prepare = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `DO $project$ DECLARE r jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..20 LOOP r:=eb_private.fn_portable_restore_project_budget_step(${target},cursor_value);cursor_value:=(r->>'nextOffset')::bigint;IF r->>'state'='projected' THEN RETURN;END IF;END LOOP;RAISE EXCEPTION 'Synthetic projection incomplete';END $project$;`;
const validate = `eb_private.fn_portable_restore_validate_projected_budget(${target})`;
const provided = `eb_private.fn_portable_restore_projected_budget_rows(${target})`;
const noCopies =
  "SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND (relname LIKE 'portable_projected_%' OR relname LIKE 'portable_native_%');";
const smallAccount = { ...account, balance: "100" };
describe("native validation of complete projected budget rows", () => {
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
  it("synthesizes inert actors and validates their native referenced rows without live writes", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   SELECT set_config('synthetic.validation',${validate}::text,true);
   SELECT current_setting('synthetic.validation')::jsonb->>'sourceRows'='3',current_setting('synthetic.validation')::jsonb->>'generatedAttributions'='1',
    (SELECT count(*) FROM ${provided}),
    (SELECT value->'payload'->>'source_budget_id'='${budget}' AND value->'payload'->>'source_actor_id'='${id(4)}' FROM ${provided} r(value) WHERE value->>'kind'='attribution'),
    (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.budget_attributions),(SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access);`),
    ).toBe("t|t|4|t|0|0|6|4");
    expect(
      await last(
        `${stage({ account: [account] })}${prepare}${project}SELECT ${validate};${noCopies}`,
      ),
    ).toBe("0");
  });
  it.each([true, false])(
    "respects selected attribution origin reuse: %s",
    async (sameOrigin) => {
      const row = {
        id: id(14000),
        budget_id: budget,
        source_budget_id: sameOrigin ? budget : id(14001),
        source_actor_id: id(4),
      };
      expect(
        await last(`${stage({ account: [account], attribution: [row] })}${prepare}${project}
   SELECT ${validate}->>'generatedAttributions',(SELECT count(*) FROM ${provided} r(value) WHERE value->>'kind'='attribution');`),
      ).toBe(sameOrigin ? "0|1" : "1|2");
    },
  );
  it("refuses incomplete durable projection and altered source inventories", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${invalid(validate)}${invalid(`(SELECT count(*) FROM ${provided})`)}
   ${project}UPDATE eb_private.portable_restore_sessions SET manifest=jsonb_set(manifest,'{contents,account}','2') WHERE id=${target};
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
  });
  it("refuses altered stored payloads and keys before native validation", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{name}','"Altered"') WHERE stage_id=${target} AND entity='account';
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET projected_key='["unexpected"]' WHERE stage_id=${target} AND entity='account';
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
  });
  it("rechecks actual native CHECKs and unique indexes after projection", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{name}','""'),projected_payload=jsonb_set(projected_payload,'{name}','""') WHERE stage_id=${target} AND entity='account';
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${stage({ account: [smallAccount, { ...smallAccount, id: id(14010), name: "Another synthetic account" }] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{name}','"Same synthetic name"'),projected_payload=jsonb_set(projected_payload,'{name}','"Same synthetic name"') WHERE stage_id=${target} AND entity='account';
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
  });
  it("rejects value-changing numeric typmod coercion", async () => {
    expect(
      await last(`${stage({ "product-record": [{ ...product, size_quantity: "1", size_unit: "oz", size_provenance: "typed" }] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{size_quantity}','"1.0000000001"'),projected_payload=jsonb_set(projected_payload,'{size_quantity}','"1.0000000001"') WHERE stage_id=${target} AND entity='product-record';
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
  });
  it("validates scoped alternate-key references and rejects unrelated live substitutes", async () => {
    expect(
      await last(
        `${stage({ "product-record": [product], "product-pairing": [pairing] })}${prepare}${project}SELECT ${validate}->>'sourceRows';`,
      ),
    ).toBe("4");
    expect(
      await last(`${stage({ "product-record": [product], "product-pairing": [pairing] })}${prepare}${project}
   UPDATE eb_private.portable_restore_rows SET payload=jsonb_set(payload,'{gtin}','"00000000000024"'),projected_payload=jsonb_set(projected_payload,'{gtin}','"00000000000024"') WHERE stage_id=${target} AND entity='product-pairing';
   INSERT INTO public.product_records(budget_id,gtin,gtin_provenance) VALUES('${budget}','00000000000024','typed');
   ${invalid(validate)}SELECT count(*) FROM public.product_records;`),
    ).toBe("1");
  });
  it("preserves exact nested JSON numeric values in native copies", async () => {
    expect(
      await last(`${seed}
   ALTER TABLE public.source_identities ADD CONSTRAINT synthetic_exact_json CHECK(canonical_content->'exact'='90071992547409931234567890'::jsonb AND canonical_content->'literal'='null'::jsonb);
   INSERT INTO public.source_identities(id,budget_id,source,source_key,source_account_key,canonical_content) VALUES('${id(14020)}','${budget}','file','synthetic-row','synthetic-account','{"exact":90071992547409931234567890,"literal":null}');
   ${remember}${captureStage}${prepare}${project}
   SELECT ${validate}->>'sourceRows';`),
    ).toBe("3");
  });
  it("refuses unknown native schema and occupied destination IDs", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   ALTER TABLE public.accounts ADD COLUMN synthetic_unknown text;
   ${invalid(validate)}${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   INSERT INTO public.accounts(id,budget_id,name,type) SELECT destination_id,'${budget}','Synthetic occupied destination','checking' FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='account';
   ${refuse(`PERFORM ${validate}`, "40001", "EB_CONFLICT")}SELECT count(*) FROM public.accounts;`),
    ).toBe("1");
  });
  it("keeps personal asset dependencies unpublished until their projection is available", async () => {
    expect(
      await last(`${stage({ budget: [{ ...budgetRow, theme_id: theme.id }] })}SELECT set_config('synthetic.budget_stage',${target}::text,true);
   ${stage({ "user-theme": [theme] }, true, id(14030))}SELECT set_config('synthetic.personal_stage',${target}::text,true);
   SELECT set_config('synthetic.restore',current_setting('synthetic.budget_stage'),true);
   SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},current_setting('synthetic.personal_stage')::uuid]);${project}
   ${invalid(validate)}SELECT count(*) FROM public.user_themes;`),
    ).toBe("0");
  });
  it("rolls back late native-validation expiry and cleans owned temporary relations", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   CREATE FUNCTION eb_private.synthetic_native_expiry() RETURNS boolean LANGUAGE plpgsql AS $expiry$ BEGIN
    UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};RETURN true;END $expiry$;
   ALTER TABLE public.accounts ADD CONSTRAINT synthetic_native_expiry CHECK(eb_private.synthetic_native_expiry());
   ${refuse(`PERFORM ${validate}`, "55000", "EB_RECOVERY_FAILED")}
   DO $lease$ BEGIN IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_sessions WHERE id=${target} AND expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'Synthetic lease rollback missing';END IF;END $lease$;${noCopies}`),
    ).toBe("0");
  });
  it("rejects foreign and expired reads and preserves unrelated temporary objects", async () => {
    expect(
      await last(`${stage({ account: [account] })}${prepare}${project}
   CREATE TEMP TABLE unrelated_restore_notes(note text);INSERT INTO unrelated_restore_notes VALUES('Synthetic retained note');
   ${auth(2)}${refuse(`PERFORM ${validate}`, "42501", "EB_DENIED")}${auth()}SELECT ${validate};
   UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};
   ${refuse(`PERFORM ${validate}`, "55000", "EB_RECOVERY_FAILED")}SELECT note FROM unrelated_restore_notes;`),
    ).toBe("Synthetic retained note");
  });
  it("keeps both native projection routines private and hardened", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_portable_restore_projected_budget_rows(uuid)','EXECUTE'),has_function_privilege('${role}','eb_private.fn_portable_restore_validate_projected_budget(uuid)','EXECUTE')`,
        ),
      ).toBe("f|f");
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_proc WHERE oid IN ('eb_private.fn_portable_restore_projected_budget_rows(uuid)'::regprocedure,'eb_private.fn_portable_restore_validate_projected_budget(uuid)'::regprocedure) AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']`,
      ),
    ).toBe("2");
  });
});
