import { personalExportSeed as seed } from "./personal-export-fixture.js";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { personalPortableKinds } from "../../packages/core/src/portable-manifest.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { verifyPortableSchemaInventory } from "../policy/portable-schema.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { auth, quote, runRestoreControl } from "./portable-restore-fixture.js";
const source = "eb_private.fn_personal_export_source";
const rows = (device = "") =>
  `(SELECT value->>'entity' AS entity,value->>'payload' AS payload FROM ${source}(${device}) value) source_rows`;
const device = {
  language: "es",
  formatLocale: "es-MX",
  theme: "dark",
  fontScale: 1.375,
};

describe("closed personal export source and explicit device choices", () => {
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

  it("serializes all thirteen current-user kinds without other users or operational resources", async () => {
    const value = await last(
      `${seed}SELECT string_agg(entity,',' ORDER BY entity) FROM ${rows()};`,
    );
    expect(value).toBe([...personalPortableKinds].sort().join(","));
    expect(
      await last(
        `${seed}SELECT count(*) FROM ${rows()} WHERE payload LIKE '%${id(2)}%' OR payload LIKE '%access_token%' OR payload LIKE '%secret_ref%';`,
      ),
    ).toBe("0");
  });
  it("excludes named nonexpiring invitation identity and target email from personal recovery", async () => {
    expect(
      await last(`${seed}INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
      VALUES('${id(50040)}','named','${id(20)}','view','${id(2)}','${id(1)}','private-invite@example.invalid',NULL);
      SELECT count(*) FROM ${rows()} WHERE entity LIKE '%invitation%' OR payload LIKE '%private-invite@example.invalid%' OR payload LIKE '%${id(50040)}%';`),
    ).toBe("0");
  });
  it("binds every retained personal field to its explicit fixed serializer", async () => {
    const catalog: unknown = JSON.parse(
      await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
    );
    const inventory: unknown = JSON.parse(
      readFileSync("supabase/portable-inventory.json", "utf8"),
    );
    const tables = verifyPortableSchemaInventory(
      inventory,
      catalog,
    ).tables.filter((t) => t.scope === "personal" || t.scope === "dual");
    const definition = await database.sql(
      "SELECT pg_get_functiondef('eb_private.fn_personal_export_rows(uuid)'::regprocedure)",
    );
    const sources = definition
      .split("\n")
      .filter((line) => line.includes("AS payload FROM "));
    expect(sources).toHaveLength(13);
    for (const table of tables) {
      if (table.scope === "excluded")
        throw new Error("Unexpected excluded source");
      const row = sources.find((line) =>
        line.includes(
          `AS payload FROM ${table.schema}.${table.table} r WHERE `,
        ),
      );
      expect(row).toBeDefined();
      const columns = Array.from(
        row!.matchAll(/'([a-z][a-z0-9_]*)',(?:r\.|to_char\(r\.)/g),
        (match) => match[1],
      );
      expect(columns.toSorted()).toEqual(
        Object.keys(table.columns)
          .filter((c) => !Object.hasOwn(table.omit, c))
          .sort(),
      );
      expect(row).toContain(`SELECT '${table.entity}'::text AS entity`);
    }
  });
  it("preserves integer, decimal, Unicode, JSON and microsecond values independently of database timezone", async () => {
    const query = `${seed}UPDATE public.user_settings SET version=9007199254740991,updated_at='2026-01-02T03:04:05.654321Z',chart_preferences='{"value":9007199254740993.12345678}';
      SELECT payload::jsonb->>'version',payload::jsonb->>'updated_at',payload::jsonb->>'chart_preferences' FROM ${rows()} WHERE entity='user-settings';`;
    expect(await last("SET LOCAL timezone='Pacific/Auckland';" + query)).toBe(
      '9007199254740991|2026-01-02T03:04:05.654321Z|{"value": 9007199254740993.12345678}',
    );
    expect(
      await last(
        `${seed}SELECT payload::jsonb->>'name',payload::jsonb->>'size_quantity',payload::jsonb->>'pack_count' FROM ${rows()} WHERE entity='product-record';`,
      ),
    ).toBe("Synthetic á🌲|123.12345678|9007199254740991");
  });
  it("overlays explicit browser choices while preserving unrelated settings and live data", async () => {
    expect(
      await last(`${seed}UPDATE public.user_settings SET timezone='America/New_York',display_preferences='{"version":1,"budgetDestination":{"kind":"calendar"},"fontScale":1.8}';
      SELECT payload::jsonb->>'interface_language',payload::jsonb->>'format_locale',payload::jsonb->>'appearance',payload::jsonb->>'timezone',
        (payload::jsonb->>'display_preferences')::jsonb->>'fontScale',(payload::jsonb->>'display_preferences')::jsonb->'budgetDestination'->>'kind',
        (SELECT interface_language FROM public.user_settings WHERE user_id='${id(1)}') FROM ${rows(json(device))} WHERE entity='user-settings';`),
    ).toBe("es|es-MX|dark|America/New_York|1.375|calendar|en");
  });
  it("preserves server preferences when device choices are absent and distinguishes an unspecified device scale", async () => {
    expect(
      await last(`${seed}UPDATE public.user_settings SET display_preferences='{"version":1,"fontScale":1.8}';
      SELECT (payload::jsonb->>'display_preferences')::jsonb->>'fontScale' FROM ${rows()} WHERE entity='user-settings';`),
    ).toBe("1.8");
    expect(
      await last(`${seed}UPDATE public.user_settings SET display_preferences='{"version":1,"fontScale":1.8}';
      SELECT payload::jsonb->>'appearance',((payload::jsonb->>'display_preferences')::jsonb ? 'fontScale') FROM ${rows(json({ language: "en", formatLocale: "en-US", theme: "system" }))} WHERE entity='user-settings';`),
    ).toBe("device|f");
  });
  it("rejects malformed or authority-bearing device settings", async () => {
    expect(
      await last(
        `${seed}${[null, [], {}, { ...device, actorId: id(2) }, { ...device, fontScale: 0.749999 }, { ...device, fontScale: 2.000001 }, { ...device, fontScale: "1" }, { ...device, fontScale: null }, { ...device, theme: "automatic" }, { ...device, language: "fr" }, { ...device, formatLocale: "../en" }].map((value) => refuse(`PERFORM * FROM ${source}(${json(value)})`, "22023", "EB_INVALID_INPUT")).join("\n")}SELECT count(*) FROM public.user_settings WHERE user_id='${id(1)}';`,
      ),
    ).toBe("1");
  });
  it("refuses corrupt saved display data and missing settings rather than silently dropping them", async () => {
    expect(
      await last(
        `${seed}UPDATE public.user_settings SET display_preferences='{"fontScale":1}';${refuse(`PERFORM * FROM ${source}()`, "22023", "EB_RECOVERY_INVALID")}DELETE FROM public.user_settings WHERE user_id='${id(1)}';${refuse(`PERFORM * FROM ${source}()`, "22023", "EB_RECOVERY_INVALID")}SELECT count(*) FROM public.user_settings WHERE user_id='${id(1)}';`,
      ),
    ).toBe("0");
  });
  it("refuses credential-bearing provider preferences without altering the user's stored value", async () => {
    const stored = { version: 1, apiKey: "synthetic-private-value" };
    expect(
      await last(`${seed}UPDATE public.user_settings SET provider_preferences=${json(stored)};
      ${refuse(`PERFORM * FROM ${source}()`, "22023", "EB_RECOVERY_INVALID")}
      SELECT provider_preferences=${json(stored)} FROM public.user_settings WHERE user_id='${id(1)}';`),
    ).toBe("t");
  });
  it("requires current actual session authority before reading", async () => {
    expect(
      await last(
        `${seed}DELETE FROM auth.sessions WHERE id='${id(101)}';${refuse(`PERFORM * FROM ${source}()`, "42501", "EB_UNAUTHENTICATED")}SELECT count(*) FROM public.backup_generations;`,
      ),
    ).toBe("0");
    expect(
      await last(
        `${seed}DELETE FROM public.instance_members WHERE user_id='${id(1)}';${refuse(`PERFORM * FROM ${source}()`, "42501", "EB_MEMBERSHIP_REQUIRED")}SELECT count(*) FROM public.backup_generations;`,
      ),
    ).toBe("0");
  });
  it("fails closed on schema drift", async () => {
    expect(
      await last(
        `${seed}ALTER TABLE public.user_settings ADD COLUMN synthetic_private_value text;${refuse(`PERFORM * FROM ${source}()`, "55000", "EB_SNAPSHOT_SCHEMA_CHANGED")}SELECT count(*) FROM public.backup_generations;`,
      ),
    ).toBe("0");
  });
  it("excludes operational backup objects and unfinished uploads but refuses confirmed personal documents", async () => {
    const objects = `INSERT INTO public.file_objects(id,owner_user_id,kind,state,mime_type,sha256,byte_size,confirmed_at)
      VALUES('${id(50011)}','${id(1)}','archive-part','confirmed','application/octet-stream',repeat('c',64),100,clock_timestamp()),
      ('${id(50012)}','${id(1)}','encrypted-key','confirmed','application/octet-stream',repeat('d',64),100,clock_timestamp()),
      ('${id(50013)}','${id(1)}','document','pending','application/pdf',repeat('e',64),100,NULL);`;
    expect(
      await last(
        `${seed}${objects}SELECT count(*) FROM ${rows()} WHERE entity='file-object';`,
      ),
    ).toBe("1");
    expect(
      await last(
        `${seed}${objects}UPDATE public.file_objects SET state='confirmed',confirmed_at=clock_timestamp() WHERE id='${id(50013)}';${refuse(`PERFORM * FROM ${source}()`, "55000", "EB_DEPENDENCY_REQUIRED")}SELECT count(*) FROM public.backup_generations;`,
      ),
    ).toBe("0");
  });
  it("rejects session expiry reached after reading rows and composing device preferences", async () => {
    const delay = `PERFORM pg_sleep(greatest(0,extract(epoch FROM ((SELECT not_after FROM auth.sessions WHERE id='${id(101)}')-clock_timestamp())))::double precision+0.02);`;
    expect(
      await last(`${seed}DO $inject$ DECLARE definition text;BEGIN
      definition:=pg_get_functiondef('eb_private.fn_personal_export_device_settings(jsonb,jsonb)'::regprocedure);
      IF position('display:=display-' IN definition)=0 THEN RAISE EXCEPTION 'Missing exact instrumentation point';END IF;
      EXECUTE replace(replace(definition,'IMMUTABLE','VOLATILE'),'display:=display-',${quote(delay)}||'display:=display-');END $inject$;
      UPDATE auth.sessions SET not_after=clock_timestamp()+interval '500 milliseconds' WHERE id='${id(101)}';
      ${refuse(`PERFORM * FROM ${source}(${json(device)})`, "42501", "EB_UNAUTHENTICATED")}SELECT count(*) FROM public.backup_generations;`),
    ).toBe("0");
  });
  it("keeps all three source helpers closed to browser and service roles", async () => {
    expect(
      await database.sql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) AS roles(name)
      WHERE n.nspname='eb_private' AND p.proname LIKE 'fn_personal_export_%' AND has_function_privilege(roles.name,p.oid,'EXECUTE');`),
    ).toBe("0");
    expect(
      await database.sql(
        `BEGIN;${auth()}SET LOCAL ROLE authenticated;DO $denied$ BEGIN BEGIN PERFORM * FROM ${rows()};RAISE EXCEPTION 'Unexpected source access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $denied$;ROLLBACK;`,
      ),
    ).toContain("ROLLBACK");
  });
});
