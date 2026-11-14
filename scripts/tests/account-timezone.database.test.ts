import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  timezoneChoiceSchema,
  timezoneReceiptSchema,
} from "../../packages/core/src/timezone.js";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const request = {
  command: "timezone.set",
  requestId: id(1701),
  expectedVersion: 1,
  timezone: "America/New_York",
};
const save = (input: unknown = request) =>
  `SELECT set_config('synthetic.timezone',public.fn_timezone_mutate(${json(input)})::text,true);`;
const saved = "current_setting('synthetic.timezone')::jsonb";
const counts = `jsonb_build_array((SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.history),
  (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const refuse = (
  input: unknown,
  message = "EB_INVALID_INPUT",
  condition = "invalid_parameter_value",
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_timezone_mutate(${json(input)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected timezone refusal';END $assert$;`;

describe("versioned current-user account timezone", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query = saved,
    actor = 1,
    setup = "",
  ): Promise<unknown> =>
    JSON.parse(
      (
        await sql(
          `BEGIN;${fixture}DELETE FROM public.budgets;${setup}${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
        )
      )
        .split("\n")
        .at(-1) ?? "",
    );
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("captures the committed timezone immutably for personal recovery", async () => {
    const capture = {
      operation: "begin",
      requestId: id(1704),
      devicePreferences: null,
    };
    const later = {
      ...request,
      requestId: id(1705),
      expectedVersion: 2,
      timezone: "Asia/Tokyo",
    };
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.capture',public.fn_personal_export(${json(capture)})::text,true);${save(later)}`,
        `jsonb_build_array((SELECT payload::jsonb->>'timezone' FROM eb_private.personal_export_rows WHERE export_id=(current_setting('synthetic.capture')::jsonb->>'exportId')::uuid AND entity='user-settings'),(SELECT timezone FROM public.user_settings WHERE user_id='${id(1)}'))`,
      ),
    ).toEqual(["America/New_York", "Asia/Tokyo"]);
  });

  it.each(timezoneChoiceSchema.options)(
    "commits retained choice %s with a usable bootstrap version",
    async (timezone) => {
      const receipt = timezoneReceiptSchema.parse(
        await run(save({ ...request, timezone })),
      );
      expect(receipt).toEqual({
        requestId: request.requestId,
        userId: id(1),
        timezone,
        settingsVersion: timezone === "UTC" ? 1 : 2,
        scopeRevision: 1,
      });
      const bootstrap = bootstrapSchema.parse(
        await run(
          save({ ...request, timezone }),
          "public.fn_session_bootstrap()",
        ),
      );
      expect(bootstrap).toMatchObject({
        state: "ready",
        timezone,
        settingsVersion: receipt.settingsVersion,
        scopeRevision: 1,
      });
    },
  );
  it("changes only the current user's timezone/version and publishes a personal invalidation", async () => {
    const result = await run(
      `${save()}SELECT set_config('synthetic.changed',${saved}::text,true);`,
      `jsonb_build_object(
      'settings',(SELECT to_jsonb(s)-'timezone'-'version'-'updated_at' FROM public.user_settings s WHERE user_id='${id(1)}'),
      'other',(SELECT jsonb_build_array(timezone,version) FROM public.user_settings WHERE user_id='${id(2)}'), 'counts',${counts})`,
    );
    const before = await run(
      "SELECT 1;",
      `(SELECT to_jsonb(s)-'timezone'-'version'-'updated_at' FROM public.user_settings s WHERE user_id='${id(1)}')`,
    );
    expect(result).toEqual({
      settings: before,
      other: ["UTC", 1],
      counts: [0, 0, 0, 1, 1, 1],
    });
    const changes = changeReadResultSchema.parse(
      await run(
        save(),
        `public.fn_changes_read(${json({ scope: { kind: "personal", id: id(1) }, afterRevision: 0 })})`,
      ),
    );
    expect(changes).toMatchObject({
      state: "changes",
      scopeRevision: 1,
      changes: [
        {
          entityKind: "settings",
          entityId: id(1),
          entityVersion: 2,
          operation: "invalidate",
          requestId: request.requestId,
        },
      ],
    });
    expect(
      timezoneReceiptSchema.parse(await run(save(), saved, 2)),
    ).toMatchObject({ userId: id(2), timezone: request.timezone });
  });
  it("preserves exact replay after a later timezone write without rebasing the original intent", async () => {
    const later = {
      ...request,
      requestId: id(1702),
      expectedVersion: 2,
      timezone: "Asia/Tokyo",
    };
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',${saved}::text,true);${save(later)}${save()}`,
        `jsonb_build_array(${saved}=current_setting('synthetic.first')::jsonb,(SELECT timezone FROM public.user_settings WHERE user_id='${id(1)}'),(SELECT version FROM public.user_settings WHERE user_id='${id(1)}'),${counts})`,
      ),
    ).toEqual([true, "Asia/Tokyo", 3, [0, 0, 0, 2, 2, 2]]);
  });
  it("records a no-op receipt without incrementing established versions or cursors", async () => {
    expect(
      await run(
        `${save()}${save({ ...request, requestId: id(1702), expectedVersion: 2 })}`,
        `jsonb_build_array(${saved},${counts})`,
      ),
    ).toEqual([
      {
        requestId: id(1702),
        userId: id(1),
        timezone: request.timezone,
        settingsVersion: 2,
        scopeRevision: 1,
      },
      [0, 0, 0, 2, 1, 1],
    ]);
    expect(
      await run(
        save({
          ...request,
          timezone: "UTC",
          expectedVersion: Number.MAX_SAFE_INTEGER,
        }),
        saved,
        1,
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';UPDATE public.scope_revisions SET revision=1 WHERE kind='personal' AND id='${id(1)}';`,
      ),
    ).toMatchObject({
      timezone: "UTC",
      settingsVersion: Number.MAX_SAFE_INTEGER,
      scopeRevision: 1,
    });
  });
  it("refuses stale versions even if their desired value matches, without leaving receipts or events", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...request, requestId: id(1702) }, "EB_VERSION_CONFLICT", "raise_exception")}`,
        counts,
      ),
    ).toEqual([0, 0, 0, 1, 1, 1]);
  });
  it("refuses malformed envelopes, unsupported zones and caller-supplied identity", async () => {
    for (const input of [
      null,
      [],
      {},
      { ...request, command: "timezone.reset" },
      { ...request, userId: id(2) },
      { ...request, budgetId: id(20) },
      { ...request, requestId: "invalid" },
      { ...request, expectedVersion: 0 },
      { ...request, expectedVersion: 1.5 },
      { ...request, expectedVersion: "1" },
      { ...request, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...request, timezone: null },
      { ...request, timezone: "UTC " },
      { ...request, timezone: "Synthetic/Invalid" },
      { ...request, timezone: "+01:00" },
    ])
      expect(await run(refuse(input), counts)).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it("refuses changed request reuse and receipt-key reuse across commands", async () => {
    expect(
      await run(
        `${save()}${refuse({ ...request, timezone: "Asia/Tokyo" }, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        counts,
      ),
    ).toEqual([0, 0, 0, 1, 1, 1]);
    expect(
      await run(
        `SELECT public.fn_onboarding_complete(${json({ command: "onboarding.complete", requestId: request.requestId })});${refuse(request, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `(SELECT timezone FROM public.user_settings WHERE user_id='${id(1)}')`,
      ),
    ).toBe("UTC");
  });
  it("rechecks active identity and membership even for an already committed request", async () => {
    expect(
      await run(
        refuse(request, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege"),
        counts,
        3,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0]);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.instance_members WHERE user_id='${id(2)}';${claims(2)}${refuse(request, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege")}`,
        counts,
        2,
      ),
    ).toEqual([0, 0, 0, 1, 1, 1]);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.sessions WHERE user_id='${id(1)}';${claims()}${refuse(request, "EB_UNAUTHENTICATED", "insufficient_privilege")}`,
        counts,
      ),
    ).toEqual([0, 0, 0, 1, 1, 1]);
    await sql(
      `BEGIN;${fixture}SET LOCAL ROLE authenticated;${refuse(request, "EB_UNAUTHENTICATED", "insufficient_privilege")}ROLLBACK;`,
    );
  });
  it("keeps function privileges narrow and rejects direct settings DML", async () => {
    for (const role of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_timezone_mutate(${json(request)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unauthorized timezone mutation';END $assert$;ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN UPDATE public.user_settings SET timezone='Asia/Tokyo' WHERE user_id='${id(1)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct settings write';END $assert$;`,
      counts,
    );
    expect(
      JSON.parse(
        await sql(
          `SELECT to_jsonb(proconfig) FROM pg_proc WHERE oid='public.fn_timezone_mutate(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual(["search_path=pg_catalog"]);
  });
  it("rolls back timezone and receipt state on version or cursor overflow", async () => {
    for (const [setup, command, message] of [
      [
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';`,
        { ...request, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
        request,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          refuse(command, message, "numeric_value_out_of_range"),
          `jsonb_build_array((SELECT timezone FROM public.user_settings WHERE user_id='${id(1)}'),${counts})`,
          1,
          setup,
        ),
      ).toEqual(["UTC", [0, 0, 0, 0, 0, 0]]);
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "allows only one competing expected-version write under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + "DELETE FROM public.budgets;");
        const participant = (input: unknown) => ({
          prepare: `CREATE FUNCTION pg_temp.save_timezone() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_timezone_mutate(${json(input)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.save_timezone() TO authenticated;`,
          run: `${claims()}SELECT pg_temp.save_timezone()`,
        });
        const results = await synchronizedSql(isolated, isolation, [
          participant(request),
          participant({
            ...request,
            requestId: id(1702),
            timezone: "Asia/Tokyo",
          }),
        ]);
        expect(results.filter((result) => result === "committed")).toHaveLength(
          1,
        );
        expect(results).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(JSON.parse(await isolated.sql(`SELECT ${counts};`))).toEqual([
          0, 0, 0, 1, 1, 1,
        ]);
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT to_jsonb(version) FROM public.user_settings WHERE user_id='${id(1)}';`,
            ),
          ),
        ).toBe(2);
      } finally {
        await isolated.dispose();
      }
    },
  );
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes exact duplicate requests under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + "DELETE FROM public.budgets;");
        const participant = {
          prepare: `CREATE FUNCTION pg_temp.save_timezone() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_timezone_mutate(${json(request)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.save_timezone() TO authenticated;`,
          run: `${claims()}SELECT pg_temp.save_timezone()`,
        };
        const results = await synchronizedSql(isolated, isolation, [
          participant,
          participant,
        ]);
        expect(results.filter((result) => result === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        if (isolation === "REPEATABLE READ")
          expect(results).toContain("stale-snapshot");
        expect(JSON.parse(await isolated.sql(`SELECT ${counts};`))).toEqual([
          0, 0, 0, 1, 1, 1,
        ]);
      } finally {
        await isolated.dispose();
      }
    },
  );
});
