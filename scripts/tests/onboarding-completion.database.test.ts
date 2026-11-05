import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { onboardingReceiptSchema } from "../../packages/core/src/onboarding.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { bootstrapSchema } from "../../packages/core/src/bootstrap.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
const request = { command: "onboarding.complete", requestId: id(740) };
const save = (input: unknown = request) =>
  `SELECT set_config('synthetic.welcome',public.fn_onboarding_complete(${json(input)})::text,true);`;
const saved = "current_setting('synthetic.welcome')::jsonb";
const refuse = (
  input: unknown,
  message = "EB_INVALID_INPUT",
  condition = "invalid_parameter_value",
) => `DO $assert$ BEGIN
 BEGIN PERFORM public.fn_onboarding_complete(${json(input)});EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
 RAISE EXCEPTION 'Expected welcome refusal';END $assert$;`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.categories),
 (SELECT count(*) FROM public.flows),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
describe("persisted no-budget welcome completion", () => {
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
  it("exposes welcome state through bootstrap and persists Skip without creating financial data", async () => {
    const before = bootstrapSchema.parse(
      await run("SELECT 1;", "public.fn_session_bootstrap()"),
    );
    expect(before).toMatchObject({
      state: "ready",
      welcomeComplete: false,
      budgets: [],
    });
    const result = onboardingReceiptSchema.parse(await run(save()));
    expect(result).toEqual({
      requestId: request.requestId,
      welcomeComplete: true,
      settingsVersion: 2,
      scopeRevision: 1,
    });
    expect(await run(save(), counts)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(
      bootstrapSchema.parse(await run(save(), "public.fn_session_bootstrap()")),
    ).toMatchObject({
      welcomeComplete: true,
      selectedBudgetId: null,
      budgets: [],
      scopeRevision: 1,
    });
    expect(
      await run(
        save(),
        `(SELECT count(*) FROM public.user_settings WHERE welcome_complete)`,
      ),
    ).toBe(1);
  });
  it("delivers current-user settings invalidation through the supported cursor without forcing a session reset", async () => {
    const result = changeReadResultSchema.parse(
      await run(
        save(),
        `public.fn_changes_read(${json({ scope: { kind: "personal", id: id(1) }, afterRevision: 0 })})`,
      ),
    );
    expect(result).toEqual({
      state: "changes",
      scope: { kind: "personal", id: id(1) },
      afterRevision: 0,
      scopeRevision: 1,
      minimumRetainedRevision: 0,
      changes: [
        {
          entityKind: "settings",
          entityId: id(1),
          entityVersion: 2,
          operation: "invalidate",
          scopeRevision: 1,
          requestId: request.requestId,
        },
      ],
    });
  });
  it("preserves unrelated personal fields, selection and current versions on repeated completion", async () => {
    const setup = `UPDATE public.user_settings SET interface_language='es',format_locale='es-ES',appearance='dark' WHERE user_id='${id(1)}';`;
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',${saved}::text,true);${save()}${save({ ...request, requestId: id(741) })}`,
        `jsonb_build_object('version',(SELECT version FROM public.user_settings WHERE user_id='${id(1)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${id(1)}'),
    'preferences',(SELECT jsonb_build_array(interface_language,format_locale,appearance,last_selected_budget_id) FROM public.user_settings WHERE user_id='${id(1)}'),
    'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes))`,
        1,
        setup,
      ),
    ).toEqual({
      version: 2,
      revision: 1,
      preferences: ["es", "es-ES", "dark", null],
      receipts: 2,
      events: 1,
    });
  });
  it("returns the identical receipt on lost-response replay", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',${saved}::text,true);${save()}`,
        `jsonb_build_array(${saved}=current_setting('synthetic.first')::jsonb,${counts})`,
      ),
    ).toEqual([true, [0, 0, 0, 0, 1, 1, 1]]);
  });
  it("establishes a real positive cursor for already-complete imported metadata without changing its version", async () => {
    expect(
      await run(
        save(),
        saved,
        1,
        `UPDATE public.user_settings SET welcome_complete=true WHERE user_id='${id(1)}';`,
      ),
    ).toEqual({
      requestId: request.requestId,
      welcomeComplete: true,
      settingsVersion: 1,
      scopeRevision: 1,
    });
  });
  it("rejects caller identity, budgets, reset flags and missing or invalid envelopes", async () => {
    for (const input of [
      null,
      [],
      {},
      { ...request, command: "onboarding.reset" },
      { ...request, userId: id(2) },
      { ...request, budgetId: id(20) },
      { ...request, welcomeComplete: false },
      { ...request, input: {} },
      { ...request, requestId: "invalid" },
    ])
      expect(await run(refuse(input), counts)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
  it("rechecks membership and Auth on replay and denies service/anonymous execution", async () => {
    expect(
      await run(
        refuse(request, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege"),
        counts,
        3,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0, 0]);
    await sql(
      `BEGIN;${fixture}SET LOCAL ROLE authenticated;${refuse(request, "EB_UNAUTHENTICATED", "insufficient_privilege")}ROLLBACK;`,
    );
    for (const role of ["anon", "service_role"])
      await sql(
        `BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM public.fn_onboarding_complete(${json(request)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unauthorized welcome completion';END $assert$;ROLLBACK;`,
      );
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.instance_members WHERE user_id='${id(2)}';${claims(2)}${refuse(request, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege")}`,
        counts,
        2,
      ),
    ).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.sessions WHERE user_id='${id(1)}';${claims()}${refuse(request, "EB_UNAUTHENTICATED", "insufficient_privilege")}`,
        counts,
      ),
    ).toEqual([0, 0, 0, 0, 1, 1, 1]);
  });
  it("refuses receipt-key reuse across commands and rolls back version/revision failures", async () => {
    expect(
      await run(
        `SELECT public.fn_budget_mutate(${json({ command: "budget.create", requestId: request.requestId, input: { name: "Synthetic manual", currency: "USD" } })});${refuse(request, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `(SELECT welcome_complete FROM public.user_settings WHERE user_id='${id(1)}')`,
      ),
    ).toBe(false);
    for (const [setup, code] of [
      [
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';`,
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
        "EB_REVISION_OVERFLOW",
      ],
    ])
      expect(
        await run(
          refuse(request, code, "numeric_value_out_of_range"),
          `jsonb_build_array((SELECT welcome_complete FROM public.user_settings WHERE user_id='${id(1)}'),${counts})`,
          1,
          setup,
        ),
      ).toEqual([false, [0, 0, 0, 0, 0, 0, 0]]);
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes concurrent completion under %s",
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
          prepare: `CREATE FUNCTION pg_temp.complete_welcome() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_onboarding_complete(${json(request)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.complete_welcome() TO authenticated;`,
          run: `${claims()}SELECT pg_temp.complete_welcome()`,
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
          0, 0, 0, 0, 1, 1, 1,
        ]);
      } finally {
        await isolated.dispose();
      }
    },
  );
});
