import { z } from "zod";
import { budgetOccurrencesSchema } from "../../packages/core/src/budget-occurrences.js";
import {
  occurrenceMoveIntent,
  matchesOccurrenceMoveIntent,
} from "../../packages/core/src/occurrence-move-intent.js";
import { matchesOccurrenceMoveReceipt } from "../../packages/core/src/occurrence-move-receipt.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "../../packages/core/src/occurrence-move.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const maximum = Number.MAX_SAFE_INTEGER;
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${id(30)}','${budget}','Synthetic checking','checking',1000),('${id(31)}','${budget}','Synthetic savings','savings',2000);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic expense','expense');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ${[50, 51, 52].map((n) => `('${id(n)}','${budget}','${id(30)}','${id(40)}','Synthetic flow ${n}')`).join(",")};
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days) VALUES ('${id(60)}','${budget}','${id(50)}',100,'monthly','2026-01-01',1,ARRAY[1]::smallint[]),('${id(61)}','${budget}','${id(50)}',100,'monthly','2026-01-02',1,ARRAY[2]::smallint[]);
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(62)}','${budget}','${id(51)}',100,'one-time','2026-01-03'),('${id(63)}','${budget}','${id(52)}',100,'one-time','2026-01-04');
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"name":"Synthetic original","description":"Keep note","amount":125,"paidDate":"2026-01-05","status":"pending","sortOrder":"9"}'),('${id(71)}','${budget}','${id(52)}','${id(63)}',1,'{"description":"Unrelated"}');
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES ('${id(80)}','${budget}','${id(50)}','${id(60)}','${id(60)}',1,'2026-01-05',25,'Keep payment','manual','applied');`;
const first = {
  flowId: id(50),
  scheduleId: id(60),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: 1,
  payOnDate: "2026-02-10",
  sortOrder: "1",
};
const request = {
  command: "occurrence.move",
  requestId: id(800),
  budgetId: budget,
  expectedScopeRevision: 0,
  moves: [
    first,
    { ...first, scheduleId: id(61), expectedVersion: null, sortOrder: "2" },
    {
      ...first,
      flowId: id(51),
      scheduleId: id(62),
      expectedVersion: null,
      sortOrder: "3",
    },
  ],
};
const save = (value: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_occurrence_move(${json(value)})::text,true);`;
const reject = (value: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_occurrence_move(${json(value)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact move rejection'; END $assert$;`;
const state = `jsonb_build_object(${["accounts", "flows", "schedules", "occurrence_changes", "transactions", "history", "schedule_positions", "scope_revisions", "scope_changes", "change_delivery", "mutation_receipts"].map((table) => `'${table}',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${table} r)`).join(",")})`;
const unchangedFinancial = `jsonb_build_object('accounts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.accounts a),'payments',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.transactions t),'schedules',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.schedules s),'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.history h),'positions',(SELECT jsonb_agg(to_jsonb(p) ORDER BY schedule_id,position) FROM public.schedule_positions p))`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("atomic Planner date and rank moves", () => {
  let database: DisposableDatabase;
  const initialize = async (db: DisposableDatabase) => {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    await db.sql(
      "CREATE ROLE eb_local_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, "hosted", sources));
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    setup = seed,
    actor = 1,
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );
  const unchanged = async (
    value: unknown,
    condition: string,
    message: string,
    setup = seed,
    actor = 1,
  ) => {
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims(actor)} ${reject(value, condition, message)}`,
        `${state}=current_setting('synthetic.before')::jsonb`,
        setup,
        actor,
      ),
    ).toBe(true);
  };
  it("commits three exact occurrences across two flows with one coherent revision and unchanged financial rows", async () => {
    expect(occurrenceMoveCommandSchema.parse(request)).toEqual(request);
    const original = `jsonb_build_object('budgetId','${budget}','permission','owner','scopeRevision',0,
      'accounts',(SELECT jsonb_agg(eb_private.fn_account_json('${budget}',id) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
      'categories',(SELECT jsonb_agg(eb_private.fn_category_json('${budget}',id) ORDER BY id) FROM public.categories WHERE budget_id='${budget}'),
      'flows',(SELECT jsonb_agg(eb_private.fn_flow_json('${budget}',id) ORDER BY id) FROM public.flows WHERE budget_id='${budget}'),
      'changes',(SELECT jsonb_agg(eb_private.fn_occurrence_change_json('${budget}',id) ORDER BY id) FROM public.occurrence_changes WHERE budget_id='${budget}'),
      'openTransactions',(SELECT jsonb_agg(eb_private.fn_transaction_json('${budget}',id) ORDER BY id) FROM public.transactions WHERE budget_id='${budget}'),
      'history','[]'::jsonb)`;
    const execution = z
      .strictObject({
        original: budgetOccurrencesSchema,
        receipt: occurrenceMoveResultSchema,
      })
      .parse(
        await run(
          save(request),
          `jsonb_build_object('original',current_setting('synthetic.original')::jsonb,'receipt',current_setting('synthetic.result')::jsonb)`,
          seed +
            `SELECT set_config('synthetic.original',(${original})::text,true);`,
        ),
      );
    const actual = execution.receipt;
    const pinned = occurrenceMoveIntent(request, execution.original);
    expect(matchesOccurrenceMoveIntent(pinned, actual)).toBe(true);
    expect(
      matchesOccurrenceMoveIntent(JSON.parse(JSON.stringify(pinned)), actual),
    ).toBe(true);
    expect(matchesOccurrenceMoveReceipt(request, actual)).toBe(true);
    expect(actual.scopeRevision).toBe(1);
    expect(actual.deleted).toEqual([]);
    expect(
      actual.entities
        .filter((r) => r.kind === "flow")
        .map((r) => ({ id: r.entity.id, version: r.entity.version })),
    ).toEqual([
      { id: id(50), version: 2 },
      { id: id(51), version: 2 },
    ]);
    const changes = actual.entities.filter(
      (r) => r.kind === "occurrence-change",
    );
    expect(
      changes.map((r) => ({
        schedule: r.entity.scheduleId,
        version: r.entity.version,
        date: r.entity.payOnDate,
        rank: r.entity.sortOrder,
      })),
    ).toEqual([
      { schedule: id(60), version: 2, date: first.payOnDate, rank: "1" },
      { schedule: id(61), version: 1, date: first.payOnDate, rank: "2" },
      { schedule: id(62), version: 1, date: first.payOnDate, rank: "3" },
    ]);
    expect(changes[0]!.entity).toMatchObject({
      id: id(70),
      name: "Synthetic original",
      description: "Keep note",
      amount: 125,
      paidDate: "2026-01-05",
      status: "pending",
    });
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.financial',(${unchangedFinancial})::text,true); ${claims()} ${save(request)}`,
        `jsonb_build_object('same',${unchangedFinancial}=current_setting('synthetic.financial')::jsonb,'unrelatedFlow',(SELECT version FROM public.flows WHERE id='${id(52)}'),'unrelatedChange',(SELECT version FROM public.occurrence_changes WHERE id='${id(71)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'revisions',(SELECT count(DISTINCT revision) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual({
      same: true,
      unrelatedFlow: 1,
      unrelatedChange: 1,
      receipts: 1,
      events: 5,
      revisions: 1,
      delivery: 1,
    });
  });
  it("moves two positions of the same schedule without multiple parent advances", async () => {
    const value = {
      ...request,
      moves: [
        first,
        { ...first, position: 2, expectedVersion: null, sortOrder: "2" },
      ],
    };
    const actual = occurrenceMoveResultSchema.parse(await run(save(value)));
    expect(actual.entities.filter((r) => r.kind === "flow")).toHaveLength(1);
    expect(
      actual.entities
        .filter((r) => r.kind === "occurrence-change")
        .map((r) => r.entity.position),
    ).toEqual([1, 2]);
    expect(actual.entities[0]!.entity.version).toBe(2);
  });
  it("returns the exact stored receipt after later writes and rejects changed replay", async () => {
    const next = {
      ...request,
      requestId: id(801),
      expectedScopeRevision: 1,
      moves: [
        {
          ...first,
          expectedFlowVersion: 2,
          expectedVersion: 2,
          sortOrder: "8",
        },
      ],
    };
    expect(
      await run(
        `${save(request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(next)} ${save(request)} ${reject({ ...request, moves: [{ ...first, sortOrder: "9" }] }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_object('same',current_setting('synthetic.result')=current_setting('synthetic.first'),'flow',(SELECT version FROM public.flows WHERE id='${id(50)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({ same: true, flow: 3, receipts: 2, revision: 2 });
  });
  it.each([2, 4])(
    "allows current budget edit/owner authority %s",
    async (actor) => {
      expect(
        occurrenceMoveResultSchema.parse(
          await run(save(request), undefined, seed, actor),
        ).entities,
      ).toHaveLength(5);
    },
  );
  it.each([3, 5, 6])(
    "rejects nonmember, instance-admin-only and view authority %s",
    async (actor) => {
      await unchanged(
        request,
        "insufficient_privilege",
        actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
        seed,
        actor,
      );
    },
  );
  it("checks current permission before replay", async () => {
    expect(
      await run(
        `${save(request)} RESET ROLE; DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(request, "insufficient_privilege", "EB_DENIED")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
        seed,
        2,
      ),
    ).toBe(1);
  });
  it.each([
    { ...request, moves: [] },
    { ...request, actorId: id(1) },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: maximum + 1 },
    { ...request, moves: [first, first] },
    { ...request, moves: [first, { ...first, flowId: id(51) }] },
    {
      ...request,
      moves: [first, { ...first, position: 2, expectedFlowVersion: 2 }],
    },
    {
      ...request,
      moves: [first, { ...first, position: 2, payOnDate: "2026-02-11" }],
    },
    { ...request, moves: [{ ...first, amount: 500 }] },
    { ...request, moves: [{ ...first, payOnDate: "2026-02-30" }] },
    { ...request, moves: [{ ...first, expectedVersion: 0 }] },
    { ...request, moves: [{ ...first, position: 1.5 }] },
    { ...request, moves: [{ ...first, flowId: "invalid" }] },
    { ...request, moves: null },
  ])(
    "rejects hostile or inconsistent batch input %# without effects",
    async (value) => {
      await unchanged(value, "invalid_parameter_value", "EB_INVALID_INPUT");
    },
  );
  it.each([
    { ...request, expectedScopeRevision: 1 },
    { ...request, moves: [{ ...first, expectedFlowVersion: 2 }] },
    { ...request, moves: [{ ...first, expectedVersion: null }] },
    { ...request, moves: [first, { ...request.moves[2], expectedVersion: 1 }] },
  ])(
    "rejects stale original membership/version %# and rolls back earlier changes",
    async (value) => {
      await unchanged(value, "raise_exception", "EB_VERSION_CONFLICT");
    },
  );
  it("rejects stale scope after an unrelated financial writer", async () => {
    await unchanged(
      request,
      "raise_exception",
      "EB_VERSION_CONFLICT",
      seed +
        `SELECT eb_private.fn_record_budget_entity_change('${budget}','flow','${id(52)}',1,'upsert','${id(890)}');`,
    );
  });
  it.each([
    [{ ...first, flowId: id(90) }, "insufficient_privilege", "EB_DENIED"],
    [
      { ...first, scheduleId: id(62) },
      "foreign_key_violation",
      "EB_SCHEDULE_NOT_FOUND",
    ],
    [
      { ...first, scheduleId: id(90) },
      "foreign_key_violation",
      "EB_SCHEDULE_NOT_FOUND",
    ],
  ] as const)(
    "rejects missing or foreign target identity %#",
    async (row, condition, message) => {
      await unchanged({ ...request, moves: [row] }, condition, message);
    },
  );
  it("rejects a flow in a different budget", async () => {
    await unchanged(
      { ...request, moves: [{ ...first, flowId: id(91), scheduleId: id(92) }] },
      "insufficient_privilege",
      "EB_DENIED",
      seed +
        `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Foreign synthetic','JPY'); INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(32)}','${id(21)}','Foreign account','checking'); INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(41)}','${id(21)}','Foreign category','expense'); INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(91)}','${id(21)}','${id(32)}','${id(41)}','Foreign flow');`,
    );
  });
  it.each(["resolved", "deleted"])(
    "rejects a %s occurrence after an earlier valid batch member",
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
        moves: request.moves.map((row) => ({
          ...row,
          expectedFlowVersion: row.flowId === id(51) ? 2 : 1,
        })),
      };
      await unchanged(
        value,
        "foreign_key_violation",
        "EB_OCCURRENCE_CLOSED",
        seed +
          `${claims()} SELECT public.fn_resolution_mutate(${json(close)}); RESET ROLE;`,
      );
    },
  );
  it.each([
    ["1e3", "EB_INVALID_DECIMAL"],
    [`0.${"0".repeat(60)}1`, "EB_SORT_PRECISION"],
  ])("preserves exact rank guard %s", async (sortOrder, message) => {
    await unchanged(
      { ...request, moves: [{ ...first, sortOrder }] },
      "invalid_parameter_value",
      message!,
    );
  });
  it("rejects an invalid ordinal under the current schedule definition", async () => {
    await unchanged(
      { ...request, moves: [first, { ...request.moves[2], position: 2 }] },
      "invalid_parameter_value",
      "EB_OCCURRENCE_NOT_FOUND",
    );
  });
  it.each(["flow", "change"])(
    "rejects %s version overflow without partial effects",
    async (kind) => {
      const value =
        kind === "flow"
          ? {
              ...request,
              moves: request.moves.map((r) => ({
                ...r,
                expectedFlowVersion:
                  r.flowId === id(51) ? maximum : r.expectedFlowVersion,
              })),
            }
          : { ...request, moves: [{ ...first, expectedVersion: maximum }] };
      await unchanged(
        value,
        "numeric_value_out_of_range",
        "EB_VERSION_OVERFLOW",
        seed +
          (kind === "flow"
            ? `UPDATE public.flows SET version=${maximum} WHERE id='${id(51)}';`
            : `UPDATE public.occurrence_changes SET version=${maximum} WHERE id='${id(70)}';`),
      );
    },
  );
  it("accepts exact bounded decimal ranks", async () => {
    const value = {
      ...request,
      moves: [{ ...first, sortOrder: `0.${"0".repeat(59)}1` }],
    };
    const actual = occurrenceMoveResultSchema.parse(await run(save(value)));
    expect(
      actual.entities.find((r) => r.kind === "occurrence-change")!.entity
        .sortOrder,
    ).toBe(value.moves[0]!.sortOrder);
  });
  it("moves 501 occurrences with one parent version and revision", async () => {
    const value = {
      ...request,
      moves: Array.from({ length: 501 }, (_, n) => ({
        ...first,
        position: n + 1,
        expectedVersion: n === 0 ? 1 : null,
        sortOrder: String(n + 1),
      })),
    };
    const actual = occurrenceMoveResultSchema.parse(await run(save(value)));
    expect(actual.entities).toHaveLength(502);
    expect(actual.scopeRevision).toBe(1);
    expect(actual.entities[0]!.entity.version).toBe(2);
  });
  it("rolls back every change when the grouped revision is exhausted", async () => {
    await unchanged(
      { ...request, expectedScopeRevision: maximum },
      "numeric_value_out_of_range",
      "EB_REVISION_OVERFLOW",
      seed +
        `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`,
    );
  });
  it("rejects an oversized otherwise-valid request before applying any moves", async () => {
    const expression = `${json({ ...request, moves: [] })} || jsonb_build_object('moves',(SELECT jsonb_agg(${json(first)} || jsonb_build_object('position',n,'expectedVersion',CASE WHEN n=1 THEN 1 ELSE NULL END)) FROM generate_series(1,40000) n))`;
    const body = `DO $assert$ DECLARE oversized jsonb := ${expression}; BEGIN IF octet_length(oversized::text)<=8388608 THEN RAISE EXCEPTION 'Synthetic request is not oversized'; END IF; BEGIN PERFORM public.fn_occurrence_move(oversized); EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Oversized move accepted'; END $assert$;`;
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${body}`,
        `${state}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
  });
  it("rolls back a small request whose complete parent receipt exceeds the transport bound", async () => {
    const compact = `jsonb_build_object('flow',(SELECT version FROM public.flows WHERE id='${id(50)}'),'patch',(SELECT patch FROM public.occurrence_changes WHERE id='${id(70)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`;
    const setup =
      seed +
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'${budget}','${id(50)}',1,'one-time','2026-01-01' FROM generate_series(100000,129999) n;`;
    const body = `RESET ROLE; DO $assert$ BEGIN IF octet_length(eb_private.fn_flow_json('${budget}','${id(50)}')::text)<=8388608 THEN RAISE EXCEPTION 'Synthetic receipt is not oversized'; END IF; END $assert$; SELECT set_config('synthetic.before',(${compact})::text,true); ${claims()} ${reject({ ...request, moves: [first] }, "invalid_parameter_value", "EB_INVALID_INPUT")}`;
    expect(
      await run(
        body,
        `${compact}=current_setting('synthetic.before')::jsonb`,
        setup,
      ),
    ).toBe(true);
  });
  it("enforces private helper and hosted/local execution boundaries", async () => {
    for (const signature of [
      "eb_private.fn_occurrence_move_input(jsonb)",
      "public.fn_occurrence_move(jsonb)",
    ]) {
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
    }
  });
  it("preserves the local recovery prerequisite", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(request, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(
        JSON.parse(
          await local.sql(
            `SELECT jsonb_build_object('public',has_function_privilege('eb_local_app','public.fn_occurrence_move(jsonb)','EXECUTE'),'private',has_function_privilege('eb_local_app','eb_private.fn_occurrence_move_input(jsonb)','EXECUTE'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          ),
        ),
      ).toEqual({ public: true, private: false, receipts: 0 });
    } finally {
      await local.dispose();
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} replay and competing moves`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((value) => ({
              prepare: `CREATE FUNCTION pg_temp.move_events() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_move(${json(value)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.move_events() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.move_events()`,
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
          moves: [
            {
              ...first,
              expectedFlowVersion: 2,
              expectedVersion: 2,
              sortOrder: rank,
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
          versions: [3, 2, 1],
          receipts: 2,
          rank: outcomes[0] === "committed" ? "8" : "9",
          revision: 2,
        });
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} moves against writer revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.move_events() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_move(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.move_events() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.move_events()`,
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
