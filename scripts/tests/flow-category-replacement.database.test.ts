import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { budgetOccurrencesSchema } from "../../packages/core/src/budget-occurrences.js";
import {
  flowCategoryReplacementIntent,
  flowCategoryReplacementResultSchema,
  matchesFlowCategoryReplacementIntent,
} from "../../packages/core/src/flow-category-replacement.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  flow,
  sourceCategory,
  destination,
  otherCategory,
  incomeCategory,
  secondFlow,
  openSchedule,
  openPayment,
  unrelatedFlow,
  request,
  seed,
  snapshot,
  financialSnapshot,
  completeRead,
  save,
} from "./flow-category-replacement-fixture.js";

const reject = (
  value: unknown = request,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  refuse(
    `PERFORM public.fn_flow_category_replace(${json(value)})`,
    code,
    message,
  );
const removePayment = `DO $payment$ BEGIN PERFORM public.fn_transaction_mutate(${json(
  {
    command: "transaction.delete",
    requestId: id(7701),
    budgetId: budget,
    flowId: flow,
    scheduleId: openSchedule,
    position: 1,
    expectedFlowVersion: 2,
    transactionId: openPayment,
    expectedVersion: 1,
  },
)});END $payment$;`;
const initialize = async (mode: "local" | "hosted" = "hosted") => {
  const db = await DisposableDatabase.create();
  try {
    if (mode === "hosted")
      await db.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, mode, sources));
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
};

describe("atomic base-category reference replacement", () => {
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
    source = seed,
  ) => {
    const subject = `${fixture}${source}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});`;
    const output = await database
      .sql(`BEGIN;${subject}ROLLBACK;`)
      .catch(async () => {
        const diagnostic =
          await database.sql(`BEGIN;SELECT set_config('synthetic.replacement_error','none',true);
        DO $diagnostic$ BEGIN EXECUTE $subject$${subject}$subject$;
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.replacement_error',SQLSTATE||' '||left(SQLERRM,240),true);END $diagnostic$;
        SELECT current_setting('synthetic.replacement_error');ROLLBACK;`);
        throw new Error(
          "Synthetic category replacement control: " +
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
      `${snapshot}=current_setting('synthetic.before')::jsonb`,
      `${extra}DO $capture$ BEGIN PERFORM set_config('synthetic.before',(${snapshot})::text,true);END $capture$;`,
      actor,
    );
  const capture = async (value: unknown = request, actor = 1, source = seed) =>
    z
      .tuple([budgetOccurrencesSchema, flowCategoryReplacementResultSchema])
      .parse(
        await run(
          save(value),
          "jsonb_build_array(current_setting('synthetic.initial')::jsonb,current_setting('synthetic.result')::jsonb)",
          `SELECT set_config('synthetic.initial',(${completeRead})::text,true);`,
          actor,
          source,
        ),
      );

  it.each([1, 2, 4])(
    "writer %s replaces every base reference and preserves all other financial rows",
    async (actor) => {
      const [initial, result] = await capture(request, actor);
      const intent = flowCategoryReplacementIntent(request, initial);
      expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
      expect(result.updatedCount).toBe(2);
      expect(
        result.entities.map(({ entity }) => [
          entity.id,
          entity.categoryId,
          entity.version,
        ]),
      ).toEqual([
        [flow, destination, 2],
        [secondFlow, destination, 2],
      ]);
      expect(
        await run(
          save(),
          `jsonb_build_object('preserved',${financialSnapshot}=current_setting('synthetic.financial')::jsonb,
      'unrelated',(SELECT version=1 AND category_id='${destination}' FROM public.flows WHERE id='${unrelatedFlow}'),
      'balance',(SELECT balance FROM public.accounts WHERE id='${account}'),
      'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts),
      'delivery',(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'),
      'events',(SELECT jsonb_agg(entity_kind||':'||operation ORDER BY ordinal) FROM public.scope_changes WHERE scope_kind='budget'))`,
          `SELECT set_config('synthetic.financial',(${financialSnapshot})::text,true);`,
          actor,
        ),
      ).toEqual({
        preserved: true,
        unrelated: true,
        balance: 852,
        revision: 1,
        receipts: 1,
        delivery: 1,
        events: ["flow:upsert", "flow:upsert", "budget:invalidate"],
      });
    },
  );

  it.each(["income", "transfer"] as const)(
    "preserves actual %s payment contributions",
    async (type) => {
      const source = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES
      ('${account}','${budget}','Synthetic source','checking',1000),('${id(7901)}','${budget}','Synthetic target','savings',1000);
      INSERT INTO public.categories(id,budget_id,name,type) VALUES
      ('${sourceCategory}','${budget}','Synthetic old','${type}'),('${destination}','${budget}','Synthetic new','${type}');
      INSERT INTO public.flows(id,budget_id,name,account_id,category_id,transfer_to_account_id)
      VALUES('${flow}','${budget}','Synthetic direction','${account}','${sourceCategory}',${type === "transfer" ? `'${id(7901)}'` : "NULL"});
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date)
      VALUES('${openSchedule}','${budget}','${flow}',100,'one-time','2026-02-01');
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
      VALUES('${openPayment}','${budget}','${flow}','${openSchedule}','${openSchedule}',1,'2026-02-01',25,'manual','applied');`;
      const [initial, result] = await capture(request, 1, source);
      expect(result.updatedCount).toBe(1);
      expect(
        matchesFlowCategoryReplacementIntent(
          flowCategoryReplacementIntent(request, initial),
          result,
        ),
      ).toBe(true);
      expect(
        await run(
          save(),
          `jsonb_build_array(${financialSnapshot}=current_setting('synthetic.financial')::jsonb,
      (SELECT jsonb_agg(jsonb_build_array(balance,version) ORDER BY id) FROM public.accounts))`,
          `SELECT set_config('synthetic.financial',(${financialSnapshot})::text,true);`,
          1,
          source,
        ),
      ).toEqual([
        true,
        [
          [1000, 1],
          [1000, 1],
        ],
      ]);
      expect(
        await run(
          `${save()}${removePayment}`,
          `(SELECT jsonb_agg(jsonb_build_array(balance,version) ORDER BY id) FROM public.accounts)`,
          "",
          1,
          source,
        ),
      ).toEqual(
        type === "income"
          ? [
              [975, 2],
              [1000, 1],
            ]
          : [
              [1025, 2],
              [975, 2],
            ],
      );
    },
  );

  it("reverses an inherited expense payment after replacement without changing frozen History", async () => {
    expect(
      await run(
        `${save()}${removePayment}`,
        `jsonb_build_array(
      (SELECT balance FROM public.accounts WHERE id='${account}'),(SELECT count(*) FROM public.transactions),
      (SELECT jsonb_agg(to_jsonb(h)) FROM public.history h)=current_setting('synthetic.history')::jsonb,
      (SELECT count(*) FROM public.mutation_receipts))`,
        `DELETE FROM public.occurrence_changes WHERE flow_id='${flow}';
      SELECT set_config('synthetic.history',(SELECT jsonb_agg(to_jsonb(h))::text FROM public.history h),true);`,
      ),
    ).toEqual([877, 1, true, 2]);
  });

  it("retains same-category requests with one version advance per matching parent", async () => {
    const value = { ...request, newCategoryId: sourceCategory };
    const [initial, result] = await capture(value);
    const intent = flowCategoryReplacementIntent(value, initial);
    expect(result.updatedCount).toBe(2);
    expect(matchesFlowCategoryReplacementIntent(intent, result)).toBe(true);
  });

  it.each([otherCategory, id(7999)])(
    "commits an exact durable empty result for unused source %s",
    async (oldCategoryId) => {
      const value = { ...request, oldCategoryId };
      const [initial, result] = await capture(value);
      expect(result).toEqual({
        requestId: request.requestId,
        scopeRevision: 1,
        updatedCount: 0,
        entities: [],
        deleted: [],
      });
      expect(
        matchesFlowCategoryReplacementIntent(
          flowCategoryReplacementIntent(value, initial),
          result,
        ),
      ).toBe(true);
      expect(
        await run(
          save(value),
          `jsonb_build_array(${snapshot}-ARRAY['scope_revisions','scope_changes','change_delivery','mutation_receipts']=current_setting('synthetic.financial')::jsonb,
      (SELECT committed_revision FROM public.mutation_receipts),
      (SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'),
      (SELECT jsonb_agg(entity_kind||':'||operation) FROM public.scope_changes WHERE scope_kind='budget'))`,
          `SELECT set_config('synthetic.financial',(${snapshot}-ARRAY['scope_revisions','scope_changes','change_delivery','mutation_receipts'])::text,true);`,
        ),
      ).toEqual([true, 1, 1, ["budget:invalidate"]]);
    },
  );

  it("replays the original committed response after its destination and current references change", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      RESET ROLE;UPDATE public.flows SET category_id='${sourceCategory}',version=version+1 WHERE budget_id='${budget}';
      DELETE FROM public.categories WHERE id='${destination}';UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';
      ${claims()}${save()}`,
        `jsonb_build_array(current_setting('synthetic.result')=current_setting('synthetic.first'),
      (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.flows WHERE category_id='${sourceCategory}'),
      (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual([true, 1, 3, 7]);
  });

  it("does not move newly matching flows when replaying an originally empty batch", async () => {
    const value = { ...request, oldCategoryId: otherCategory };
    expect(
      await run(
        `${save(value)}RESET ROLE;
      UPDATE public.flows SET category_id='${otherCategory}',version=version+1 WHERE id='${secondFlow}';
      UPDATE public.scope_revisions SET revision=2 WHERE kind='budget' AND id='${budget}';${claims()}${save(value)}`,
        `jsonb_build_array(current_setting('synthetic.result')::jsonb->'updatedCount',
      (SELECT category_id FROM public.flows WHERE id='${secondFlow}'),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([0, otherCategory, 1]);
  });

  it("normalizes equivalent numeric syntax for exact replay", async () => {
    const numeric = json(request).replace(
      '"expectedScopeRevision":0',
      '"expectedScopeRevision":0.0',
    );
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      SELECT set_config('synthetic.result',public.fn_flow_category_replace(${numeric})::text,true);`,
        `jsonb_build_array(current_setting('synthetic.result')=current_setting('synthetic.first'),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([true, 1]);
  });

  it.each([
    [null, "EB_UNAUTHENTICATED"],
    [3, "EB_MEMBERSHIP_REQUIRED"],
    [5, "EB_DENIED"],
    [6, "EB_DENIED"],
  ] as const)(
    "denies actor %s before any destination-dependent result",
    async (actor, message) => {
      for (const newCategoryId of [destination, incomeCategory, id(7999)])
        expect(
          await rollback(
            { ...request, newCategoryId },
            "42501",
            message,
            "",
            actor,
          ),
        ).toBe(true);
    },
  );

  it("rechecks current writer authority before returning an existing receipt", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';
      SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims(2)}${reject(request, "42501", "EB_DENIED")}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
        "",
        2,
      ),
    ).toBe(true);
  });

  it("refuses changed input or a different stored command under the same request identifier", async () => {
    for (const change of [
      "",
      "RESET ROLE;UPDATE public.mutation_receipts SET command='flow.update';" +
        claims(),
    ])
      expect(
        await run(
          `${save()}${change}RESET ROLE;SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}
        ${reject(change ? request : { ...request, newCategoryId: sourceCategory }, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
          `${snapshot}=current_setting('synthetic.before')::jsonb`,
        ),
      ).toBe(true);
  });

  it.each([
    null,
    [],
    {},
    { ...request, actorId: id(1) },
    { ...request, updatedCount: 2 },
    { ...request, newCategoryId: null },
    { ...request, newCategoryId: 123 },
    { ...request, oldCategoryId: "invalid" },
    { ...request, requestId: null },
    { ...request, budgetId: "invalid" },
    { ...request, command: "flow.update" },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: 0.5 },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects malformed or client-authoritative command %#", async (value) => {
    expect(await rollback(value)).toBe(true);
  });

  it.each([incomeCategory, id(7999)])(
    "refuses invalid destination %s without changing any row",
    async (newCategoryId) => {
      expect(await rollback({ ...request, newCategoryId })).toBe(true);
    },
  );

  it("checks destination budget without leaking an unrelated source category type", async () => {
    const foreign = id(7900);
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other budget','JPY');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES('${foreign}','${id(21)}','Synthetic foreign income','income');`;
    expect(
      await rollback(
        { ...request, newCategoryId: foreign },
        undefined,
        undefined,
        extra,
      ),
    ).toBe(true);
    expect(
      await run(save({ ...request, oldCategoryId: foreign }), undefined, extra),
    ).toEqual({
      requestId: request.requestId,
      scopeRevision: 1,
      updatedCount: 0,
      entities: [],
      deleted: [],
    });
  });

  it("refuses stale revisions and exhausted parents with complete rollback", async () => {
    expect(
      await rollback(
        { ...request, expectedScopeRevision: 1 },
        "P0001",
        "EB_VERSION_CONFLICT",
      ),
    ).toBe(true);
    expect(
      await rollback(
        request,
        "22003",
        "EB_VERSION_OVERFLOW",
        `UPDATE public.flows SET version=9007199254740991 WHERE id='${secondFlow}';`,
      ),
    ).toBe(true);
  });

  it("accepts the last safe scope successor and replays it without another increment", async () => {
    const value = {
      ...request,
      expectedScopeRevision: Number.MAX_SAFE_INTEGER - 1,
    };
    const result = flowCategoryReplacementResultSchema.parse(
      await run(
        `${save(value)}${save(value)}`,
        undefined,
        `UPDATE public.scope_revisions SET revision=9007199254740990 WHERE kind='budget' AND id='${budget}';`,
      ),
    );
    expect(result.scopeRevision).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.updatedCount).toBe(2);
  });

  it("rolls back parent writes after a late change-delivery failure", async () => {
    const extra = `CREATE FUNCTION pg_temp.reject_delivery() RETURNS trigger LANGUAGE plpgsql AS $test$
      BEGIN RAISE EXCEPTION 'Synthetic delivery failure' USING ERRCODE='P0001';END $test$;
      CREATE TRIGGER synthetic_reject_delivery BEFORE INSERT ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_delivery();`;
    expect(
      await rollback(request, "P0001", "Synthetic delivery failure", extra),
    ).toBe(true);
  });

  it("rolls back an oversized complete receipt instead of committing an undeliverable batch", async () => {
    const extra = `INSERT INTO public.flows(id,budget_id,name,description,account_id,category_id)
      SELECT ('00000000-0000-4000-8000-'||lpad((100000+n)::text,12,'0'))::uuid,'${budget}',
        'Synthetic capacity '||n,repeat('🙂',1000),'${account}','${sourceCategory}' FROM generate_series(1,2500) n;
      DO $capacity$ BEGIN IF (SELECT octet_length(jsonb_agg(eb_private.fn_flow_json('${budget}',id))::text)
        FROM public.flows WHERE budget_id='${budget}' AND category_id='${sourceCategory}')<=8388608 THEN
        RAISE EXCEPTION 'Synthetic receipt must exceed the transport envelope';END IF;END $capacity$;`;
    expect(await rollback(request, "22023", "EB_INVALID_INPUT", extra)).toBe(
      true,
    );
  });

  it("keeps helpers private, public execution narrow and local recovery mandatory", async () => {
    for (const signature of [
      "eb_private.fn_flow_category_replacement_input(jsonb)",
      "public.fn_flow_category_replace(jsonb)",
    ])
      expect(
        await run(
          "",
          `jsonb_build_array(has_function_privilege('authenticated','${signature}','EXECUTE'),
        has_function_privilege('anon','${signature}','EXECUTE'),has_function_privilege('service_role','${signature}','EXECUTE'),
        (SELECT proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='${signature}'::regprocedure))`,
        ),
      ).toEqual([signature.startsWith("public."), false, false, true]);
    const local = await initialize("local");
    try {
      await local.sql(
        `SET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();${reject(request, "55000", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(
        await local.sql(
          "SELECT has_function_privilege('eb_local_app','public.fn_flow_category_replace(jsonb)','EXECUTE'),has_function_privilege('eb_local_app','eb_private.fn_flow_category_replacement_input(jsonb)','EXECUTE'),(SELECT count(*) FROM public.mutation_receipts)",
        ),
      ).toBe("t|f|0");
    } finally {
      await local.dispose();
    }
  });
});
