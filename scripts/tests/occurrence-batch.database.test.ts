import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { budgetOccurrencesSchema } from "../../packages/core/src/budget-occurrences.js";
import { occurrenceBatchResultSchema } from "../../packages/core/src/occurrence-batch.js";
import {
  occurrenceBatchIntent,
  matchesOccurrenceBatchIntent,
} from "../../packages/core/src/occurrence-batch-intent.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  request,
  first,
  seed,
  state,
  financial,
  completeRead,
  save,
} from "./occurrence-group-fixture.js";

const maximum = Number.MAX_SAFE_INTEGER;
const reject = (
  value: unknown = request,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  refuse(`PERFORM public.fn_occurrence_batch(${json(value)})`, code, message);
const initialize = async (mode: "hosted" | "local" = "hosted") => {
  const db = await DisposableDatabase.create();
  try {
    if (mode === "hosted") {
      await db.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      await db.sql(
        "CREATE ROLE eb_local_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
      );
    }
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, mode, sources));
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
};

describe("atomic explicit grouped planning overrides", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await initialize();
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    extra = "",
    actor: number | null = 1,
  ) => {
    const subject = `${fixture}${seed}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});`;
    const output = await database
      .sql(`BEGIN;${subject}ROLLBACK;`)
      .catch(async () => {
        const diagnostic =
          await database.sql(`BEGIN;SELECT set_config('synthetic.batch_error','none',true);
        DO $diagnostic$ BEGIN EXECUTE $subject$${subject}$subject$;
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.batch_error',SQLSTATE||' '||left(SQLERRM,240),true);END $diagnostic$;
        SELECT current_setting('synthetic.batch_error');ROLLBACK;`);
        throw new Error(
          "Synthetic occurrence batch control: " +
            diagnostic.split("\n").at(-2),
        );
      });
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  };
  const rollback = (
    value: unknown = request,
    code = "22023",
    message = "EB_INVALID_INPUT",
    extra = "",
    actor: number | null = 1,
  ) =>
    run(
      reject(value, code, message),
      `${state}=current_setting('synthetic.before')::jsonb`,
      `${extra}SELECT set_config('synthetic.before',(${state})::text,true);`,
      actor,
    );
  const capture = async (value: unknown = request) =>
    z
      .strictObject({
        original: budgetOccurrencesSchema,
        receipt: occurrenceBatchResultSchema,
        stored: budgetOccurrencesSchema,
        financial: z.boolean(),
      })
      .parse(
        await run(
          save(value),
          `jsonb_build_object('original',current_setting('synthetic.original')::jsonb,
    'receipt',current_setting('synthetic.result')::jsonb,'stored',${completeRead},
    'financial',${financial}=current_setting('synthetic.financial')::jsonb)`,
          `SELECT set_config('synthetic.original',(${completeRead})::text,true),set_config('synthetic.financial',(${financial})::text,true);`,
        ),
      );

  it("commits exact amount/rank and distinct explicit dates without rewriting payments or History", async () => {
    const result = await capture();
    const intent = occurrenceBatchIntent(request, result.original);
    expect(matchesOccurrenceBatchIntent(intent, result.receipt)).toBe(true);
    expect(
      matchesOccurrenceBatchIntent(
        JSON.parse(JSON.stringify(intent)),
        result.receipt,
      ),
    ).toBe(true);
    expect(result.financial).toBe(true);
    expect(result.receipt.scopeRevision).toBe(1);
    expect(result.receipt.deleted).toEqual([]);
    const changes = result.receipt.entities
      .filter((row) => row.kind === "occurrence-change")
      .map((row) => row.entity);
    expect(
      changes.map((row) => ({
        scheduleId: row.scheduleId,
        amount: row.amount,
        rank: row.sortOrder,
        payOnDate: row.payOnDate,
        paidDate: row.paidDate,
        version: row.version,
      })),
    ).toEqual([
      {
        scheduleId: id(60),
        amount: 11000,
        rank: "10",
        payOnDate: undefined,
        paidDate: "2026-01-05",
        version: 2,
      },
      {
        scheduleId: id(61),
        amount: 11500,
        rank: "20",
        payOnDate: "2026-02-10",
        paidDate: null,
        version: 1,
      },
      {
        scheduleId: id(62),
        amount: undefined,
        rank: undefined,
        payOnDate: "2026-02-12",
        paidDate: "2026-02-13",
        version: 1,
      },
    ]);
    expect(changes[0]).toMatchObject({
      id: id(70),
      name: "Synthetic original",
      description: "Keep note",
      status: "pending",
    });
    for (const entity of result.receipt.entities)
      expect(
        (entity.kind === "flow"
          ? result.stored.flows
          : result.stored.changes
        ).find((row) => row.id === entity.entity.id),
      ).toEqual(entity.entity);
    for (const original of result.original.flows) {
      if (!request.changes.some((target) => target.flowId === original.id))
        expect(
          result.stored.flows.find((row) => row.id === original.id),
        ).toEqual(original);
    }
    for (const original of result.original.changes) {
      if (
        !request.changes.some(
          (target) =>
            target.scheduleId === original.scheduleId &&
            target.position === original.position,
        )
      )
        expect(
          result.stored.changes.find((row) => row.id === original.id),
        ).toEqual(original);
    }
    expect(result.stored.openTransactions).toEqual(
      result.original.openTransactions,
    );
    expect(result.stored.history).toEqual(result.original.history);
    expect(result.stored.accounts).toEqual(result.original.accounts);
    expect(
      await run(
        save(),
        `jsonb_build_object('flows',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows),
      'unrelated',(SELECT patch FROM public.occurrence_changes WHERE id='${id(71)}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),
      'revisions',(SELECT count(DISTINCT revision) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual({
      flows: [2, 2, 1, 1],
      unrelated: { description: "Unrelated" },
      receipts: 1,
      events: 5,
      revisions: 1,
      delivery: 1,
    });
  });
  it("distinguishes inherited dates and amount from explicit zero and null", async () => {
    const value = {
      ...request,
      changes: [
        {
          ...first,
          patch: {
            amount: { operation: "inherit" },
            sortOrder: { operation: "inherit" },
            payOnDate: { operation: "inherit" },
            paidDate: { operation: "inherit" },
          },
        },
      ],
    };
    const inherited = await capture(value);
    expect(
      matchesOccurrenceBatchIntent(
        occurrenceBatchIntent(value, inherited.original),
        inherited.receipt,
      ),
    ).toBe(true);
    expect(
      inherited.stored.changes.find((row) => row.id === id(70)),
    ).toMatchObject({ name: "Synthetic original", description: "Keep note" });
    for (const field of ["amount", "sortOrder", "payOnDate", "paidDate"])
      expect(
        inherited.stored.changes.find((row) => row.id === id(70)),
      ).not.toHaveProperty(field);
    const cleared = await capture({
      ...request,
      changes: [
        {
          ...first,
          patch: {
            amount: { operation: "set", value: 0 },
            paidDate: { operation: "set", value: null },
          },
        },
      ],
    });
    expect(cleared.financial).toBe(true);
    expect(
      cleared.stored.changes.find((row) => row.id === id(70)),
    ).toMatchObject({ amount: 0, paidDate: null, sortOrder: "9" });
  });
  it("accepts the exact safe money limit without changing the actual contribution", async () => {
    const result = await capture({
      ...request,
      changes: [
        { ...first, patch: { amount: { operation: "set", value: maximum } } },
      ],
    });
    expect(result.stored.changes.find((row) => row.id === id(70))!.amount).toBe(
      maximum,
    );
    expect(result.financial).toBe(true);
  });
  it("commits 501 positions with one parent advance and revision", async () => {
    const value = {
      ...request,
      changes: Array.from({ length: 501 }, (_, n) => ({
        ...first,
        position: n + 1,
        expectedVersion: n === 0 ? 1 : null,
        patch: { amount: { operation: "set", value: n } },
      })),
    };
    const result = occurrenceBatchResultSchema.parse(await run(save(value)));
    expect(result.entities).toHaveLength(502);
    expect(result.entities[0]!.entity.version).toBe(2);
    expect(result.scopeRevision).toBe(1);
  });
  it("replays the exact original receipt after later changes and rejects a changed request", async () => {
    const next = {
      ...request,
      requestId: id(801),
      expectedScopeRevision: 1,
      changes: [
        {
          ...first,
          expectedFlowVersion: 2,
          expectedVersion: 2,
          patch: { amount: { operation: "set", value: 99 } },
        },
      ],
    };
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);${save(next)}${save()}${reject({ ...request, changes: [first] }, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_object('same',current_setting('synthetic.result')=current_setting('synthetic.first'),'amount',(SELECT patch->'amount' FROM public.occurrence_changes WHERE id='${id(70)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({ same: true, amount: 99, receipts: 2, revision: 2 });
  });
  it.each([1, 2, 4])(
    "accepts current edit/owner authority %s",
    async (actor) => {
      expect(
        occurrenceBatchResultSchema.parse(
          await run(save(), undefined, "", actor),
        ).entities,
      ).toHaveLength(5);
    },
  );
  it.each([
    [null, "EB_UNAUTHENTICATED"],
    [3, "EB_MEMBERSHIP_REQUIRED"],
    [5, "EB_DENIED"],
    [6, "EB_DENIED"],
  ] as const)(
    "rejects unauthorized actor %s without effects",
    async (actor, message) => {
      expect(await rollback(request, "42501", message, "", actor)).toBe(true);
    },
  );
  it("rechecks current permission before replay", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';${claims(2)}${reject(request, "42501", "EB_DENIED")}`,
        "(SELECT count(*) FROM public.mutation_receipts)",
        "",
        2,
      ),
    ).toBe(1);
  });
  it.each([
    null,
    [],
    {},
    { ...request, changes: [] },
    { ...request, changes: null },
    { ...request, actorId: id(1) },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: maximum + 1 },
    { ...request, changes: [first, first] },
    {
      ...request,
      changes: [first, { ...first, position: 2, expectedFlowVersion: 2 }],
    },
    { ...request, changes: [{ ...first, expectedVersion: 0 }] },
    { ...request, changes: [{ ...first, position: 1.5 }] },
    { ...request, changes: [{ ...first, flowId: "invalid" }] },
    { ...request, changes: [{ ...first, amount: 100 }] },
    ...[
      {},
      null,
      { accountId: { operation: "set", value: id(31) } },
      { status: { operation: "set", value: "resolved" } },
      { amount: { operation: "inherit", value: 100 } },
      { payOnDate: { operation: "set", value: "2026-02-30" } },
      { paidDate: { operation: "set", value: "2026-02-13T12:00:00Z" } },
      { paidDate: { operation: "set" } },
    ].map((patch) => ({ ...request, changes: [{ ...first, patch }] })),
  ])("rejects hostile or inconsistent input %# atomically", async (value) => {
    expect(await rollback(value)).toBe(true);
  });
  it.each([
    [-1, "22023", "EB_INVALID_MONEY"],
    ["100", "22023", "EB_INVALID_MONEY"],
    [1.5, "22023", "EB_FRACTIONAL_MINOR_UNITS"],
    [maximum + 1, "22003", "EB_AMOUNT_OVERFLOW"],
  ] as const)("rejects unsafe amount %s", async (value, code, message) => {
    expect(
      await rollback(
        {
          ...request,
          changes: [
            { ...first, patch: { amount: { operation: "set", value } } },
          ],
        },
        code,
        message,
      ),
    ).toBe(true);
  });
  it.each([
    ["1e3", "EB_INVALID_DECIMAL"],
    [`0.${"0".repeat(60)}1`, "EB_SORT_PRECISION"],
  ])("retains exact rank guard %s", async (value, message) => {
    expect(
      await rollback(
        {
          ...request,
          changes: [
            { ...first, patch: { sortOrder: { operation: "set", value } } },
          ],
        },
        "22023",
        message,
      ),
    ).toBe(true);
  });
  it.each([
    { ...request, expectedScopeRevision: 1 },
    { ...request, changes: [{ ...first, expectedFlowVersion: 2 }] },
    { ...request, changes: [{ ...first, expectedVersion: null }] },
    {
      ...request,
      changes: [first, { ...request.changes[2], expectedVersion: 1 }],
    },
  ])(
    "rejects stale original version %# with no partial writes",
    async (value) => {
      expect(await rollback(value, "P0001", "EB_VERSION_CONFLICT")).toBe(true);
    },
  );
  it.each([
    [{ ...first, flowId: id(90) }, "42501", "EB_DENIED"],
    [{ ...first, scheduleId: id(62) }, "23503", "EB_SCHEDULE_NOT_FOUND"],
    [
      { ...request.changes[2], position: 2 },
      "22023",
      "EB_OCCURRENCE_NOT_FOUND",
    ],
  ] as const)(
    "rejects invalid current target %#",
    async (row, code, message) => {
      expect(
        await rollback({ ...request, changes: [row] }, code, message),
      ).toBe(true);
    },
  );
  it.each(["resolved", "deleted"])(
    "rolls back earlier valid targets when another target is %s",
    async (status) => {
      const close = {
        command:
          status === "resolved" ? "occurrence.resolve" : "occurrence.skip",
        requestId: id(899),
        budgetId: budget,
        flowId: id(51),
        scheduleId: id(62),
        position: 1,
        expectedFlowVersion: 1,
        ...(status === "resolved" ? { paidDate: "2026-01-03" } : {}),
      };
      const value = {
        ...request,
        expectedScopeRevision: 1,
        changes: request.changes.map((row) => ({
          ...row,
          expectedFlowVersion: row.flowId === id(51) ? 2 : 1,
        })),
      };
      expect(
        await rollback(
          value,
          "23503",
          "EB_OCCURRENCE_CLOSED",
          `${claims()}SELECT public.fn_resolution_mutate(${json(close)});RESET ROLE;`,
        ),
      ).toBe(true);
    },
  );
  it.each(["flow", "change", "scope"])(
    "rolls back exhausted %s counters",
    async (kind) => {
      const value =
        kind === "scope"
          ? { ...request, expectedScopeRevision: maximum }
          : {
              ...request,
              changes: request.changes.map((row, n) => ({
                ...row,
                ...(kind === "flow" && row.flowId === id(51)
                  ? { expectedFlowVersion: maximum }
                  : {}),
                ...(kind === "change" && n === 0
                  ? { expectedVersion: maximum }
                  : {}),
              })),
            };
      const extra =
        kind === "scope"
          ? `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`
          : kind === "flow"
            ? `UPDATE public.flows SET version=${maximum} WHERE id='${id(51)}';`
            : `UPDATE public.occurrence_changes SET version=${maximum} WHERE id='${id(70)}';`;
      expect(
        await rollback(
          value,
          "22003",
          kind === "scope" ? "EB_REVISION_OVERFLOW" : "EB_VERSION_OVERFLOW",
          extra,
        ),
      ).toBe(true);
    },
  );
  it("refuses oversized otherwise valid input before any write", async () => {
    const expression = `${json({ ...request, changes: [] })} || jsonb_build_object('changes',(SELECT jsonb_agg(${json(first)} || jsonb_build_object('position',n,'expectedVersion',CASE WHEN n=1 THEN 1 ELSE NULL END)) FROM generate_series(1,40000) n))`;
    const body = `DO $assert$ DECLARE oversized jsonb := ${expression}; BEGIN IF octet_length(oversized::text)<=8388608 THEN RAISE EXCEPTION 'Synthetic request is not oversized';END IF;
      BEGIN PERFORM public.fn_occurrence_batch(oversized);EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Oversized batch accepted';END $assert$;`;
    expect(
      await run(
        body,
        `${state}=current_setting('synthetic.before')::jsonb`,
        `SELECT set_config('synthetic.before',(${state})::text,true);`,
      ),
    ).toBe(true);
  });
  it("replays a receipt produced by the previous Planner SQL body after restoring the new wrapper", async () => {
    const previous = readFileSync(
      "supabase/migrations/0152_occurrence_move.sql",
      "utf8",
    );
    const legacy = previous
      .slice(
        previous.indexOf("CREATE FUNCTION public.fn_occurrence_move("),
        previous.indexOf("\nREVOKE ALL ON FUNCTION"),
      )
      .replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
    const current = readFileSync(
      "supabase/migrations/0166_occurrence_batch.sql",
      "utf8",
    );
    const wrapper = current.slice(
      current.indexOf("CREATE OR REPLACE FUNCTION public.fn_occurrence_move("),
      current.indexOf("CREATE FUNCTION public.fn_occurrence_batch("),
    );
    const original = {
      command: "occurrence.move",
      requestId: id(850),
      budgetId: budget,
      expectedScopeRevision: 0,
      moves: [
        {
          flowId: id(50),
          scheduleId: id(60),
          position: 1,
          expectedFlowVersion: 1,
          expectedVersion: 1,
          payOnDate: "2026-02-10",
          sortOrder: "1",
        },
      ],
    };
    const next = {
      ...request,
      requestId: id(851),
      expectedScopeRevision: 1,
      changes: [{ ...first, expectedFlowVersion: 2, expectedVersion: 2 }],
    };
    expect(
      await run(
        `RESET ROLE;${legacy}${claims()}SELECT set_config('synthetic.legacy',public.fn_occurrence_move(${json(original)})::text,true);
      RESET ROLE;${wrapper}${claims()}${save(next)}SELECT set_config('synthetic.replayed',public.fn_occurrence_move(${json(original)})::text,true);
      ${reject({ ...request, requestId: id(850) }, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_object('same',current_setting('synthetic.legacy')=current_setting('synthetic.replayed'),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({ same: true, version: 3, receipts: 2, revision: 2 });
  });
  it.each([
    "eb_private.fn_occurrence_batch_input(jsonb)",
    "eb_private.fn_occurrence_group_mutate(jsonb,jsonb)",
    "public.fn_occurrence_batch(jsonb)",
  ])("restricts grants and search path for %s", async (signature) => {
    expect(
      await run(
        "",
        `jsonb_build_object('authenticated',has_function_privilege('authenticated','${signature}','EXECUTE'),'anonymous',has_function_privilege('anon','${signature}','EXECUTE'),'service',has_function_privilege('service_role','${signature}','EXECUTE'),'local',has_function_privilege('eb_local_app','${signature}','EXECUTE'),'path',(SELECT proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='${signature}'::regprocedure))`,
      ),
    ).toEqual({
      authenticated: signature.startsWith("public."),
      anonymous: false,
      service: false,
      local: false,
      path: true,
    });
  });
  it("keeps local recovery enrollment mandatory and private helpers inaccessible", async () => {
    const local = await initialize("local");
    try {
      await local.sql(
        `SET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();${reject(request, "55000", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(
        JSON.parse(
          await local.sql(
            `SELECT jsonb_build_object('public',has_function_privilege('eb_local_app','public.fn_occurrence_batch(jsonb)','EXECUTE'),'private',has_function_privilege('eb_local_app','eb_private.fn_occurrence_group_mutate(jsonb,jsonb)','EXECUTE'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          ),
        ),
      ).toEqual({ public: true, private: false, receipts: 0 });
    } finally {
      await local.dispose();
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} replay and competing batches`, async () => {
      const isolated = await initialize();
      try {
        await isolated.sql(`BEGIN;${fixture}${seed}COMMIT;`);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((value) => ({
              prepare: `CREATE FUNCTION pg_temp.batch_events() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_batch(${json(value)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.batch_events() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.batch_events()`,
            })),
          );
        const retries = await race([request, request]);
        expect(retries.filter((x) => x === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          retries.every((x) => ["committed", "stale-snapshot"].includes(x)),
        ).toBe(true);
        const values = ["8", "9"].map((rank, n) => ({
          ...request,
          requestId: id(810 + n),
          expectedScopeRevision: 1,
          changes: [
            {
              ...first,
              expectedFlowVersion: 2,
              expectedVersion: 2,
              patch: { sortOrder: { operation: "set", value: rank } },
            },
          ],
        }));
        const outcomes = await race(values);
        expect(outcomes.filter((x) => x === "committed")).toHaveLength(1);
        expect(
          outcomes.every((x) =>
            ["committed", "stale-snapshot", "version-conflict"].includes(x),
          ),
        ).toBe(true);
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows),'receipts',(SELECT count(*) FROM public.mutation_receipts),'rank',(SELECT patch->>'sortOrder' FROM public.occurrence_changes WHERE id='${id(70)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
            ),
          ),
        ).toEqual({
          versions: [3, 2, 1, 1],
          receipts: 2,
          rank: outcomes[0] === "committed" ? "8" : "9",
          revision: 2,
        });
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} batches against writer revocation`, async () => {
      const isolated = await initialize();
      try {
        await isolated.sql(`BEGIN;${fixture}${seed}COMMIT;`);
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.batch_events() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_batch(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.batch_events() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.batch_events()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_writer() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $test$;`,
            run: "SELECT pg_temp.revoke_writer()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(outcomes[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(outcomes[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(outcomes);
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_object('flow',(SELECT version FROM public.flows WHERE id='${id(50)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
            ),
          ),
        ).toEqual(
          outcomes[0] === "committed"
            ? { flow: 2, receipts: 1, revision: 1 }
            : { flow: 1, receipts: 0, revision: 0 },
        );
      } finally {
        await isolated.dispose();
      }
    });
  }
});
