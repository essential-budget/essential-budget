import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const budget = "00000000-0000-4000-8000-000000000010";
const lastLine = (value: string) => value.split("\n").at(-1) ?? "";
const reject = (statement: string, code: string, message: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${code} THEN
      IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE;
    END;
    RAISE EXCEPTION 'Expected exact identity rejection';
  END $assert$;
`;
const owners = `
  INSERT INTO auth.users (id) VALUES ('${first}'), ('${second}');
  INSERT INTO public.instance_members (user_id, role) VALUES ('${first}', 'administrator'), ('${second}', 'administrator');
  INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic shared budget', 'JPY');
  INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${first}', 'owner'), ('${budget}', '${second}', 'owner');
`;

describe("local bootstrap and shared identity guards", () => {
  let local: DisposableDatabase;
  let hosted: DisposableDatabase;
  beforeAll(async () => {
    const { manifest, sources } = readMigrations(process.cwd());
    local = await DisposableDatabase.create();
    await local.sql(migrationTransaction(manifest, "local", sources));
    hosted = await DisposableDatabase.create();
    await hosted.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    await hosted.sql(`
      CREATE SCHEMA eb_private;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
      ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
      ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private GRANT ALL ON TABLES TO authenticated, service_role;`);
    await hosted.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (local) await local.dispose();
    if (hosted) await hosted.dispose();
  });

  it("refuses to adopt a pre-existing local application role", async () => {
    const isolated = await DisposableDatabase.create();
    try {
      await isolated.sql(
        "CREATE ROLE eb_local_app NOLOGIN; GRANT CREATE ON SCHEMA public TO eb_local_app",
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await expect(
        isolated.sql(migrationTransaction(manifest, "local", sources)),
      ).rejects.toThrow();
      expect(
        await isolated.sql(
          "SELECT to_regclass('eb_private.schema_migrations') IS NULL",
        ),
      ).toBe("t");
    } finally {
      await isolated.dispose();
    }
  });

  it("initializes exactly one local identity concurrently without sign-in", async () => {
    const before = bootstrapSchema.parse(
      JSON.parse(
        lastLine(
          await local.sql(
            "SET ROLE eb_local_app; SELECT public.fn_session_bootstrap()",
          ),
        ),
      ),
    );
    expect(before.state).toBe("setup-required");
    const ids = await Promise.all([
      local.sql(
        "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity()",
      ),
      local.sql(
        "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity()",
      ),
    ]);
    expect(lastLine(ids[0]!)).toBe(lastLine(ids[1]!));
    const after = bootstrapSchema.parse(
      JSON.parse(
        lastLine(
          await local.sql(
            "SET ROLE eb_local_app; SELECT public.fn_session_bootstrap()",
          ),
        ),
      ),
    );
    expect(after.state).toBe("ready");
    if (after.state !== "ready")
      throw new Error("Expected ready local identity");
    expect(after.user).toEqual({ id: lastLine(ids[0]!), email: null });
    expect(after.instanceRole).toBe("administrator");
    expect(after.localRecoveryRequired).toBe(true);
    expect(after.budgets).toEqual([]);
    expect(await local.sql("SELECT count(*) FROM public.users")).toBe("1");
    await local.sql(
      reject(
        "DELETE FROM public.users",
        "check_violation",
        "EB_LOCAL_IDENTITY_REQUIRES_ERASE",
      ),
    );
    await local.sql(
      reject(
        "UPDATE public.users SET disabled_at = CURRENT_TIMESTAMP",
        "check_violation",
        "EB_LOCAL_IDENTITY_REQUIRES_ERASE",
      ),
    );
  });

  it("ignores forged local claims and keeps instance administration separate from budget access", async () => {
    await local.sql(
      "SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity()",
    );
    await local.sql(`BEGIN;
      INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic visible budget', 'JPY'), ('00000000-0000-4000-8000-000000000011', 'Synthetic hidden budget', 'BHD');
      INSERT INTO public.budget_access (budget_id, user_id, role) SELECT '${budget}', local_user_id, 'view' FROM eb_private.identity_state;
      SET LOCAL ROLE eb_local_app;
      SELECT set_config('request.jwt.claims', '{"sub":"${second}","role":"service_role"}', true);
      DO $assert$ DECLARE response jsonb; BEGIN
        response := public.fn_session_bootstrap();
        IF jsonb_array_length(response->'budgets') <> 1 OR response->'budgets'->0->>'id' <> '${budget}'
          OR response->'budgets'->0->>'permission' <> 'view' OR response->'user'->>'id' = '${second}' THEN
          RAISE EXCEPTION 'Bootstrap accepted forged identity or leaked another budget';
        END IF;
      END $assert$;
      ROLLBACK;`);
    expect(
      await local.sql(`SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'eb_private') AND c.relkind = 'r' AND has_table_privilege('eb_local_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`),
    ).toBe("0");
    expect(
      await local.sql(
        "SELECT has_schema_privilege('eb_local_app', 'eb_private', 'USAGE')",
      ),
    ).toBe("f");
  });

  it("removes inherited private grants and refuses first-owner escalation by ordinary callers", async () => {
    expect(
      await hosted.sql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) roles(name)
      WHERE n.nspname = 'eb_private' AND has_function_privilege(roles.name, p.oid, 'EXECUTE')`),
    ).toBe("0");
    expect(
      await hosted.sql(`SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) roles(name)
      WHERE n.nspname = 'eb_private' AND c.relkind = 'r' AND has_table_privilege(roles.name, c.oid, 'SELECT,INSERT,UPDATE,DELETE')`),
    ).toBe("0");
    expect(
      await hosted.sql(
        "SELECT has_function_privilege('authenticated', 'public.fn_provision_first_owner(uuid)', 'EXECUTE')",
      ),
    ).toBe("f");
    await hosted.sql(
      reject(
        "SELECT public.fn_initialize_local_identity()",
        "insufficient_privilege",
        "EB_WRONG_IDENTITY_MODE",
      ),
    );
  });

  it("protects the last active owner while preserving a co-owned budget on user deletion", async () => {
    await hosted.sql(`BEGIN; ${owners}
      DELETE FROM public.users WHERE id = '${first}';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.budgets WHERE id = '${budget}') THEN RAISE EXCEPTION 'Co-owner deletion removed the budget'; END IF;
      END $assert$;
      ${reject("DELETE FROM public.budget_access", "check_violation", "EB_LAST_BUDGET_OWNER")}
      ${reject("UPDATE public.budget_access SET role = 'edit'", "check_violation", "EB_LAST_BUDGET_OWNER")}
      ${reject("DELETE FROM public.instance_members", "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      ${reject("UPDATE public.instance_members SET role = 'member'", "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      ${reject("UPDATE public.users SET disabled_at = CURRENT_TIMESTAMP", "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      DELETE FROM public.budgets WHERE id = '${budget}';
      ROLLBACK;`);
    await hosted.sql(`BEGIN;
      INSERT INTO auth.users (id) VALUES ('${first}');
      INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic owned budget', 'JPY');
      INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${first}', 'owner');
      ${reject("DELETE FROM public.users", "check_violation", "EB_LAST_BUDGET_OWNER")}
      ${reject("UPDATE public.users SET disabled_at = CURRENT_TIMESTAMP", "check_violation", "EB_LAST_BUDGET_OWNER")}
      ROLLBACK;`);
  });

  it("selects one deliberate first owner under concurrent provisioning and replays safely", async () => {
    const isolated = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await isolated.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      await isolated.sql(migrationTransaction(manifest, "hosted", sources));
      await isolated.sql(
        `INSERT INTO auth.users (id) VALUES ('${first}'), ('${second}');`,
      );
      expect(
        await isolated.sql("SELECT count(*) FROM public.instance_members"),
      ).toBe("0");
      const claim = (id: string) =>
        isolated.sql(`
      CREATE FUNCTION pg_temp.try_owner() RETURNS text LANGUAGE plpgsql AS $claim$
      BEGIN PERFORM public.fn_provision_first_owner('${id}'); RETURN 'claimed';
      EXCEPTION WHEN check_violation THEN
        IF SQLERRM = 'EB_OWNER_ALREADY_PROVISIONED' THEN RETURN 'refused'; END IF; RAISE;
      END $claim$;
      SELECT pg_temp.try_owner();`);
      const results = await Promise.all([claim(first), claim(second)]);
      expect(results.map(lastLine).sort()).toEqual(["claimed", "refused"]);
      const owner = await isolated.sql(
        "SELECT first_owner_id FROM eb_private.identity_state",
      );
      expect([first, second]).toContain(owner);
      expect(
        await isolated.sql(
          `SELECT public.fn_provision_first_owner('${owner}')`,
        ),
      ).toBe(owner);
      expect(
        await isolated.sql(
          "SELECT count(*) FROM public.instance_members WHERE role = 'administrator'",
        ),
      ).toBe("1");
      const successor = owner === first ? second : first;
      await isolated.sql(`INSERT INTO public.instance_members (user_id, role) VALUES ('${successor}', 'administrator');
        UPDATE public.instance_members SET role = 'member' WHERE user_id = '${owner}';
        SELECT public.fn_provision_first_owner('${owner}');`);
      expect(
        await isolated.sql(
          `SELECT role FROM public.instance_members WHERE user_id = '${owner}'`,
        ),
      ).toBe("member");
    } finally {
      await isolated.dispose();
    }
  });

  it.each([
    ["READ COMMITTED", "budget_access", "EB_LAST_BUDGET_OWNER"],
    ["REPEATABLE READ", "budget_access", "EB_LAST_BUDGET_OWNER"],
    ["READ COMMITTED", "instance_members", "EB_LAST_INSTANCE_ADMINISTRATOR"],
    ["REPEATABLE READ", "instance_members", "EB_LAST_INSTANCE_ADMINISTRATOR"],
    ["READ COMMITTED", "users", "EB_LAST_INSTANCE_ADMINISTRATOR"],
    ["REPEATABLE READ", "users", "EB_LAST_INSTANCE_ADMINISTRATOR"],
    ["READ COMMITTED", "auth.users", "EB_LAST_INSTANCE_ADMINISTRATOR"],
    ["REPEATABLE READ", "auth.users", "EB_LAST_INSTANCE_ADMINISTRATOR"],
  ])(
    "preserves an owner under %s concurrent changes to %s",
    async (isolation, table, refusal) => {
      const isolated = await DisposableDatabase.create();
      let control: Promise<string> | undefined;
      let removals: Promise<PromiseSettledResult<string>[]> | undefined;
      try {
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(owners);
        control = isolated
          .sql(
            "SET application_name = 'synthetic-identity-control'; SELECT pg_advisory_lock(90213); SELECT pg_sleep(20)",
          )
          .then(
            () => "expired",
            () => "cancelled",
          );
        const waitFor = async (query: string, expected: string) => {
          for (let attempt = 0; attempt < 100; attempt++) {
            if ((await isolated.sql(query)) === expected) return;
            await setTimeout(25);
          }
          throw new Error("Identity race barrier timed out");
        };
        await waitFor(
          "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90213 AND granted",
          "1",
        );
        const remove = (id: string) =>
          isolated
            .sql(
              `
        CREATE FUNCTION pg_temp.remove_owner() RETURNS text LANGUAGE plpgsql AS $remove$
        BEGIN ${table === "auth.users" ? "UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id" : `DELETE FROM public.${table} WHERE ${table === "users" ? "id" : "user_id"}`} = '${id}'; RETURN 'removed';
        EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN check_violation THEN IF SQLERRM = '${refusal}' THEN RETURN 'last-owner'; END IF; RAISE;
        END $remove$;
        BEGIN ISOLATION LEVEL ${isolation};
        SELECT count(*) FROM public.budget_access;
        SELECT pg_advisory_xact_lock_shared(90213);
        SELECT pg_temp.remove_owner();
        COMMIT;`,
            )
            .then((output) => output.split("\n").at(-2) ?? "");
        removals = Promise.allSettled([remove(first), remove(second)]);
        await waitFor(
          "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90213 AND NOT granted",
          "2",
        );
        expect(
          await isolated.sql(
            "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND usename = current_user AND application_name = 'synthetic-identity-control' AND query LIKE 'SELECT pg_sleep(20)%' AND pid <> pg_backend_pid()",
          ),
        ).toBe("t");
        const outcomes = (await removals).map((result) => {
          if (result.status === "rejected") throw result.reason;
          return result.value;
        });
        expect(outcomes.sort()).toEqual(
          [
            "removed",
            isolation === "REPEATABLE READ" ? "stale-snapshot" : "last-owner",
          ].sort(),
        );
        expect(await control).toBe("cancelled");
        expect(
          await isolated.sql(
            `SELECT count(*) FROM ${table === "auth.users" ? "auth.users WHERE banned_until IS NULL" : `public.${table}${table === "budget_access" ? " WHERE role = 'owner'" : table === "instance_members" ? " WHERE role = 'administrator'" : ""}`}`,
          ),
        ).toBe("1");
      } finally {
        if (control) await control;
        if (removals) await removals;
        await isolated.dispose();
      }
    },
  );
});
