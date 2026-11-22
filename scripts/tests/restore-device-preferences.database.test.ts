import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  requireRestoreStageResult,
  restoreStageResultSchema,
} from "../../packages/core/src/restore-staging.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  invalid,
  runRestoreControl,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";
import {
  setup,
  budgetStage,
  personalStage,
} from "./restore-publication-fixture.js";

const call = `public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}))`;
const selected = (row: Record<string, unknown> = {}) =>
  setup({
    rows: {
      "user-settings": [
        {
          ...settings,
          interface_language: "es",
          format_locale: "es-MX",
          appearance: "dark",
          ...row,
        },
      ],
    },
  });
describe("explicit archived device preference review", () => {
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
  it.each([
    ["device", "system", {}],
    ["light", "light", { version: 1, fontScale: 0.75 }],
    [
      "dark",
      "dark",
      { version: 1, fontScale: 2, budgetDestination: { kind: "planner" } },
    ],
  ] as const)(
    "returns only the archived %s device fields after complete group projection",
    async (appearance, theme, display) => {
      const reply: unknown = JSON.parse(
        (await last(
          `${selected({ appearance, display_preferences: JSON.stringify(display) })}SET LOCAL ROLE authenticated;SELECT ${call};`,
        ))!,
      );
      const parsed = restoreStageResultSchema.parse(reply);
      expect(
        requireRestoreStageResult(
          { operation: "device-preferences", stageId: parsed.stageId },
          reply,
        ),
      ).toEqual(reply);
      expect(parsed).toMatchObject({
        operation: "device-preferences",
        preferences: { language: "es", formatLocale: "es-MX", theme },
      });
      if (parsed.operation !== "device-preferences")
        throw new Error("Unexpected synthetic reply");
      expect(Object.keys(parsed.preferences!).sort()).toEqual([
        ...("budgetDestination" in display ? ["budgetDestination"] : []),
        "chartPreferences",
        ...("fontScale" in display ? ["fontScale"] : []),
        "formatLocale",
        "language",
        "maxEventsPerDay",
        "plannerHeaderType",
        "plannerPreferences",
        "theme",
      ]);
      expect(parsed.preferences).toMatchObject({
        chartPreferences: {},
        plannerPreferences: {},
        plannerHeaderType: 0,
        maxEventsPerDay: null,
      });
      expect(parsed.preferences?.fontScale).toBe(
        "fontScale" in display ? display.fontScale : undefined,
      );
      expect(parsed.preferences?.budgetDestination).toEqual(
        "budgetDestination" in display ? display.budgetDestination : undefined,
      );
      expect(parsed.personalStageId).toBe(parsed.stageId);
    },
  );
  it("returns no adoption candidate for budget-only recovery", async () => {
    const reply: unknown = JSON.parse(
      (await last(
        `${setup({ budgetOnly: true })}SET LOCAL ROLE authenticated;SELECT ${call};`,
      ))!,
    );
    expect(reply).toMatchObject({
      operation: "device-preferences",
      personalStageId: null,
      preferences: null,
    });
    expect(restoreStageResultSchema.safeParse(reply).success).toBe(true);
  });
  it("does not alter live preferences and binds the candidate to the selected personal peer", async () => {
    expect(
      await last(`${selected()}SELECT set_config('synthetic.original',(SELECT to_jsonb(s)::text FROM public.user_settings s WHERE user_id='${id(1)}'),true);
      SELECT set_config('synthetic.restore',${budgetStage}::text,true);SET LOCAL ROLE authenticated;
      SELECT set_config('synthetic.device',${call}::text,true);RESET ROLE;
      SELECT current_setting('synthetic.device')::jsonb->>'personalStageId'=${personalStage}::text,
        current_setting('synthetic.device')::jsonb->>'stageId'=${budgetStage}::text,
        current_setting('synthetic.original')::jsonb=(SELECT to_jsonb(s) FROM public.user_settings s WHERE user_id='${id(1)}');`),
    ).toBe("t|t|t");
  });
  it("refuses unselected and incompletely projected groups", async () => {
    for (const suffix of [
      "",
      `SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`,
    ])
      expect(
        await last(
          `${stage({}, true)}${suffix}SET LOCAL ROLE authenticated;${invalid(call)}SELECT true;`,
        ),
      ).toBe("t");
    expect(
      await last(`${stage({}, true)}SELECT set_config('synthetic.personal_stage',${target}::text,true);
      ${stage({}, false, id(71001))}SELECT set_config('synthetic.budget_stage',${target}::text,true);
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${personalStage},${budgetStage}]);
      SELECT eb_private.fn_portable_restore_project_step(${personalStage},0);
      SELECT set_config('synthetic.restore',${personalStage}::text,true);SET LOCAL ROLE authenticated;
      ${invalid(call)}SELECT true;`),
    ).toBe("t");
  });
  it("refuses ambiguous personal origins without choosing arbitrary settings", async () => {
    expect(
      await last(`${stage({}, true)}SELECT set_config('synthetic.first',${target}::text,true);
      ${stage({}, true, id(71002), id(51))}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[current_setting('synthetic.first')::uuid,${target}]);
      SELECT eb_private.fn_portable_restore_project_step(current_setting('synthetic.first')::uuid,0);SELECT eb_private.fn_portable_restore_project_step(${target},0);
      SET LOCAL ROLE authenticated;${invalid(call)}SELECT true;`),
    ).toBe("t");
  });
  it("rechecks current ownership, membership and every selected lease", async () => {
    expect(
      await last(
        `${selected()}${claims(2)}${refuse(`PERFORM ${call}`, "42501", "EB_DENIED")}SELECT true;`,
      ),
    ).toBe("t");
    expect(
      await last(`${selected()}DELETE FROM public.instance_members WHERE user_id='${id(1)}';SET LOCAL ROLE authenticated;
      ${refuse(`PERFORM ${call}`, "42501", "EB_MEMBERSHIP_REQUIRED")}SELECT true;`),
    ).toBe("t");
    expect(
      await last(`${selected()}UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${budgetStage};
      SET LOCAL ROLE authenticated;${refuse(`PERFORM ${call}`, "55000", "EB_RECOVERY_FAILED")}SELECT true;`),
    ).toBe("t");
  });
  it("refuses caller-selected origins and keeps the extraction helper private", async () => {
    expect(
      await last(`${selected()}SET LOCAL ROLE authenticated;
      ${invalid(`public.fn_restore_stage(${json({ operation: "device-preferences", personalStageId: id(51) })}||jsonb_build_object('stageId',${target}))`)}
      RESET ROLE;SELECT bool_and(NOT has_function_privilege(role,'eb_private.fn_portable_restore_device_preferences(uuid)','EXECUTE'))
      FROM unnest(ARRAY['anon','authenticated','service_role']) AS role;`),
    ).toBe("t");
  });
  it("refuses an internally corrupted projection instead of exposing unvalidated display choices", async () => {
    expect(
      await last(`${selected()}UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{display_preferences}',to_jsonb('{"version":2}'::text))
      WHERE stage_id=${personalStage} AND entity='user-settings';SET LOCAL ROLE authenticated;${invalid(call)}SELECT true;`),
    ).toBe("t");
  });
});
