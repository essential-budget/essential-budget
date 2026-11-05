import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  budgetCommandSchema,
  budgetMutationResultSchema,
  matchesBudgetReceipt,
} from "../../packages/core/src/budgets.js";
import { onboardingCategories } from "../../packages/core/src/onboarding-categories.js";
import { accountEntitySchema } from "../../packages/core/src/accounts.js";
import { categoryEntitySchema } from "../../packages/core/src/categories.js";
import { flowEntitySchema } from "../../packages/core/src/flows.js";
import { generateScheduleDueDates } from "../../packages/core/src/schedules.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { seed, remember } from "./backup-snapshot-fixture.js";
import {
  captureStage,
  target as restoreTarget,
} from "./portable-restore-fixture.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const sample = {
  command: "budget.sample",
  requestId: id(700),
  input: {
    name: " Synthetic sample ",
    currency: "USD",
    language: "en",
    startDate: "2028-02-29",
  },
};
const save = (request: unknown = sample) =>
  `SELECT set_config('synthetic.sample',public.fn_budget_mutate(${json(request)})::text,true);`;
const saved = "current_setting('synthetic.sample')::jsonb";
const target = `(${saved}->'entities'->0->'entity'->>'id')::uuid`;
const reject = (
  request: unknown,
  message = "EB_INVALID_INPUT",
  condition = "invalid_parameter_value",
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_budget_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN
    IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected sample command rejection'; END $assert$;`;
const clearOriginalAccess = (actor = 1) =>
  `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(actor)}';`;
const graphSchema = z.strictObject({
  result: budgetMutationResultSchema,
  accounts: z.array(accountEntitySchema),
  categories: z.array(categoryEntitySchema),
  flows: z.array(flowEntitySchema),
  receipts: z.number(),
  revision: z.number(),
  personalRevision: z.number(),
  selection: z.boolean(),
  welcomeComplete: z.boolean(),
  settingsVersion: z.number(),
});
const graph = `jsonb_build_object('result',${saved},
  'accounts',(SELECT jsonb_agg(eb_private.fn_account_json(budget_id,id) ORDER BY sort_order) FROM public.accounts WHERE budget_id=${target}),
  'categories',(SELECT jsonb_agg(eb_private.fn_category_json(budget_id,id) ORDER BY sort_order) FROM public.categories WHERE budget_id=${target}),
  'flows',(SELECT jsonb_agg(eb_private.fn_flow_json(budget_id,id) ORDER BY sort_order) FROM public.flows WHERE budget_id=${target}),
  'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id=${target}),
  'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=${target}),
  'personalRevision',(SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${id(1)}'),
  'selection',(SELECT last_selected_budget_id=${target} FROM public.user_settings WHERE user_id='${id(1)}'),
  'welcomeComplete',(SELECT welcome_complete FROM public.user_settings WHERE user_id='${id(1)}'),
  'settingsVersion',(SELECT version FROM public.user_settings WHERE user_id='${id(1)}'))`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.budgets),(SELECT count(*) FROM public.accounts),
  (SELECT count(*) FROM public.categories),(SELECT count(*) FROM public.flows),(SELECT count(*) FROM public.schedules),
  (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;

describe("explicit atomic localized onboarding samples", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const run = async (
    body: string,
    query: string = saved,
    actor = 1,
    setup = "",
  ): Promise<unknown> => {
    const output = await sql(
      `BEGIN;${fixture}${clearOriginalAccess(actor)}${setup}${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
    );
    return JSON.parse(output.split("\n").at(-1) ?? "");
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each(["en", "es"] as const)(
    "creates the complete %s graph only from the explicit selection",
    async (language) => {
      const request = { ...sample, input: { ...sample.input, language } };
      const actual = graphSchema.parse(await run(save(request), graph));
      expect(matchesBudgetReceipt(request, actual.result)).toBe(true);
      expect(actual.result.entities[0]?.entity).toMatchObject({
        name: "Synthetic sample",
        currency: "USD",
        permission: "owner",
        themeId: null,
        iconSetId: null,
        receiptsFirst: false,
        isAiGenerated: false,
      });
      expect(actual.accounts).toHaveLength(1);
      expect(actual.accounts[0]).toMatchObject({
        name:
          language === "en" ? "Sample Checking" : "Cuenta corriente de ejemplo",
        balance: 200000,
        type: "checking",
        bankAccountId: null,
      });
      expect(
        actual.categories.map((row) => ({
          name: row.name,
          type: row.type,
          iconName: row.iconName,
          sortOrder: row.sortOrder,
        })),
      ).toEqual(
        onboardingCategories(language).map(
          ({ name, type, iconName, sortOrder }) => ({
            name,
            type,
            iconName,
            sortOrder,
          }),
        ),
      );
      const chart = onboardingCategories(language);
      for (const [index, category] of actual.categories.entries()) {
        const key = chart[index]!.parentKey;
        expect(category.parentId).toBe(
          key === null
            ? null
            : actual.categories[chart.findIndex((row) => row.key === key)]!.id,
        );
      }
      expect(actual.flows).toHaveLength(30);
      for (const [position, key] of [
        [13, "phone"],
        [14, "internet"],
        [15, "water"],
        [16, "natural-gas"],
        [17, "electric"],
      ] as const) {
        const category = actual.categories.find(
          (row) => row.id === actual.flows[position]!.categoryId,
        );
        expect(category?.name).toBe(chart.find((row) => row.key === key)!.name);
      }
      expect(
        actual.flows.filter((flow) => flow.description !== null),
      ).toHaveLength(27);
      expect(
        actual.flows.filter((flow) => flow.bankDescription !== null),
      ).toHaveLength(24);
      expect(actual.flows[0]!.description).toBe(
        language === "en"
          ? "Sample recurring entry for Primary Paycheck."
          : "Ejemplo recurrente de Sueldo principal.",
      );
      expect(actual.flows[0]!.bankDescription).toBe(
        language === "en"
          ? "SAMPLE PRIMARY PAYCHECK"
          : "EJEMPLO SUELDO PRINCIPAL",
      );
      expect(actual.flows.flatMap((flow) => flow.schedules)).toHaveLength(31);
      expect(actual.flows[0]).toMatchObject({
        name: language === "en" ? "Primary Paycheck" : "Sueldo principal",
        autoPay: true,
        schedules: [{ amount: 125000, kind: "weekly", weekdays: [6] }],
      });
      expect(actual.flows[24]).toMatchObject({
        showProgress: true,
        spansPeriod: true,
        autoPay: false,
        schedules: [{ amount: 10000 }],
      });
      expect(actual.flows[26]?.schedules[0]?.intervalEvery).toBe(2);
      expect(actual.flows[27]?.schedules[0]).toMatchObject({
        startDate: "2028-12-01",
        intervalEvery: 12,
        monthDays: [1],
      });
      expect(actual.flows[28]?.schedules[0]?.startDate).toBe("2028-12-01");
      expect(actual.receipts).toBe(76);
      expect(actual.revision).toBe(76);
      expect(actual.personalRevision).toBe(1);
      expect(actual).toMatchObject({
        selection: true,
        welcomeComplete: true,
        settingsVersion: 2,
      });
      expect(actual.result.scopeRevision).toBe(actual.revision);
      for (const flow of actual.flows) {
        expect(flow.accountId).toBe(actual.accounts[0]!.id);
        expect(
          actual.categories.some((category) => category.id === flow.categoryId),
        ).toBe(true);

        for (const schedule of flow.schedules) {
          expect(schedule.startDate! >= sample.input.startDate).toBe(true);
          expect(Number.isSafeInteger(schedule.amount)).toBe(true);
          expect(schedule.resolvedPositions).toEqual([]);
        }
      }
    },
  );

  it("keeps the immutable server category template identical to the shared chart", async () => {
    for (const language of ["en", "es"] as const) {
      const actual: unknown = JSON.parse(
        await sql(
          `SELECT eb_private.fn_onboarding_template('${language}')->'categories';`,
        ),
      );
      expect(actual).toEqual(onboardingCategories(language));
    }
    for (const language of ["NULL", "'fr'"])
      await sql(`DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_onboarding_template(${language});
      EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Accepted unsupported language'; END $assert$;`);
  });

  it.each([
    ["JPY", 1],
    ["USD", 100],
    ["BHD", 1000],
  ] as const)(
    "uses exact integer minor units for %s",
    async (currency, multiplier) => {
      const actual = graphSchema.parse(
        await run(
          save({ ...sample, input: { ...sample.input, currency } }),
          graph,
        ),
      );
      expect(actual.accounts[0]!.balance).toBe(2000 * multiplier);
      expect(actual.flows[0]!.schedules[0]!.amount).toBe(1250 * multiplier);
      expect(
        actual.flows[6]!.schedules.map((schedule) => schedule.amount).sort(
          (a, b) => a - b,
        ),
      ).toEqual([5, 15].map((amount) => amount * multiplier));
    },
  );

  it("respects four-digit currency metadata at the database precision boundary", async () => {
    // Disposable catalog fixture only; no unsupported currency is added to the product.
    const actual = graphSchema.parse(
      await run(
        save(),
        graph,
        1,
        "UPDATE public.currencies SET minor_digits=4 WHERE code='USD';",
      ),
    );
    expect(actual.accounts[0]!.balance).toBe(20000000);
    expect(actual.flows[0]!.schedules[0]!.amount).toBe(12500000);
  });

  it.each(["2028-02-29", "2028-12-01", "2028-12-31", "9999-12-01"])(
    "anchors monthly, weekly and annual dates safely from %s",
    async (startDate) => {
      const actual = graphSchema.parse(
        await run(
          save({ ...sample, input: { ...sample.input, startDate } }),
          graph,
        ),
      );
      const year =
        startDate > "2028-12-01" && startDate < "9999"
          ? "2029"
          : startDate.slice(0, 4);
      expect(actual.flows[27]!.schedules[0]!.startDate).toBe(`${year}-12-01`);
      if (startDate === "2028-02-29") {
        expect(
          generateScheduleDueDates(
            {
              kind: "monthly",
              startDate,
              intervalEvery: 1,
              monthDays: [32],
              endDate: null,
              startingPosition: 1,
            },
            "2028-04-30",
          ),
        ).toEqual(["2028-02-29", "2028-03-31", "2028-04-30"]);
        expect(actual.flows[2]!.schedules[0]).toMatchObject({
          startDate,
          monthDays: [32],
        });
      }
    },
  );

  it("keeps a new session empty until sample selection or manual creation", async () => {
    expect(
      await run(
        "SELECT public.fn_session_bootstrap();",
        counts,
        1,
        `DELETE FROM public.budgets WHERE id='${budget}';`,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(
      await run(
        save({
          command: "budget.create",
          requestId: sample.requestId,
          input: { name: "Manual", currency: "USD" },
        }),
        counts,
      ),
    ).toEqual([2, 0, 0, 0, 0, 1, 2, 2]);
  });

  it("rejects forged graph/authority, missing inputs, unsupported dates and currencies before writes", async () => {
    const invalid = [
      null,
      {},
      { ...sample, actorId: id(2) },
      { ...sample, input: null },
      { ...sample, input: {} },
      ...[
        { language: "fr" },
        { language: null },
        { startDate: "2027-02-29" },
        { startDate: "0000-01-01" },
        { startDate: "9999-12-02" },
        { startDate: null },
        { accounts: [] },
        { balance: 100 },
        { themeId: id(1) },
        { receiptsFirst: true },
      ].map((patch) => ({ ...sample, input: { ...sample.input, ...patch } })),
    ];
    for (const request of invalid) {
      expect(budgetCommandSchema.safeParse(request).success).toBe(false);
      expect(await run(reject(request), counts)).toEqual([
        1, 0, 0, 0, 0, 0, 0, 0,
      ]);
    }
    for (const currency of ["ZZZ", "CLF", "usd", null, 1])
      expect(
        await run(
          reject(
            { ...sample, input: { ...sample.input, currency } },
            "EB_UNSUPPORTED_CURRENCY",
          ),
          counts,
        ),
      ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it.each([2, 4, 5, 6])(
    "allows approved member %s to create only their own sample",
    async (actor) => {
      expect(
        await run(
          save(),
          `(SELECT jsonb_agg(jsonb_build_object('actor',user_id,'role',role)) FROM public.budget_access WHERE budget_id=${target})`,
          actor,
        ),
      ).toEqual([{ actor: id(actor), role: "owner" }]);
    },
  );

  it("rejects unauthenticated and unapproved callers and denies all template/seed entry points", async () => {
    await sql(
      `BEGIN;${fixture}SET LOCAL ROLE authenticated;${reject(sample, "EB_UNAUTHENTICATED", "insufficient_privilege")}ROLLBACK;`,
    );
    expect(
      await run(
        reject(sample, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege"),
        counts,
        3,
      ),
    ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    for (const role of ["anon", "authenticated", "service_role"])
      await sql(`BEGIN;SET LOCAL ROLE ${role};
      DO $assert$ BEGIN
        BEGIN PERFORM eb_private.fn_onboarding_template('en');RAISE EXCEPTION 'Template escaped its boundary';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
        BEGIN PERFORM eb_private.fn_seed_sample_budget('${budget}','en',DATE '2028-02-29');RAISE EXCEPTION 'Seed escaped its boundary';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
      END $assert$;ROLLBACK;`);
    for (const role of ["anon", "service_role"])
      await sql(`BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN
      BEGIN PERFORM public.fn_budget_mutate(${json(sample)});EXCEPTION WHEN insufficient_privilege THEN RETURN;END;
      RAISE EXCEPTION 'Unauthorized sample entry point';END $assert$;ROLLBACK;`);
  });

  it("replays the exact committed graph without duplicates and rechecks ownership", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',${saved}::text,true);${save(budgetCommandSchema.parse(sample))}
      ${reject({ ...sample, input: { ...sample.input, language: "es" } }, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_array(${saved}=current_setting('synthetic.first')::jsonb,${counts})`,
      ),
    ).toEqual([true, [2, 1, 44, 30, 31, 76, 78, 77]]);
    expect(
      await run(
        `${save()}RESET ROLE;INSERT INTO public.budget_access(budget_id,user_id,role) VALUES(${target},'${id(4)}','owner');UPDATE public.budget_access SET role='view' WHERE budget_id=${target} AND user_id='${id(1)}';${claims()}
      ${reject(sample, "EB_DENIED", "insufficient_privilege")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(76);
  });

  it.each(["view", "edit", "owner"])(
    "refuses a new sample for existing %s access but preserves exact replay",
    async (role) => {
      const existing = `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budget}','${id(1)}','${role}');`;
      expect(
        await run(
          reject(
            sample,
            "EB_SAMPLE_BUDGET_EXISTS",
            "object_not_in_prerequisite_state",
          ),
          counts,
          1,
          existing,
        ),
      ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
      expect(
        await run(
          `${save()}${reject({ ...sample, requestId: id(701) }, "EB_SAMPLE_BUDGET_EXISTS", "object_not_in_prerequisite_state")}${save()}`,
          counts,
        ),
      ).toEqual([2, 1, 44, 30, 31, 76, 78, 77]);
    },
  );

  it("selects the sample and completes welcome through centralized bootstrap", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.bootstrap',public.fn_session_bootstrap()::text,true);`,
        `jsonb_build_array(current_setting('synthetic.bootstrap')::jsonb->>'selectedBudgetId'=${saved}->'entities'->0->'entity'->>'id',
        (SELECT count(*) FROM public.scope_changes WHERE entity_kind='settings' AND scope_id='${id(1)}' AND entity_version=2),
        (SELECT bool_and(revision=1) FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${id(1)}'))`,
      ),
    ).toEqual([true, 1, true]);
    expect(
      await run(
        reject(sample, "EB_VERSION_OVERFLOW", "numeric_value_out_of_range"),
        counts,
        1,
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';`,
      ),
    ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("rolls back the entire graph when the final flow fails or the final personal revision is exhausted", async () => {
    const failure = `DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_mutate(${json(sample)});EXCEPTION WHEN check_violation THEN RETURN;END;RAISE EXCEPTION 'Missing late sample failure';END $assert$;`;
    expect(
      await run(
        failure,
        counts,
        1,
        "ALTER TABLE public.flows ADD CONSTRAINT synthetic_sample_rollback CHECK(name <> 'Video Subscription') NOT VALID;",
      ),
    ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(
      await run(
        reject(sample, "EB_REVISION_OVERFLOW", "numeric_value_out_of_range"),
        counts,
        1,
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
      ),
    ).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it.each(["en", "es"] as const)(
    "captures and validates every %s sample row for portable recovery",
    async (language) => {
      const setup = seed.replaceAll(`'${budget}'`, target);
      const stage = captureStage
        .replaceAll(`'${budget}'`, target)
        .replace(
          "BEGIN\n",
          `BEGIN\n  root:=jsonb_set(root,'{sourceId}',to_jsonb(${target}));\n`,
        );
      expect(
        await run(
          `${save({ ...sample, input: { ...sample.input, language } })}RESET ROLE;${setup}${remember}${stage}
      SELECT eb_private.fn_portable_restore_validate(${restoreTarget},ARRAY[${restoreTarget}]);
      SELECT eb_private.fn_portable_restore_map(${restoreTarget},ARRAY[${restoreTarget}]);
      SELECT eb_private.fn_portable_restore_history_map(${restoreTarget});
      SELECT eb_private.fn_portable_restore_actor_map(${restoreTarget});`,
          `jsonb_build_object('counts',(SELECT jsonb_object_agg(entity,amount) FROM (SELECT entity,count(*) AS amount FROM eb_private.backup_snapshot_rows GROUP BY entity) r),
        'projected',(SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=${restoreTarget}
          AND eb_private.fn_portable_restore_project_budget_row(${restoreTarget},entity,source_key) IS NOT NULL),
        'rows',(SELECT count(*) FROM eb_private.backup_snapshot_rows))`,
        ),
      ).toMatchObject({
        counts: {
          budget: 1,
          "budget-guard": 1,
          account: 1,
          category: 44,
          flow: 30,
          schedule: 31,
        },
        projected: 108,
        rows: 108,
      });
    },
  );

  it("retains the mandatory recovery gate for local sample creation", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(`SET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();
        ${reject(sample, "EB_RECOVERY_REQUIRED", "object_not_in_prerequisite_state")}`);
      expect(await local.sql(`SELECT ${counts};`)).toBe(
        "[0, 0, 0, 0, 0, 0, 0, 0]",
      );
      for (const signature of [
        "eb_private.fn_onboarding_template(text)",
        "eb_private.fn_seed_sample_budget(uuid,text,date)",
      ])
        expect(
          await local.sql(
            `SELECT has_function_privilege('eb_local_app','${signature}','EXECUTE')`,
          ),
        ).toBe("f");
    } finally {
      await local.dispose();
    }
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "deduplicates simultaneous selections under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + clearOriginalAccess());
        const participant = {
          prepare: `CREATE FUNCTION pg_temp.select_sample() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
        PERFORM public.fn_budget_mutate(${json(sample)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;
        GRANT EXECUTE ON FUNCTION pg_temp.select_sample() TO authenticated;`,
          run: `${claims()}SELECT pg_temp.select_sample()`,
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
        const actual: unknown = JSON.parse(
          await isolated.sql(`SELECT ${counts};`),
        );
        expect(actual).toEqual([2, 1, 44, 30, 31, 76, 78, 77]);
        await isolated.sql(
          `DELETE FROM public.budgets WHERE id<>'${budget}';DELETE FROM public.mutation_receipts;DELETE FROM public.scope_changes;DELETE FROM public.change_delivery;`,
        );
        const distinct = (requestId: string) => ({
          prepare: `CREATE FUNCTION pg_temp.select_sample_distinct() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
            PERFORM public.fn_budget_mutate(${json({ ...sample, requestId })});RETURN 'committed';
            EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
              WHEN object_not_in_prerequisite_state THEN IF SQLERRM='EB_SAMPLE_BUDGET_EXISTS' THEN RETURN 'already-started';END IF;RAISE;END $test$;
            GRANT EXECUTE ON FUNCTION pg_temp.select_sample_distinct() TO authenticated;`,
          run: `${claims()}SELECT pg_temp.select_sample_distinct()`,
        });
        const outcomes = await synchronizedSql(isolated, isolation, [
          distinct(id(702)),
          distinct(id(703)),
        ]);
        expect(outcomes.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(outcomes).toContain(
          isolation === "READ COMMITTED" ? "already-started" : "stale-snapshot",
        );
        expect(JSON.parse(await isolated.sql(`SELECT ${counts};`))).toEqual([
          2, 1, 44, 30, 31, 76, 78, 77,
        ]);
      } finally {
        await isolated.dispose();
      }
    },
  );
});
