import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  budgetNavigationSchema,
  budgetNavigationReceiptSchema,
} from "../../packages/core/src/budget-navigation.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const seed = `${fixture}
 INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic second','USD'),('${id(22)}','Synthetic unrelated','BHD');
 INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(21)}','${id(1)}','owner'),('${id(21)}','${id(6)}','view'),('${id(22)}','${id(2)}','owner');
 INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order) VALUES ('${id(1)}','${id(20)}',0),('${id(6)}','${id(20)}',0);
 INSERT INTO public.accounts(id,budget_id,name,balance,type) VALUES ('${id(30)}','${id(20)}','Synthetic checking',12345,'checking');`;
const selection = {
  command: "budget.select",
  requestId: id(760),
  expectedVersion: 1,
  budgetId: id(20),
};
const ordering = {
  command: "budget.reorder",
  requestId: id(761),
  expectedVersion: 1,
  orderedBudgetIds: [id(21), id(20)],
};
const read = "public.fn_budget_navigation_read('{}'::jsonb)";
const saved = "current_setting('synthetic.navigation')::jsonb";
const save = (input: unknown = selection) =>
  `SELECT set_config('synthetic.navigation',public.fn_budget_navigation_mutate(${json(input)})::text,true);`;
const refuse = (
  input: unknown,
  message = "EB_INVALID_INPUT",
  condition = "invalid_parameter_value",
  operation = "mutate",
) => `DO $assert$ BEGIN
 BEGIN PERFORM public.fn_budget_navigation_${operation}(${json(input)});EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
 RAISE EXCEPTION 'Expected navigation refusal';END $assert$;`;
const counts = `jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.scope_changes),(SELECT count(*) FROM public.change_delivery))`;
const financial = `jsonb_build_array((SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM public.budgets b),(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.accounts a))`;
const owned = `jsonb_build_array((SELECT to_jsonb(s) FROM public.user_settings s WHERE user_id='${id(1)}'),(SELECT jsonb_agg(to_jsonb(o) ORDER BY user_id,budget_id) FROM public.user_budget_sort o),${counts})`;

describe("personal budget selection and ordering SQL", () => {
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
          `BEGIN;${seed}${setup}${claims(actor)}${body}RESET ROLE;SELECT to_jsonb(${query});ROLLBACK;`,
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
  it("reads only the acting person's selection and complete authorized order", async () => {
    for (const [actor, orderedBudgetIds] of [
      [1, [id(20), id(21)]],
      [2, [id(20), id(22)]],
      [5, []],
      [6, [id(20), id(21)]],
    ] as const) {
      const result = budgetNavigationSchema.parse(
        await run(
          `SELECT set_config('synthetic.navigation',${read}::text,true);`,
          saved,
          actor,
        ),
      );
      expect(result).toEqual({
        selectedBudgetId: null,
        orderedBudgetIds,
        version: 1,
        scopeRevision: 0,
      });
    }
  });
  it.each([1, 2, 6])(
    "persists actor %s selection and clearing without editing budget data or another person",
    async (actor) => {
      expect(
        await run(
          `${save()}RESET ROLE;SELECT set_config('synthetic.first',${saved}::text,true);${claims(actor)}${save({ ...selection, requestId: id(762), expectedVersion: 2, budgetId: null })}`,
          `jsonb_build_object('selected',current_setting('synthetic.first')::jsonb->'selectedBudgetId','cleared',${saved}->'selectedBudgetId','version',${saved}->'version',
   'financialUnchanged',${financial}=current_setting('synthetic.financial')::jsonb,'otherSettings',(SELECT count(*) FROM public.user_settings WHERE user_id<>'${id(actor)}' AND version<>1),
   'bootstrapSelection',public.fn_session_bootstrap()->'selectedBudgetId','welcome',(SELECT welcome_complete FROM public.user_settings WHERE user_id='${id(actor)}'))`,
          actor,
          `SELECT set_config('synthetic.financial',${financial}::text,true);`,
        ),
      ).toEqual({
        selected: id(20),
        cleared: null,
        version: 3,
        financialUnchanged: true,
        otherSettings: 0,
        bootstrapSelection: null,
        welcome: false,
      });
    },
  );
  it("persists complete ordering in navigation, collection and bootstrap while leaving other people unchanged", async () => {
    expect(
      await run(
        save(ordering),
        `jsonb_build_object('receipt',${saved},'collection',(SELECT jsonb_agg(b->'id') FROM jsonb_array_elements(public.fn_budgets_read('{}')->'budgets') b),
   'bootstrap',(SELECT jsonb_agg(b->'id') FROM jsonb_array_elements(public.fn_session_bootstrap()->'budgets') b),
   'otherOrder',(SELECT jsonb_agg(jsonb_build_array(sort_order,version)) FROM public.user_budget_sort WHERE user_id='${id(6)}'),
   'financialUnchanged',${financial}=current_setting('synthetic.financial')::jsonb,'counts',${counts})`,
        1,
        `SELECT set_config('synthetic.financial',${financial}::text,true);`,
      ),
    ).toEqual({
      receipt: {
        requestId: id(761),
        selectedBudgetId: null,
        orderedBudgetIds: [id(21), id(20)],
        version: 2,
        scopeRevision: 1,
      },
      collection: [id(21), id(20)],
      bootstrap: [id(21), id(20)],
      otherOrder: [[0, 1]],
      financialUnchanged: true,
      counts: [1, 1, 1],
    });
  });
  it("includes the committed selection and sort versions in the existing portable personal source", async () => {
    expect(
      await run(
        `${save(ordering)}${save({ ...selection, expectedVersion: 2 })}`,
        `(WITH rows AS (SELECT value->>'entity' AS entity,(value->>'payload')::jsonb AS payload FROM eb_private.fn_personal_export_source() value)
       SELECT jsonb_build_object('selection',(SELECT payload->'last_selected_budget_id' FROM rows WHERE entity='user-settings'),
       'order',(SELECT jsonb_agg(jsonb_build_array(payload->'budget_id',payload->'sort_order',payload->'version') ORDER BY (payload->>'sort_order')::numeric) FROM rows WHERE entity='user-budget-sort')))`,
      ),
    ).toEqual({
      selection: id(20),
      order: [
        [id(21), "1", "1"],
        [id(20), "2", "2"],
      ],
    });
  });
  it("replays the exact committed receipt and keeps unchanged selection or order versions and events stable", async () => {
    for (const command of [selection, ordering]) {
      expect(
        await run(
          `${save(command)}SELECT set_config('synthetic.first',${saved}::text,true);${save(command)}SELECT set_config('synthetic.replayed',(${saved}=current_setting('synthetic.first')::jsonb)::text,true);${save({ ...command, requestId: id(763), expectedVersion: 2 })}`,
          `jsonb_build_array(current_setting('synthetic.replayed')::boolean,${saved}->'version',${saved}->'scopeRevision',${counts})`,
        ),
      ).toEqual([true, 2, 1, [2, 1, 1]]);
    }
  });
  it("keeps a previous receipt immutable after a later independent navigation write", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',${saved}::text,true);${save({ ...ordering, expectedVersion: 2 })}${save()}`,
        `jsonb_build_array(${saved}=current_setting('synthetic.first')::jsonb,${read}->'orderedBudgetIds',${read}->'version',${counts})`,
      ),
    ).toEqual([true, [id(21), id(20)], 3, [2, 2, 2]]);
  });
  it("rejects malformed envelopes, duplicate IDs, caller authority and unsafe versions without writes", async () => {
    const invalid = [
      null,
      [],
      {},
      { ...selection, command: "budget.delete" },
      { ...selection, userId: id(2) },
      { ...selection, budgetId: "invalid" },
      { ...selection, expectedVersion: 0 },
      { ...selection, expectedVersion: 1.1 },
      { ...selection, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...selection, requestId: null },
      { ...ordering, orderedBudgetIds: null },
      { ...ordering, orderedBudgetIds: [id(20), id(20)] },
      { ...ordering, orderedBudgetIds: [null] },
      { ...ordering, orderedBudgetIds: [20] },
      {
        ...ordering,
        orderedBudgetIds: [id(20).toUpperCase().replace("4000", "ABCD")],
      },
      { ...ordering, budgetId: id(20) },
    ];
    expect(
      await run(invalid.map((input) => refuse(input)).join("\n"), counts),
    ).toEqual([0, 0, 0]);
    for (const input of [null, [], { userId: id(1) }, false])
      await run(
        refuse(input, "EB_INVALID_INPUT", "invalid_parameter_value", "read"),
        counts,
      );
  });
  it("denies inaccessible budgets even for instance administrators and never rewrites someone else's order", async () => {
    for (const actor of [1, 5, 6])
      expect(
        await run(
          `${refuse({ ...selection, budgetId: id(22) }, "EB_DENIED", "insufficient_privilege")}${refuse({ ...ordering, orderedBudgetIds: [id(22)] }, "EB_DENIED", "insufficient_privilege")}`,
          counts,
          actor,
        ),
      ).toEqual([0, 0, 0]);
  });
  it("requires current membership and Auth for reads and before receipt replay", async () => {
    await run(
      refuse(selection, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege"),
      counts,
      3,
    );
    await run(
      refuse({}, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege", "read"),
      counts,
      3,
    );
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.instance_members WHERE user_id='${id(6)}';${claims(6)}${refuse(selection, "EB_MEMBERSHIP_REQUIRED", "insufficient_privilege")}`,
        counts,
        6,
      ),
    ).toEqual([1, 1, 1]);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM auth.sessions WHERE user_id='${id(1)}';${claims()}${refuse(selection, "EB_UNAUTHENTICATED", "insufficient_privilege")}${refuse({}, "EB_UNAUTHENTICATED", "insufficient_privilege", "read")}`,
        counts,
      ),
    ).toEqual([1, 1, 1]);
  });
  it("rechecks referenced budget rights before both selection and ordering replay", async () => {
    for (const command of [selection, ordering])
      expect(
        await run(
          `${save(command)}RESET ROLE;DELETE FROM public.budget_access WHERE user_id='${id(6)}' AND budget_id='${id(20)}';${claims(6)}${refuse(command, "EB_DENIED", "insufficient_privilege")}`,
          counts,
          6,
        ),
      ).toEqual([1, 1, 1]);
  });
  it("rejects stale versions, omitted authorized budgets and request-key collisions", async () => {
    expect(
      await run(
        `${refuse({ ...selection, expectedVersion: 2 }, "EB_VERSION_CONFLICT", "raise_exception")}${refuse({ ...ordering, orderedBudgetIds: [id(20)] }, "EB_VERSION_CONFLICT", "raise_exception")}`,
        counts,
      ),
    ).toEqual([0, 0, 0]);
    expect(
      await run(
        `${save()}${refuse({ ...selection, budgetId: id(21) }, "EB_DUPLICATE_REQUEST_MISMATCH")}${refuse({ ...ordering, requestId: selection.requestId }, "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        counts,
      ),
    ).toEqual([1, 1, 1]);
  });
  it("publishes only a current-user settings invalidation with the committed version", async () => {
    expect(
      await run(
        save(ordering),
        `public.fn_changes_read(${json({ scope: { kind: "personal", id: id(1) }, afterRevision: 0 })})`,
      ),
    ).toMatchObject({
      state: "changes",
      scopeRevision: 1,
      changes: [
        {
          entityKind: "settings",
          entityId: id(1),
          entityVersion: 2,
          operation: "invalidate",
          scopeRevision: 1,
          requestId: ordering.requestId,
        },
      ],
    });
  });
  it("permits no-op selection at the maximum version with a genuine positive cursor", async () => {
    const result = budgetNavigationReceiptSchema.parse(
      await run(
        save({
          ...selection,
          expectedVersion: Number.MAX_SAFE_INTEGER,
          budgetId: null,
        }),
        saved,
        1,
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';`,
      ),
    );
    expect(result).toMatchObject({
      version: Number.MAX_SAFE_INTEGER,
      scopeRevision: 1,
      selectedBudgetId: null,
    });
  });
  it("rolls back selection, sort rows and receipts on version or late revision overflow", async () => {
    for (const [setup, command, code] of [
      [
        `UPDATE public.user_settings SET version=9007199254740991 WHERE user_id='${id(1)}';`,
        { ...selection, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.user_budget_sort SET version=9007199254740991 WHERE user_id='${id(1)}';`,
        ordering,
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
        ordering,
        "EB_REVISION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
        selection,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          refuse(command, code, "numeric_value_out_of_range"),
          `${owned}=current_setting('synthetic.before')::jsonb`,
          1,
          setup + `SELECT set_config('synthetic.before',${owned}::text,true);`,
        ),
      ).toBe(true);
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes competing selection/order changes under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(seed);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [selection, ordering].map((command) => ({
            prepare: `CREATE FUNCTION pg_temp.change_navigation() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_budget_navigation_mutate(${json(command)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.change_navigation() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.change_navigation()`,
          })),
        );
        expect(results.filter((result) => result === "committed")).toHaveLength(
          1,
        );
        expect(results).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_array((SELECT version FROM public.user_settings WHERE user_id='${id(1)}'),${counts});`,
            ),
          ),
        ).toEqual([2, [1, 1, 1]]);
      } finally {
        await isolated.dispose();
      }
    },
  );
});
