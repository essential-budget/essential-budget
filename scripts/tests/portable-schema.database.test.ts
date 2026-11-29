import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { verifyPortableSchemaInventory } from "../policy/portable-schema.js";
import { z } from "zod";
const inventory: unknown = JSON.parse(
  readFileSync("supabase/portable-inventory.json", "utf8"),
);
const primaryKeys = z.record(z.string(), z.array(z.string()));
describe("portable inventory against the actual hosted catalog", () => {
  let database: DisposableDatabase;
  const catalog = async (): Promise<unknown> =>
    JSON.parse(
      await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("classifies every table and column and binds each exported primary key", async () => {
    const result = verifyPortableSchemaInventory(inventory, await catalog());
    const keys = primaryKeys.parse(
      JSON.parse(
        await database.sql(`SELECT jsonb_object_agg(name,keys) FROM (
      SELECT n.nspname||'.'||c.relname AS name,jsonb_agg(a.attname ORDER BY k.position) AS keys
      FROM pg_constraint p JOIN pg_class c ON c.oid=p.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY k(number,position)
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.number
      WHERE p.contype='p' AND n.nspname IN ('public','eb_private') GROUP BY n.nspname,c.relname) q;`),
      ),
    );
    for (const table of result.tables)
      if (table.scope !== "excluded")
        expect(table.key, `${table.schema}.${table.table}`).toEqual(
          keys[`${table.schema}.${table.table}`],
        );
    expect(
      result.tables.find((table) => table.table === "bank_connections"),
    ).toMatchObject({ omit: { secret_ref: "credentials" } });
    expect(
      result.tables.find((table) => table.table === "budget_guards"),
    ).toMatchObject({
      columns: { currency_locked: "bool" },
      omit: { lock_revision: "operational-state" },
    });
    for (const name of [
      "users",
      "instance_members",
      "budget_access",
      "invitations",
      "invitation_blocks",
      "personal_secret_bindings",
      "personal_secret_authorizations",
      "instance_email_settings",
      "instance_email_configuration_receipts",
      "instance_credential_generations",
      "instance_credential_statements",
      "instance_invitation_emails",
      "instance_invitation_enrollments",
      "instance_member_reset_attempts",
      "instance_member_resets",

      "push_subscriptions",
      "jobs",
      "mutation_receipts",
      "release_ledger",
      "upgrade_lease",
      "upgrade_function_stage",
    ])
      expect(result.tables.find((table) => table.table === name)).toMatchObject(
        { scope: "excluded" },
      );
  });
  it("refuses a newly added unclassified field in a disposable schema", async () => {
    try {
      await database.sql(
        "ALTER TABLE public.accounts ADD COLUMN synthetic_private_value text;",
      );
      const changed = await catalog();
      expect(() => verifyPortableSchemaInventory(inventory, changed)).toThrow(
        "Portable column inventory mismatch",
      );
    } finally {
      await database.sql(
        "ALTER TABLE public.accounts DROP COLUMN synthetic_private_value;",
      );
    }
  });
  it("binds every retained budget column to an explicit fixed serializer", async () => {
    const result = verifyPortableSchemaInventory(inventory, await catalog());
    for (const routine of [
      "eb_private.fn_backup_snapshot_capture(uuid,uuid,bigint)",
      "eb_private.fn_backup_capacity_required(uuid)",
    ]) {
      const definition = await database.sql(
        `SELECT pg_get_functiondef('${routine}'::regprocedure);`,
      );
      expect(definition).toContain(
        "FROM eb_private.backup_source_rows WHERE source_budget_id=",
      );
    }
    const definition = await database.sql(
      "\\set QUIET on\nBEGIN;SET LOCAL search_path=pg_catalog;SELECT pg_get_viewdef('eb_private.backup_source_rows'::regclass,true);ROLLBACK;",
    );
    const sources = definition.split("UNION ALL");
    const exported = result.tables.filter(
      (table) => table.scope === "budget" || table.scope === "dual",
    );
    expect(sources).toHaveLength(exported.length);
    for (const table of exported) {
      if (table.scope === "excluded")
        throw new Error("Unexpected excluded serializer");
      const source = sources.find((line) =>
        line.includes(`${table.schema}.${table.table} r`),
      );
      expect(source, table.table).toBeDefined();
      const fields = Array.from(
        source!.matchAll(
          /'([a-z][a-z0-9_]*)',\s*(?:(?:r|b)\.|COALESCE\(r\.|to_char\(\(r\.)/g,
        ),
        (match) => match[1],
      );
      expect(fields.toSorted(), table.table).toEqual(
        Object.keys(table.columns)
          .filter((column) => !Object.hasOwn(table.omit, column))
          .toSorted(),
      );
      expect(source).toContain(`'${table.entity}'::text AS entity`);
    }
  });
  it("refuses a newly added table even when its fields resemble retained content", async () => {
    try {
      await database.sql(
        "CREATE TABLE eb_private.synthetic_private_records(id uuid PRIMARY KEY, value text);",
      );
      const changed = await catalog();
      expect(() => verifyPortableSchemaInventory(inventory, changed)).toThrow(
        "Unclassified portable table",
      );
    } finally {
      await database.sql("DROP TABLE eb_private.synthetic_private_records;");
    }
    expect(
      verifyPortableSchemaInventory(inventory, await catalog()).tables,
    ).toHaveLength(117);
  });
});
