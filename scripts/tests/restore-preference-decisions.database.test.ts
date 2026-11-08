import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
} from "./portable-restore-fixture.js";

const map = `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const setup = (personal = true) => `${stage({}, personal)}${map}`;
const state = `eb_private.fn_portable_restore_preferences(${target})`;
const save = `SELECT set_config('synthetic.preference_review',${state}::text,true);`;
const decision = (settings = "keep-current", notifications = "keep-current") =>
  `jsonb_build_object('settings',${json(settings)},'notifications',${json(notifications)},'expectedSha256',current_setting('synthetic.preference_review')::jsonb->'sha256')`;
const requireChoice = (
  settings = "keep-current",
  notifications = "keep-current",
) =>
  `eb_private.fn_portable_restore_require_preferences(${target},${decision(settings, notifications)})`;
const original = `SELECT interface_language,version FROM public.user_settings WHERE user_id='${id(1)}';`;

describe("explicit restore preference decisions", () => {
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

  it("binds stable reviews to the current selected personal stage without writing live preferences", async () => {
    expect(
      await last(`${setup()}${save}SELECT ${state}=current_setting('synthetic.preference_review')::jsonb,
      ${state}->>'personalStageId'=${target}::text,${state}->>'settingsVersion',${state}->>'notificationsVersion',
      ${state}->>'notificationKindCount',length(${state}->>'sha256');`),
    ).toBe("t|t|1|1|0|64");
    expect(
      await last(
        `${setup()}${save}SELECT ${requireChoice("use-backup", "use-backup")};${original}`,
      ),
    ).toBe("en|1");
  });
  it("keeps the same preference review across database timezone settings", async () => {
    expect(
      await last(
        `${setup()}SET LOCAL timezone='UTC';${save}SET LOCAL timezone='America/New_York';SELECT ${state}=current_setting('synthetic.preference_review')::jsonb;`,
      ),
    ).toBe("t");
  });
  it("restores the caller timezone after generating a canonical review", async () => {
    expect(
      await last(
        `${setup()}SET LOCAL timezone='Pacific/Auckland';SELECT ${state};SELECT current_setting('timezone');`,
      ),
    ).toBe("Pacific/Auckland");
  });
  it("refuses ambiguous settings from two selected personal origins", async () => {
    expect(
      await last(`${stage({}, true)}SELECT set_config('synthetic.first_personal',${target}::text,true);
      ${stage({}, true, id(3110), id(51))}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[current_setting('synthetic.first_personal')::uuid,${target}]);
      ${invalid(state)}${original}`),
    ).toBe("en|1");
  });
  it("fingerprints exact nested database JSON precision without JavaScript number conversion", async () => {
    expect(
      await last(`${setup()}UPDATE public.user_settings SET planner_preferences='{"synthetic":0.123456789012345678901}'::jsonb WHERE user_id='${id(1)}';${save}
      UPDATE public.user_settings SET planner_preferences='{"synthetic":0.123456789012345678902}'::jsonb WHERE user_id='${id(1)}';
      ${refuse(`PERFORM ${requireChoice()}`, "P0001", "EB_VERSION_CONFLICT")}SELECT planner_preferences->>'synthetic' FROM public.user_settings WHERE user_id='${id(1)}';`),
    ).toBe("0.123456789012345678902");
  });
  it.each([
    ["keep-current", "keep-current"],
    ["use-backup", "keep-current"],
    ["keep-current", "use-backup"],
    ["use-backup", "use-backup"],
  ])(
    "requires and retains both explicit choices: %s / %s",
    async (settings, notifications) => {
      expect(
        await last(
          `${setup()}${save}SELECT ${requireChoice(settings, notifications)}->>'settings',${requireChoice(settings, notifications)}->>'notifications';`,
        ),
      ).toBe(`${settings}|${notifications}`);
    },
  );
  it("refuses unknown, missing, nullable and authority-bearing decision fields", async () => {
    for (const bad of [
      null,
      {},
      {
        settings: null,
        notifications: "keep-current",
        expectedSha256: "a".repeat(64),
      },
      {
        settings: "keep-current",
        notifications: null,
        expectedSha256: "a".repeat(64),
      },
      {
        settings: "merge",
        notifications: "keep-current",
        expectedSha256: "a".repeat(64),
      },
      {
        settings: "keep-current",
        notifications: "keep-current",
        expectedSha256: "A".repeat(64),
      },
      {
        settings: "keep-current",
        notifications: "keep-current",
        expectedSha256: 1,
      },
      {
        settings: "keep-current",
        notifications: "keep-current",
        expectedSha256: "a".repeat(64),
        actorId: id(2),
      },
    ])
      expect(
        await last(
          `${setup()}${invalid(`eb_private.fn_portable_restore_require_preferences(${target},${json(bad)})`)}SELECT count(*) FROM public.jobs;`,
        ),
      ).toBe("0");
  });
  it("accepts budget-only keep choices and refuses replacement without a selected personal set", async () => {
    expect(
      await last(
        `${setup(false)}${save}SELECT ${requireChoice()}->'personalStageId'='null'::jsonb;`,
      ),
    ).toBe("t");
    for (const choices of [
      ["use-backup", "keep-current"],
      ["keep-current", "use-backup"],
    ])
      expect(
        await last(
          `${setup(false)}${save}${invalid(requireChoice(choices[0], choices[1]))}${original}`,
        ),
      ).toBe("en|1");
  });
  it.each([
    `UPDATE public.user_settings SET interface_language='es' WHERE user_id='${id(1)}'`,
    `UPDATE public.user_settings SET version=version+1 WHERE user_id='${id(1)}'`,
    `UPDATE public.notification_preferences SET delivery_hour=10 WHERE user_id='${id(1)}'`,
    `INSERT INTO public.notification_kind_preferences(user_id,kind,enabled) VALUES('${id(1)}','system',false)`,
    `DELETE FROM public.user_settings WHERE user_id='${id(1)}'`,
  ])("refuses a changed current preference snapshot: %s", async (change) => {
    expect(
      await last(
        `${setup()}${save}${change};${refuse(`PERFORM ${requireChoice()}`, "P0001", "EB_VERSION_CONFLICT")}SELECT ${state}->>'sha256'<>current_setting('synthetic.preference_review')::jsonb->>'sha256';`,
      ),
    ).toBe("t");
  });
  it("detects changes and deletions of unversioned notification kinds", async () => {
    for (const change of [
      "UPDATE public.notification_kind_preferences SET enabled=true",
      "DELETE FROM public.notification_kind_preferences",
    ])
      expect(
        await last(
          `${setup()}INSERT INTO public.notification_kind_preferences(user_id,kind,enabled) VALUES('${id(1)}','system',false);${save}${change} WHERE user_id='${id(1)}';${refuse(`PERFORM ${requireChoice("use-backup", "use-backup")}`, "P0001", "EB_VERSION_CONFLICT")}SELECT count(*) FROM public.jobs;`,
        ),
      ).toBe("0");
  });
  it("detects the first insert after an absent settings review", async () => {
    expect(
      await last(
        `${setup()}DELETE FROM public.user_settings WHERE user_id='${id(1)}';${save}INSERT INTO public.user_settings(user_id) VALUES('${id(1)}');${refuse(`PERFORM ${requireChoice("use-backup")}`, "P0001", "EB_VERSION_CONFLICT")}${original}`,
      ),
    ).toBe("en|1");
  });
  it("detects the first insert after an absent notification-preference review", async () => {
    expect(
      await last(`${setup()}DELETE FROM public.notification_preferences WHERE user_id='${id(1)}';${save}
      INSERT INTO public.notification_preferences(user_id) VALUES('${id(1)}');
      ${refuse(`PERFORM ${requireChoice("keep-current", "use-backup")}`, "P0001", "EB_VERSION_CONFLICT")}${original}`),
    ).toBe("en|1");
  });
  it("does not conflict on a different person's preferences", async () => {
    expect(
      await last(
        `${setup()}${save}UPDATE public.user_settings SET interface_language='es' WHERE user_id='${id(2)}';SELECT ${requireChoice()}->>'sha256'=current_setting('synthetic.preference_review')::jsonb->>'sha256';`,
      ),
    ).toBe("t");
  });
  it("binds otherwise identical reviews to the exact target and instance", async () => {
    expect(
      await last(
        `${setup()}${save}${stage({}, true, id(3101))}${map}${refuse(`PERFORM ${requireChoice()}`, "P0001", "EB_VERSION_CONFLICT")}SELECT count(*) FROM public.budgets;`,
      ),
    ).toBe("1");
    expect(
      await last(
        `${setup()}${save}UPDATE eb_private.identity_state SET instance_id='${id(3201)}';${refuse(`PERFORM ${requireChoice()}`, "42501", "EB_DENIED")}SELECT count(*) FROM public.budgets;`,
      ),
    ).toBe("1");
  });
  it("rechecks current actor, session and expiry before returning a decision", async () => {
    expect(
      await last(
        `${setup()}${save}${auth(2)}${refuse(`PERFORM ${requireChoice()}`, "42501", "EB_DENIED")}${auth()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};${refuse(`PERFORM ${requireChoice()}`, "55000", "EB_RECOVERY_FAILED")}${original}`,
      ),
    ).toBe("en|1");
    expect(
      await last(
        `${setup()}${save}DELETE FROM auth.sessions WHERE id='${id(101)}';${refuse(`PERFORM ${requireChoice()}`, "42501", "EB_UNAUTHENTICATED")}${original}`,
      ),
    ).toBe("en|1");
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes reviewed changes without losing either concurrent decision: %s",
    async (isolation) => {
      const context = await database.sql(
        `BEGIN;${auth()}${setup()}SELECT ${state};COMMIT;`,
      );
      const snapshot: unknown = JSON.parse(
        context.split("\n").at(-2) ?? "null",
      );
      // Keep this boundary synthetic and checked before interpolation.
      if (
        typeof snapshot !== "object" ||
        snapshot === null ||
        !("stageId" in snapshot) ||
        !("sha256" in snapshot) ||
        typeof snapshot.stageId !== "string" ||
        typeof snapshot.sha256 !== "string"
      )
        throw new Error("Missing synthetic review");
      const stageId = snapshot.stageId;
      const choices = {
        settings: "use-backup",
        notifications: "keep-current",
        expectedSha256: snapshot.sha256,
      };
      try {
        const results = await synchronizedSql(
          database,
          isolation,
          ["es", "en"].map((language) => ({
            prepare: "",
            run: `${auth()}DO $race$ BEGIN
          PERFORM eb_private.fn_portable_restore_require_preferences('${stageId}',${json(choices)});
          UPDATE public.user_settings SET interface_language='${language}',version=version+1 WHERE user_id='${id(1)}';
          PERFORM set_config('synthetic.decision','applied',true);
        EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'EB_VERSION_CONFLICT' THEN RAISE;END IF;PERFORM set_config('synthetic.decision','conflict',true);
          WHEN serialization_failure THEN PERFORM set_config('synthetic.decision','conflict',true);
        END $race$;SELECT current_setting('synthetic.decision')`,
          })),
        );
        expect(results.sort()).toEqual(["applied", "conflict"]);
        expect(
          await database.sql(
            `SELECT version FROM public.user_settings WHERE user_id='${id(1)}'`,
          ),
        ).toBe("2");
      } finally {
        await database.sql(
          `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_purge('${stageId}');UPDATE public.user_settings SET interface_language='en',version=1 WHERE user_id='${id(1)}';COMMIT;`,
        );
      }
    },
  );
  it("keeps both guards private and all three preference writes under the common statement lock", async () => {
    for (const fn of [
      "fn_portable_restore_preferences(uuid)",
      "fn_portable_restore_require_preferences(uuid,jsonb)",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,ARRAY(SELECT lower(v) FROM unnest(proconfig) v)=${fn.startsWith("fn_portable_restore_preferences(") ? "ARRAY['search_path=pg_catalog','timezone=utc']" : "ARRAY['search_path=pg_catalog']"},has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${fn}'::regprocedure`,
        ),
      ).toBe("t|t|f|f|f");
    expect(
      await database.sql(
        `SELECT count(*),bool_and(t.tgfoid='eb_private.fn_lock_identity_statement()'::regprocedure) FROM pg_trigger t WHERE tgname IN('tr_user_settings_00_lock','tr_notification_preferences_00_lock','tr_notification_kind_preferences_00_lock')`,
      ),
    ).toBe("3|t");
  });
});
