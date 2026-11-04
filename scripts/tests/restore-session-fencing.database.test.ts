import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  auth,
  target,
  runRestoreControl,
  begin,
} from "./portable-restore-fixture.js";
import { setup, publish } from "./restore-publication-fixture.js";

describe("current restore session serialization and wall-clock authority", () => {
  let database: DisposableDatabase, stageId: string;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
    const output = await database.sql(
      `BEGIN;${auth()}${setup({ budgetOnly: true, requestOffset: 30000 })}SELECT ${target};COMMIT;`,
    );
    stageId = output.split("\n").at(-2)!;
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  const waitFor = async (query: string) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await database.sql(query)) === "1") return;
      await setTimeout(25);
    }
    throw new Error("Restore session barrier timed out");
  };

  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each(["delete", "expire"] as const)(
      `refuses %s committed after a ${isolation} snapshot`,
      async (action) => {
        let control: Promise<string> | undefined,
          pending: Promise<string> | undefined;
        try {
          control = database
            .sql(
              "SET application_name='synthetic-restore-session-control';SELECT pg_advisory_lock(90552);SELECT pg_sleep(20)",
            )
            .then(
              () => "expired",
              () => "cancelled",
            );
          await waitFor(
            "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90552 AND granted",
          );
          pending =
            database.sql(`BEGIN ISOLATION LEVEL ${isolation};SELECT count(*) FROM auth.sessions;
          SELECT pg_advisory_xact_lock_shared(90552);${auth()}
          DO $check$ BEGIN PERFORM public.fn_restore_stage(${json({ operation: "status", stageId })});
            PERFORM set_config('synthetic.result','allowed',true);
          EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN PERFORM set_config('synthetic.result',SQLSTATE,true);END $check$;
          SELECT current_setting('synthetic.result');ROLLBACK;`);
          await waitFor(
            "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90552 AND NOT granted",
          );
          await database.sql(
            action === "delete"
              ? `DELETE FROM auth.sessions WHERE id='${id(101)}'`
              : `UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${id(101)}'`,
          );
          expect(
            await database.sql(
              "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name='synthetic-restore-session-control' AND query LIKE 'SELECT pg_sleep(20)%' AND datname=current_database() AND usename=current_user",
            ),
          ).toBe("t");
          expect((await pending).split("\n").at(-2)).toBe(
            isolation === "REPEATABLE READ" ? "40001" : "42501",
          );
          expect(await control).toBe("cancelled");
        } finally {
          if (control) await control;
          if (pending) await pending.catch(() => {});
          await database.sql(
            `INSERT INTO auth.sessions(id,user_id,not_after) VALUES('${id(101)}','${id(1)}',NULL) ON CONFLICT(id) DO UPDATE SET not_after=NULL;`,
          );
        }
      },
    );
  }

  it("refuses a session that expires within the current SQL statement", async () => {
    expect(
      await last(`DO $clock$ BEGIN
      UPDATE auth.sessions SET not_after=clock_timestamp()+interval '100 milliseconds' WHERE id='${id(101)}';
      PERFORM pg_sleep(0.15);
      IF eb_private.fn_current_actor() IS DISTINCT FROM '${id(1)}'::uuid THEN RAISE EXCEPTION 'Expected statement-snapshot identity';END IF;
      BEGIN PERFORM eb_private.fn_require_restore_actor();RAISE EXCEPTION 'Expected wall-clock refusal';
      EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'EB_UNAUTHENTICATED' THEN RAISE;END IF;END;
      END $clock$;SELECT 'refused';`),
    ).toBe("refused");
  });

  it("applies current-time authority to status, renewal, selection, begin and disposal", async () => {
    const commands = [
      begin(),
      `public.fn_restore_stage(${json({ operation: "status", stageId })})`,
      `public.fn_restore_stage(${json({ operation: "renew", stageId })})`,
      `eb_private.fn_portable_restore_selection('${stageId}')`,
      `eb_private.fn_portable_restore_purge('${stageId}',false)`,
    ];
    expect(
      await last(`DO $clock$ BEGIN
      UPDATE auth.sessions SET not_after=clock_timestamp()+interval '100 milliseconds' WHERE id='${id(101)}';
      PERFORM pg_sleep(0.15);
      ${commands.map((command) => `BEGIN PERFORM ${command};RAISE EXCEPTION 'Expected current-time refusal';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'EB_UNAUTHENTICATED' THEN RAISE;END IF;END;`).join("\n")}
      END $clock$;SELECT 'refused';`),
    ).toBe("refused");
  });

  it("rolls back every publication write when the originating session expires late", async () => {
    expect(
      await last(`DELETE FROM public.notification_kind_preferences;
      ${setup()}
      CREATE FUNCTION pg_temp.expire_publication_session() RETURNS trigger LANGUAGE plpgsql AS $expire$
      BEGIN UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 millisecond' WHERE id='${id(101)}';RETURN NULL;END $expire$;
      CREATE TRIGGER synthetic_expire_restore AFTER INSERT ON eb_private.portable_restore_publications
        FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.expire_publication_session();
      ${refuse(`PERFORM ${publish}`, "42501", "EB_UNAUTHENTICATED")}
      SELECT (SELECT count(*) FROM public.budgets),(SELECT count(*) FROM eb_private.portable_restore_publications),
        (SELECT not_after IS NULL FROM auth.sessions WHERE id='${id(101)}'),
        (SELECT count(*) FROM eb_private.portable_restore_sessions WHERE state='discarding');`),
    ).toBe("1|0|t|0");
  });

  it("keeps expired-only housekeeping available after actual session loss", async () => {
    expect(
      await last(`DELETE FROM auth.sessions WHERE id='${id(101)}';
      UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${stageId}';
      SELECT eb_private.fn_portable_restore_purge('${stageId}',true)->>'state';`),
    ).toBe("absent");
  });

  it("keeps the authority helper private and session lifecycle locks exact", async () => {
    expect(
      await database.sql(`SELECT NOT p.prosecdef,p.proconfig=ARRAY['search_path=pg_catalog'],
      NOT has_function_privilege('authenticated',p.oid,'EXECUTE'),NOT has_function_privilege('service_role',p.oid,'EXECUTE'),
      NOT has_function_privilege('anon',p.oid,'EXECUTE') FROM pg_proc p WHERE p.oid='eb_private.fn_require_restore_actor()'::regprocedure;`),
    ).toBe("t|t|t|t|t");
    expect(
      await database.sql(`SELECT count(*) FROM pg_trigger WHERE tgrelid='auth.sessions'::regclass AND tgname='tr_auth_sessions_00_lock'
      AND tgenabled='O' AND tgfoid='eb_private.fn_lock_identity_statement()'::regprocedure
      AND pg_get_triggerdef(oid) LIKE '%BEFORE INSERT OR DELETE OR UPDATE%FOR EACH STATEMENT%';`),
    ).toBe("1");
  });
});
