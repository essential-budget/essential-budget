import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const session = "00000000-0000-4000-8000-000000000003";
const otherSession = "00000000-0000-4000-8000-000000000004";
const budget = "00000000-0000-4000-8000-000000000010";
// Synthetic SQL literals belong only to the positively identified disposable database.
const fixture = `
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('${first}', NULL, '{"role":"administrator","is_admin":true,"first_owner":true}'),
    ('${second}', 'synthetic@example.invalid', '{}');
  INSERT INTO auth.sessions (id, user_id) VALUES ('${session}', '${first}'), ('${otherSession}', '${second}');
`;
const claims = (value: string) =>
  `SELECT set_config('request.jwt.claims', '${value}', true);`;
const validClaims = claims(
  JSON.stringify({ sub: first, role: "authenticated", session_id: session }),
);
const reject = (statement: string, condition: string, message: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN
      IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE;
    END;
    RAISE EXCEPTION 'Expected exact hosted identity rejection';
  END $assert$;
`;
const denyBootstrap = reject(
  "PERFORM public.fn_session_bootstrap()",
  "insufficient_privilege",
  "EB_UNAUTHENTICATED",
);
const lastResult = (output: string) => output.split("\n").at(-2) ?? "";

describe("hosted Auth database contract", () => {
  let database: DisposableDatabase;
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

  it("uses Auth IDs, ignores role metadata and syncs email without creating membership", async () => {
    const actual = lastResult(
      await database.sql(`BEGIN; ${fixture}
      UPDATE auth.users SET email = 'renamed@example.invalid' WHERE id = '${first}';
      UPDATE auth.users SET email = email, raw_user_meta_data = '{"role":"administrator"}';
      SELECT jsonb_build_object('users', (SELECT count(*) FROM public.users),
        'settings', (SELECT count(*) FROM public.user_settings),
        'notifications', (SELECT count(*) FROM public.notification_preferences),
        'revisions', (SELECT count(*) FROM public.scope_revisions WHERE kind = 'personal'),
        'members', (SELECT count(*) FROM public.instance_members),
        'owner', (SELECT first_owner_id FROM eb_private.identity_state),
        'email', (SELECT email FROM public.users WHERE id = '${first}'),
        'version', (SELECT version FROM public.users WHERE id = '${first}'));
      ROLLBACK;`),
    );
    expect(JSON.parse(actual)).toEqual({
      users: 2,
      settings: 2,
      notifications: 2,
      revisions: 2,
      members: 0,
      owner: null,
      email: "renamed@example.invalid",
      version: 2,
    });
    await database.sql(`BEGIN;
      ${reject(`INSERT INTO public.users(id) VALUES ('${first}')`, "foreign_key_violation", 'insert or update on table "users" violates foreign key constraint "fk_users_auth"')}
      ROLLBACK;`);
  });

  it("returns a typed membership-required state before deliberate provisioning", async () => {
    const output =
      await database.sql(`BEGIN; ${fixture} SET LOCAL ROLE authenticated; ${validClaims}
      SELECT public.fn_session_bootstrap(); ROLLBACK;`);
    expect(bootstrapSchema.parse(JSON.parse(lastResult(output)))).toMatchObject(
      { state: "membership-required", mode: "hosted", userId: first },
    );
  });

  it("returns only the member's budgets and clears a revoked selected budget in bootstrap", async () => {
    const output = await database.sql(`BEGIN; ${fixture}
      SET LOCAL ROLE service_role; SELECT public.fn_provision_first_owner('${first}'); RESET ROLE;
      INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic visible', 'JPY'),
        ('00000000-0000-4000-8000-000000000011', 'Synthetic hidden', 'BHD');
      INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${first}', 'view'), ('00000000-0000-4000-8000-000000000011', '${first}', 'edit');
      UPDATE public.user_settings SET interface_language = 'es', format_locale = 'es-ES', timezone = 'America/New_York',
        last_selected_budget_id = '00000000-0000-4000-8000-000000000011' WHERE user_id = '${first}';
      DELETE FROM public.budget_access WHERE budget_id = '00000000-0000-4000-8000-000000000011' AND user_id = '${first}';
      SET LOCAL ROLE authenticated; ${validClaims}
      SELECT public.fn_session_bootstrap(); ROLLBACK;`);
    const result = bootstrapSchema.parse(JSON.parse(lastResult(output)));
    expect(result).toMatchObject({
      state: "ready",
      mode: "hosted",
      user: { id: first, email: null },
      instanceRole: "administrator",
      preferences: { language: "es", formatLocale: "es-ES" },
      timezone: "America/New_York",
      selectedBudgetId: null,
      localRecoveryRequired: false,
      welcomeComplete: false,
      budgets: [
        { id: budget, currency: "JPY", permission: "view", version: 1 },
      ],
    });
    if (result.state !== "ready")
      throw new Error("Expected ready hosted bootstrap");
    expect(result.budgets).toHaveLength(1);
  });

  it.each([
    "",
    "{",
    "null",
    "[]",
    "{}",
    JSON.stringify({ sub: first, role: "service_role", session_id: session }),
    JSON.stringify({
      sub: "invalid",
      role: "authenticated",
      session_id: session,
    }),
    JSON.stringify({
      sub: first,
      role: "authenticated",
      session_id: "invalid",
    }),
    JSON.stringify({
      sub: first,
      role: "authenticated",
      session_id: otherSession,
    }),
    JSON.stringify({ sub: first, role: "authenticated" }),
    JSON.stringify({ role: "authenticated", session_id: session }),
  ])(
    "fails closed on absent, malformed or mismatched request claims (%s)",
    async (value) => {
      await database.sql(
        `BEGIN; ${fixture} SET LOCAL ROLE authenticated; ${claims(value)} ${denyBootstrap} ROLLBACK;`,
      );
    },
  );

  it.each([
    `DELETE FROM auth.sessions WHERE id = '${session}'`,
    `UPDATE auth.sessions SET not_after = statement_timestamp() WHERE id = '${session}'`,
    `UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = '${first}'`,
    `UPDATE public.users SET disabled_at = statement_timestamp() WHERE id = '${first}'`,
    `UPDATE auth.users SET deleted_at = statement_timestamp() WHERE id = '${first}'`,
    `DELETE FROM auth.users WHERE id = '${first}'`,
  ])(
    "rejects a revoked, expired, banned, disabled or deleted actor (%s)",
    async (change) => {
      await database.sql(
        `BEGIN; ${fixture} ${change}; SET LOCAL ROLE authenticated; ${validClaims} ${denyBootstrap} ROLLBACK;`,
      );
    },
  );

  it("retains shared budgets on Auth deletion and refuses deleting the final administrator", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.instance_members (user_id, role) VALUES ('${first}', 'administrator'), ('${second}', 'administrator');
      INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic co-owned', 'JPY');
      INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${first}', 'owner'), ('${budget}', '${second}', 'owner');
      DELETE FROM auth.users WHERE id = '${first}';
      DO $assert$ BEGIN
        IF EXISTS (SELECT 1 FROM public.users WHERE id = '${first}') OR EXISTS (SELECT 1 FROM auth.sessions WHERE id = '${session}')
          OR NOT EXISTS (SELECT 1 FROM public.budgets WHERE id = '${budget}') THEN RAISE EXCEPTION 'Auth cascade did not preserve ownership'; END IF;
      END $assert$;
      ${reject(`DELETE FROM auth.users WHERE id = '${second}'`, "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      ${reject(`UPDATE auth.users SET deleted_at = statement_timestamp() WHERE id = '${second}'`, "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      SET LOCAL ROLE authenticated; ${validClaims} ${denyBootstrap}
      ROLLBACK;`);
  });

  it("blocks a final-owner Auth ban and excludes banned co-owners from membership changes", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.instance_members (user_id, role) VALUES ('${first}', 'administrator'), ('${second}', 'administrator');
      UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = '${first}';
      ${reject(`UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = '${second}'`, "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      ${reject(`DELETE FROM public.instance_members WHERE user_id = '${second}'`, "check_violation", "EB_LAST_INSTANCE_ADMINISTRATOR")}
      ${reject(`UPDATE public.instance_members SET role = 'member' WHERE user_id = '${first}'`, "check_violation", "EB_INACTIVE_MEMBER")}
      UPDATE auth.users SET banned_until = statement_timestamp() - interval '1 second' WHERE id = '${first}';
      DELETE FROM public.instance_members WHERE user_id = '${second}';
      ROLLBACK;`);
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic protected owner', 'JPY');
      INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('${budget}', '${first}', 'owner');
      ${reject(`UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = '${first}'`, "check_violation", "EB_LAST_BUDGET_OWNER")}
      ROLLBACK;`);
  });
});
