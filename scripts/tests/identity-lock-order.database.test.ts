import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const owner = "00000000-0000-4000-8000-000000000001";
const member = "00000000-0000-4000-8000-000000000002";
const budget = "00000000-0000-4000-8000-000000000003";
const nextBudget = "00000000-0000-4000-8000-000000000004";

describe.each(["local", "hosted"] as const)(
  "%s authorization lock order",
  (mode) => {
    it.each([
      ["READ COMMITTED", "delete-revoke"],
      ["REPEATABLE READ", "delete-revoke"],
      ["READ COMMITTED", "create-user-delete"],
      ["REPEATABLE READ", "create-user-delete"],
      ...(mode === "hosted"
        ? ([
            ["READ COMMITTED", "credential-write"],
            ["REPEATABLE READ", "credential-write"],
          ] as const)
        : []),
    ] as const)(
      "serializes %s %s before acquiring lifecycle tuple locks",
      async (isolation, operation) => {
        const database = await DisposableDatabase.create();
        let control: Promise<string> | undefined;
        let command: Promise<string> | undefined;
        let lifecycle: Promise<string> | undefined;
        const waitFor = async (query: string) => {
          for (let attempt = 0; attempt < 100; attempt++) {
            if ((await database.sql(query)) === "1") return;
            await setTimeout(25);
          }
          throw new Error("Owned authorization lock-order barrier timed out");
        };
        try {
          if (mode === "hosted")
            await database.sql(
              readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
            );
          const { manifest, sources } = readMigrations(process.cwd());
          await database.sql(migrationTransaction(manifest, mode, sources));
          await database.sql(`INSERT INTO ${mode === "hosted" ? "auth" : "public"}.users(id) VALUES ('${owner}'), ('${member}');
        INSERT INTO public.budgets(id, name, currency) VALUES ('${budget}', 'Synthetic authorization scope', 'JPY');
        INSERT INTO public.budget_access(budget_id, user_id, role) VALUES ('${budget}', '${owner}', 'owner'), ('${budget}', '${member}', 'view');`);
          const expectedLocks = [
            "public.budget_access.tr_budget_access_00_lock",
            "public.instance_members.tr_instance_members_00_lock",
            "public.invitation_blocks.tr_invitation_blocks_00_lock",
            "public.users.tr_users_00_lock",
            "public.users.tr_users_01_email_lock",
            "public.budgets.tr_budgets_00_lock",
            "public.file_objects.tr_file_objects_00_lock",
            ...[
              "receipt_images",
              "receipts",
              "recipe_images",
              "product_records",
              "icon_set_items",
              "user_icon_overrides",
              "backup_generations",
              "object_pins",
            ].map((table) => `public.${table}.tr_file_reference_00_lock`),
            ...[
              "history",
              "user_themes",
              "icon_sets",
              "receipt_lines",
              "recipes",
              "recipe_ingredients",
            ].map((table) => `public.${table}.tr_search_write_lock`),
            ...(mode === "hosted"
              ? [
                  "auth.users.tr_auth_users_00_lock",
                  "auth.users.tr_auth_users_01_email_lock",
                  "auth.users.tr_auth_users_02_enrollment_lock",
                  "auth.users.tr_auth_users_03_credential_lock",
                  "public.users.tr_users_02_version_lock",
                  "auth.sessions.tr_auth_sessions_00_lock",
                  "public.user_settings.tr_user_settings_00_lock",
                  "public.notification_preferences.tr_notification_preferences_00_lock",
                  "public.notification_kind_preferences.tr_notification_kind_preferences_00_lock",
                  "eb_private.portable_restore_images.tr_portable_restore_images_00_lock",
                ]
              : []),
          ];
          expect(
            JSON.parse(
              await database.sql(`SELECT jsonb_agg(n.nspname||'.'||r.relname||'.'||t.tgname ORDER BY n.nspname,r.relname,t.tgname)
            FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace
            WHERE t.tgfoid='eb_private.fn_lock_identity_statement()'::regprocedure AND t.tgenabled='O'
              AND pg_get_triggerdef(t.oid) LIKE '%BEFORE%FOR EACH STATEMENT%'`),
            ),
          ).toEqual(expectedLocks.sort());
          control = database
            .sql(
              "SET application_name = 'synthetic-authorization-order-control'; SELECT pg_advisory_lock(90214); SELECT pg_sleep(20)",
            )
            .then(
              () => "expired",
              () => "cancelled",
            );
          await waitFor(
            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90214 AND granted",
          );
          const commandSql =
            operation === "delete-revoke"
              ? "DELETE FROM public.budgets"
              : operation === "credential-write"
                ? `SELECT id FROM auth.users WHERE id='${member}' FOR UPDATE`
                : `INSERT INTO public.budgets(id, name, currency) VALUES ('${nextBudget}', 'Synthetic new scope', 'JPY');
          INSERT INTO public.budget_access(budget_id, user_id, role) VALUES ('${nextBudget}', '${member}', 'owner')`;
          command =
            database.sql(`SET application_name = 'synthetic-authorization-command';
        BEGIN ISOLATION LEVEL ${isolation}; SELECT eb_private.fn_lock_identity();
        SELECT pg_advisory_xact_lock_shared(90214); ${commandSql}; SELECT 'committed'; COMMIT;`);
          await waitFor(
            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90214 AND NOT granted",
          );
          const lifecycleSql =
            operation === "delete-revoke"
              ? "DELETE FROM public.budget_access WHERE role = 'view'"
              : operation === "credential-write"
                ? `UPDATE auth.users SET encrypted_password='synthetic-replacement' WHERE id='${member}'`
                : `DELETE FROM ${mode === "hosted" ? "auth" : "public"}.users WHERE id = '${member}'`;
          lifecycle =
            database.sql(`SET application_name = 'synthetic-authorization-lifecycle';
        CREATE FUNCTION pg_temp.change_identity() RETURNS text LANGUAGE plpgsql AS $test$
        BEGIN ${lifecycleSql}; RETURN 'changed';
        EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
          WHEN deadlock_detected THEN RETURN 'deadlock';
          WHEN check_violation THEN IF SQLERRM = 'EB_LAST_BUDGET_OWNER' THEN RETURN 'protected-owner'; END IF; RAISE;
        END $test$;
        BEGIN ISOLATION LEVEL ${isolation}; SELECT count(*) FROM public.budgets;
        SELECT pg_temp.change_identity(); COMMIT;`);
          await waitFor(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'synthetic-authorization-lifecycle' AND wait_event IN ('transactionid', 'tuple')",
          );
          expect(
            await database.sql(
              "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND usename = current_user AND application_name = 'synthetic-authorization-order-control' AND query LIKE 'SELECT pg_sleep(20)%' AND pid <> pg_backend_pid()",
            ),
          ).toBe("t");
          const results = await Promise.all([command, lifecycle, control]);
          expect(results[0].split("\n").at(-2)).toBe("committed");
          expect(results[1].split("\n").at(-2)).toBe(
            isolation === "REPEATABLE READ"
              ? "stale-snapshot"
              : operation === "create-user-delete"
                ? "protected-owner"
                : "changed",
          );
          expect(results[2]).toBe("cancelled");
          if (operation === "delete-revoke") {
            expect(
              await database.sql("SELECT count(*) FROM public.budgets"),
            ).toBe("0");
            expect(
              await database.sql("SELECT count(*) FROM public.budget_access"),
            ).toBe("0");
          } else if (operation === "credential-write") {
            expect(
              await database.sql(
                `SELECT generation FROM eb_private.instance_credential_generations WHERE user_id='${member}'`,
              ),
            ).toBe(isolation === "READ COMMITTED" ? "2" : "1");
            expect(
              await database.sql(
                `SELECT count(*) FROM auth.users WHERE id='${member}'`,
              ),
            ).toBe("1");
          } else {
            expect(
              await database.sql(`SELECT count(*) FROM public.budget_access a JOIN public.users u ON u.id = a.user_id
          WHERE a.budget_id = '${nextBudget}' AND a.user_id = '${member}' AND a.role = 'owner'`),
            ).toBe("1");
          }
        } finally {
          await Promise.allSettled(
            [command, lifecycle, control].filter((task) => task !== undefined),
          );
          await database.dispose();
        }
      },
    );
  },
);
