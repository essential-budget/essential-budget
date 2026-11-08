import { existsSync, readFileSync } from "node:fs";
import { format } from "prettier";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { renderDatabaseTypes } from "../policy/database-types.js";

// Named test variables are SQL literals inside disposable transactions, never live inputs.
const fixture = `
  INSERT INTO auth.users (id) VALUES ('00000000-0000-4000-8000-000000000001');
  INSERT INTO public.budgets (id, name, currency) VALUES
    ('00000000-0000-4000-8000-000000000010', 'Synthetic yen budget', 'JPY'),
    ('00000000-0000-4000-8000-000000000011', 'Synthetic dinar budget', 'BHD');
  INSERT INTO public.accounts (id, budget_id, name, type) VALUES
    ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000010', 'Synthetic checking', 'checking'),
    ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000011', 'Synthetic savings', 'savings');
  INSERT INTO public.categories (id, budget_id, name, type) VALUES
    ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010', 'Synthetic expense', 'expense');
  INSERT INTO public.flows (id, budget_id, account_id, category_id, name) VALUES
    ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000030', 'Synthetic flow');
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("consolidated baseline constraints and catalog", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    // Simulate explicit hosted defaults as well as PUBLIC grants.
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    await database.sql(`
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;`);
    const { manifest, sources } = readMigrations(process.cwd());
    // Exercise hosted manifest selection on a disposable PostgreSQL fixture.
    // This does not substitute for actual hosted identity/storage service tests.
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("reproduces committed hosted raw types including hosted-only routines", async () => {
    const catalog: unknown = JSON.parse(
      await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
    );
    const output = await format(renderDatabaseTypes(catalog), {
      parser: "typescript",
    });
    expect(output).toBe(
      readFileSync("packages/platform/src/hosted-database.types.ts", "utf8"),
    );
  });

  it("reproduces the separate local raw catalog without hosted-only routines", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      const catalog: unknown = JSON.parse(
        await local.sql(readFileSync("supabase/catalog.sql", "utf8")),
      );
      const output = await format(renderDatabaseTypes(catalog), {
        parser: "typescript",
      });
      expect(output).toBe(
        readFileSync("packages/platform/src/database.types.ts", "utf8"),
      );
      expect(
        await local.sql(
          "SELECT to_regprocedure('public.fn_image_cleanup_reconcile()') IS NULL",
        ),
      ).toBe("t");
    } finally {
      await local.dispose();
    }
  });

  it("reconciles every table and routine with a reviewed scope and test owner", async () => {
    const inventory = z
      .strictObject({
        format: z.literal(1),
        stage: z.literal("policy-invariants-in-progress"),
        families: z.array(
          z.strictObject({
            family: z.string().min(1),
            schema: z.enum(["public", "eb_private"]),
            scopeRule: z.string().min(1),
            test: z.string(),
            tables: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).min(1),
          }),
        ),
        functions: z.array(
          z.strictObject({
            name: z.string(),
            test: z.string(),
            hostedExecute: z.array(
              z.enum(["anon", "authenticated", "service_role"]),
            ),
          }),
        ),
      })
      .parse(
        JSON.parse(readFileSync("supabase/resource-inventory.json", "utf8")),
      );
    const tables = inventory.families.flatMap((family) =>
      family.tables.map((name) => `${family.schema}.${name}`),
    );
    expect(new Set(tables).size).toBe(tables.length);
    for (const entry of [...inventory.families, ...inventory.functions]) {
      expect(entry.test).toMatch(
        /^scripts\/tests\/[a-z-]+\.database\.test\.ts$/,
      );
      expect(existsSync(entry.test)).toBe(true);
    }
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_agg(n.nspname || '.' || c.relname ORDER BY n.nspname, c.relname)
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname IN ('public', 'eb_private') AND c.relkind IN ('r', 'p', 'v', 'm')`),
      ),
    ).toEqual(tables.sort());
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_agg(n.nspname || '.' || p.proname ORDER BY n.nspname, p.proname)
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname IN ('public', 'eb_private')`),
      ),
    ).toEqual(inventory.functions.map((entry) => entry.name).sort());
  });

  it("matches every runtime currency and precision without a USD-only default", async () => {
    const expected = Intl.supportedValuesOf("currency").map((code) => ({
      code,
      minor_digits: new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
      }).resolvedOptions().maximumFractionDigits,
    }));
    expect(
      JSON.parse(
        await database.sql(
          "SELECT jsonb_agg(to_jsonb(c) ORDER BY code) FROM public.currencies c",
        ),
      ),
    ).toEqual(expected);
    await database.sql(`BEGIN; ${fixture}
      ${reject("INSERT INTO public.budgets (name, currency) VALUES ('Synthetic unsupported', 'ZZZ')", "foreign_key_violation")}
      ${reject("INSERT INTO public.budgets (name) VALUES ('Synthetic missing currency')", "not_null_violation")}
      ROLLBACK;`);
  });

  it("retains all planner header modes, uncapped display preferences and reasoning choices", async () => {
    await database.sql(`BEGIN; ${fixture}
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.user_settings WHERE planner_header_type = 0 AND max_events_per_day = 5 AND ai_enabled AND ai_reasoning_level = 'low' AND display_preferences = '{}'::jsonb) THEN
          RAISE EXCEPTION 'Retained settings defaults changed';
        END IF;
      END $assert$;
      UPDATE public.user_settings SET planner_header_type = 5, max_events_per_day = NULL, ai_reasoning_level = 'minimal';
      UPDATE public.user_settings SET max_events_per_day = 501;
      ${reject("UPDATE public.user_settings SET planner_header_type = 6", "check_violation")}
      ${reject("UPDATE public.user_settings SET max_events_per_day = 0", "check_violation")}
      ${reject("UPDATE public.user_settings SET display_preferences = '[]'", "check_violation")}
      ROLLBACK;`);
  });

  it("enforces safe money bounds and same-budget account references", async () => {
    await database.sql(`BEGIN; ${fixture}
      UPDATE public.accounts SET balance = 9007199254740991 WHERE id = '00000000-0000-4000-8000-000000000020';
      UPDATE public.accounts SET balance = -9007199254740991 WHERE id = '00000000-0000-4000-8000-000000000020';
      ${reject("UPDATE public.accounts SET balance = 9007199254740992", "check_violation")}
      ${reject("UPDATE public.accounts SET balance = -9007199254740992", "check_violation")}
      ${reject("UPDATE public.flows SET account_id = '00000000-0000-4000-8000-000000000021'", "foreign_key_violation")}
      ${reject("UPDATE public.flows SET transfer_to_account_id = account_id", "check_violation")}
      ${reject("UPDATE public.flows SET version = 0", "check_violation")}
      ROLLBACK;`);
  });

  it("rejects malformed weekly/monthly selections and date bounds", async () => {
    const base =
      "INSERT INTO public.schedules (budget_id, flow_id, amount, kind, start_date, interval_every, weekdays, month_days) VALUES ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', 100, ";
    await database.sql(`BEGIN; ${fixture}
      ${base}'weekly', '2024-02-29', 1, '{1,7}', '{}');
      ${base}'monthly', '2024-01-31', 1, '{}', '{1,31,32}');
      ${reject(base + "'weekly', '2024-02-29', NULL, '{1}', '{}')", "check_violation")}
      ${reject(base + "'weekly', '2024-02-29', 1, '{1,1}', '{}')", "check_violation")}
      ${reject(base + "'weekly', '2024-02-29', 1, '{7,1}', '{}')", "check_violation")}
      ${reject(base + "'weekly', '2024-02-29', 1, '{NULL}', '{}')", "check_violation")}
      ${reject(base + "'monthly', '2024-01-31', 1, '{}', '{33}')", "check_violation")}
      ${reject(base + "'monthly', '2024-01-31', 0, '{}', '{1}')", "check_violation")}
      ${reject("UPDATE public.schedules SET end_date = '2023-12-31'", "check_violation")}
      ${reject("UPDATE public.schedules SET start_date = 'infinity'", "check_violation")}
      ROLLBACK;`);
  });

  it("denies all ungranted application table/routine access even under hosted defaults", async () => {
    expect(
      await database.sql(`SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`),
    ).toBe("0");
    expect(
      await database.sql(`SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) roles(name)
      WHERE n.nspname IN ('public', 'eb_private') AND c.relkind = 'r'
      AND has_table_privilege(roles.name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`),
    ).toBe("0");
    const grants = z.array(
      z.strictObject({ name: z.string(), role: z.string() }),
    );
    const inventory = z
      .object({
        functions: z.array(
          z.object({ name: z.string(), hostedExecute: z.array(z.string()) }),
        ),
      })
      .parse(
        JSON.parse(readFileSync("supabase/resource-inventory.json", "utf8")),
      );
    const expected = inventory.functions.flatMap((entry) =>
      entry.hostedExecute.map((role) => ({ name: entry.name, role })),
    );
    const actual = grants.parse(
      JSON.parse(
        await database.sql(`SELECT COALESCE(jsonb_agg(jsonb_build_object('name', n.nspname || '.' || p.proname, 'role', roles.name) ORDER BY n.nspname, p.proname, roles.name), '[]'::jsonb)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) roles(name)
      WHERE n.nspname IN ('public', 'eb_private') AND has_function_privilege(roles.name, p.oid, 'EXECUTE')`),
      ),
    );
    expect(actual).toEqual(
      expected.sort(
        (a, b) => a.name.localeCompare(b.name) || a.role.localeCompare(b.role),
      ),
    );
    await database.sql(`BEGIN; ${fixture}
      GRANT USAGE ON SCHEMA public TO authenticated;
      GRANT SELECT ON public.budgets TO authenticated;
      SET LOCAL ROLE authenticated;
      DO $assert$ BEGIN IF EXISTS (SELECT 1 FROM public.budgets) THEN RAISE EXCEPTION 'RLS exposed a row'; END IF; END $assert$;
      ${reject("INSERT INTO public.budgets (name, currency) VALUES ('Denied synthetic budget', 'USD')", "insufficient_privilege")}
      ROLLBACK;`);
  });
});
