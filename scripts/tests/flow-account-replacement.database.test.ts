import {
  flowAccountReplacementIntent,
  matchesFlowAccountReplacementIntent,
} from "../../packages/core/src/flow-account-replacement-intent.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { budgetOccurrencesSchema } from "../../packages/core/src/budget-occurrences.js";
import { flowContentWithoutVersion } from "../../packages/core/src/flows.js";
import {
  flowAccountReplacementResultSchema,
  matchesFlowAccountReplacementReceipt,
} from "../../packages/core/src/flow-account-replacement.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  flow,
  secondFlow,
  unrelatedFlow,
  openSchedule,
  openPayment,
  destination,
  otherAccount,
  transferCategory,
  transferFlow,
  transferSchedule,
  transferPayment,
  request,
  seed,
  snapshot,
  completeRead,
  unchangedSnapshot,
  balances,
  save,
} from "./flow-account-replacement-fixture.js";
const reject = (
  value: unknown = request,
  code = "22023",
  message = "EB_INVALID_INPUT",
) =>
  refuse(
    `PERFORM public.fn_flow_account_replace(${json(value)})`,
    code,
    message,
  );
const removePayment = (
  transactionId: string,
  flowId: string,
  scheduleId: string,
  expectedFlowVersion = 2,
) =>
  `DO $payment$ BEGIN PERFORM public.fn_transaction_mutate(${json({
    command: "transaction.delete",
    requestId: id(transactionId === openPayment ? 7951 : 7952),
    budgetId: budget,
    flowId,
    scheduleId,
    position: 1,
    expectedFlowVersion,
    transactionId,
    expectedVersion: 1,
  })});END $payment$;`;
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

describe("atomic base-account reference replacement", () => {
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
          "Synthetic account replacement control: " +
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
  it.each([1, 2, 4])(
    "writer %s moves primary and transfer references once with complete committed rows",
    async (actor) => {
      const [initial, result, after, unchanged, actualBalances] = z
        .tuple([
          budgetOccurrencesSchema,
          flowAccountReplacementResultSchema,
          budgetOccurrencesSchema,
          z.boolean(),
          z.object({
            source: z.number(),
            destination: z.number(),
            other: z.number(),
          }),
        ])
        .parse(
          await run(
            save(),
            `jsonb_build_array(current_setting('synthetic.initial')::jsonb,current_setting('synthetic.result')::jsonb,
      ${completeRead},${unchangedSnapshot}=current_setting('synthetic.unchanged')::jsonb,${balances})`,
            `DO $capture$ BEGIN PERFORM set_config('synthetic.initial',(${completeRead})::text,true);
        PERFORM set_config('synthetic.unchanged',(${unchangedSnapshot})::text,true);END $capture$;`,
            actor,
          ),
        );
      expect(matchesFlowAccountReplacementReceipt(request, result)).toBe(true);
      expect(
        matchesFlowAccountReplacementIntent(
          flowAccountReplacementIntent(request, initial),
          result,
        ),
      ).toBe(true);
      expect(result.updatedCount).toBe(3);
      expect(result.scopeRevision).toBe(1);
      const parents = result.entities.filter((row) => row.kind === "flow");
      expect(parents.map((row) => row.entity.id)).toEqual([
        flow,
        secondFlow,
        transferFlow,
      ]);
      for (const { entity } of parents) {
        const original = initial.flows.find((row) => row.id === entity.id)!;
        expect(entity.version).toBe(original.version + 1);
        expect(flowContentWithoutVersion(entity)).toBe(
          flowContentWithoutVersion({
            ...original,
            accountId:
              original.accountId === account ? destination : original.accountId,
            transferToAccountId:
              original.transferToAccountId === account
                ? destination
                : original.transferToAccountId,
          }),
        );
      }
      expect(after.flows.find((row) => row.id === unrelatedFlow)).toEqual(
        initial.flows.find((row) => row.id === unrelatedFlow),
      );
      expect(actualBalances).toEqual({
        source: 877,
        destination: 1015,
        other: 960,
      });
      expect(
        result.entities
          .filter((row) => row.kind === "account")
          .map((row) => [
            row.entity.id,
            row.entity.balance,
            row.entity.version,
            row.entity.lastModifiedBy,
          ]),
      ).toEqual([
        [account, 877, 2, id(actor)],
        [destination, 1015, 2, id(actor)],
      ]);
      expect(after.accounts.find((row) => row.id === otherAccount)).toEqual(
        initial.accounts.find((row) => row.id === otherAccount),
      );
      expect(unchanged).toBe(true);
    },
  );
  it("reverses later expense and incoming-transfer payments against their new effective accounts", async () => {
    expect(
      await run(
        `${save()}${removePayment(transferPayment, transferFlow, transferSchedule)}
      RESET ROLE;DO $remember$ BEGIN PERFORM set_config('synthetic.transfer',(${balances})::text,true);END $remember$;${claims()}
      ${removePayment(openPayment, flow, openSchedule)}`,
        `jsonb_build_array(current_setting('synthetic.transfer')::jsonb,${balances},(SELECT count(*) FROM public.history),
        (SELECT account_id FROM public.history WHERE id='${id(7004)}'))`,
      ),
    ).toEqual([
      { source: 877, destination: 975, other: 1000 },
      { source: 877, destination: 1000, other: 1000 },
      1,
      account,
    ]);
  });
  it.each([false, true])(
    "refuses History restoration after inherited account replacement without changing any state, archived payment=%s",
    async (withPayment) => {
      const undo = {
        command: "occurrence.unresolve",
        requestId: id(7977),
        budgetId: budget,
        flowId: flow,
        scheduleId: id(7003),
        position: 1,
        expectedFlowVersion: 2,
        historyId: id(7004),
        expectedVersion: 1,
        reverseBalance: true,
      };
      expect(
        await run(
          `${save()}RESET ROLE;DO $capture$ BEGIN PERFORM set_config('synthetic.before',(${snapshot})::text,true);END $capture$;${claims()}
          ${refuse(`PERFORM public.fn_resolution_mutate(${json(undo)})`, "23503", "EB_DEPENDENCY_CONFLICT")}`,
          `${snapshot}=current_setting('synthetic.before')::jsonb`,
          withPayment
            ? ""
            : `DELETE FROM public.transactions WHERE id='${id(7005)}';`,
        ),
      ).toBe(true);
    },
  );
  it.each([false, true])(
    "reopens frozen History with its original explicit account override and reverses that contribution, archived payment=%s",
    async (withPayment) => {
      const undo = {
        command: "occurrence.unresolve",
        requestId: id(7977),
        budgetId: budget,
        flowId: flow,
        scheduleId: id(7003),
        position: 1,
        expectedFlowVersion: 2,
        historyId: id(7004),
        expectedVersion: 1,
        reverseBalance: true,
      };
      const remove = {
        command: "transaction.delete",
        requestId: id(7978),
        budgetId: budget,
        flowId: flow,
        scheduleId: id(7003),
        position: 1,
        expectedFlowVersion: 3,
        transactionId: id(7005),
        expectedVersion: 2,
      };
      const body = `${save()}DO $undo$ BEGIN PERFORM public.fn_resolution_mutate(${json(undo)});END $undo$;
      RESET ROLE;DO $capture$ BEGIN PERFORM set_config('synthetic.restored_context',eb_private.fn_open_occurrence_context('${budget}','${flow}','${id(7003)}',1)::text,true);
        PERFORM set_config('synthetic.restored_balances',(${balances})::text,true);END $capture$;${claims()}
      ${withPayment ? `DO $remove$ BEGIN PERFORM public.fn_transaction_mutate(${json(remove)});END $remove$;` : ""}`;
      expect(
        await run(
          body,
          `jsonb_build_array(current_setting('synthetic.restored_context')::jsonb->>'accountId',
      current_setting('synthetic.restored_balances')::jsonb,${balances},(SELECT count(*) FROM public.history),
      (SELECT amount FROM public.transactions WHERE id='${openPayment}'))`,
          `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch)
            VALUES('${id(7976)}','${budget}','${flow}','${id(7003)}',1,${json({ accountId: account })});
          ${withPayment ? "" : `DELETE FROM public.transactions WHERE id='${id(7005)}';`}`,
        ),
      ).toEqual([
        account,
        { source: withPayment ? 877 : 1000, destination: 1015, other: 960 },
        { source: 1000, destination: 1015, other: 960 },
        0,
        25,
      ]);
    },
  );
  it.each(["expense", "income", "transfer"] as const)(
    "preserves exact %s contributions and later reversal",
    async (direction) => {
      const category =
        direction === "income"
          ? id(7602)
          : direction === "transfer"
            ? transferCategory
            : id(7001);
      const extra = `DELETE FROM public.transactions WHERE id='${transferPayment}';
      UPDATE public.accounts SET balance=1000 WHERE id='${otherAccount}';
      UPDATE public.flows SET category_id='${category}',transfer_to_account_id=${direction === "transfer" ? `'${otherAccount}'` : "NULL"} WHERE id='${flow}';
      UPDATE public.occurrence_changes SET patch=jsonb_build_object('categoryId','${category}') WHERE schedule_id='${openSchedule}';
      UPDATE public.accounts SET balance=${direction === "income" ? 902 : 852} WHERE id='${account}';
      ${direction === "transfer" ? `UPDATE public.accounts SET balance=1025 WHERE id='${otherAccount}';` : ""}`;
      expect(
        await run(
          `${save()}RESET ROLE;DO $remember$ BEGIN PERFORM set_config('synthetic.moved',(${balances})::text,true);END $remember$;${claims()}
      ${removePayment(openPayment, flow, openSchedule)}`,
          `jsonb_build_array(current_setting('synthetic.moved')::jsonb,${balances})`,
          extra,
        ),
      ).toEqual([
        {
          source: 877,
          destination: direction === "income" ? 1025 : 975,
          other: direction === "transfer" ? 1025 : 1000,
        },
        { source: 877, destination: 1000, other: 1000 },
      ]);
    },
  );
  it("preserves an explicit source-account override and permits an unchanged protected payment context", async () => {
    const extra = `UPDATE public.occurrence_changes SET patch=patch||jsonb_build_object('accountId','${account}') WHERE schedule_id='${openSchedule}';
      UPDATE public.transactions SET source='bank-reconciled' WHERE id='${openPayment}';`;
    expect(await run(save(), balances, extra)).toEqual({
      source: 852,
      destination: 1040,
      other: 960,
    });
  });
  it("retains an explicit old-account override through later manual payment reversal", async () => {
    const extra = `UPDATE public.occurrence_changes SET patch=patch||jsonb_build_object('accountId','${account}') WHERE schedule_id='${openSchedule}';`;
    expect(
      await run(
        `${save()}${removePayment(openPayment, flow, openSchedule)}`,
        balances,
        extra,
      ),
    ).toEqual({ source: 877, destination: 1040, other: 960 });
  });
  it("retains an explicit cleared transfer override and its unchanged protected posting", async () => {
    const extra = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch)
      VALUES('${id(7976)}','${budget}','${transferFlow}','${transferSchedule}',1,${json({ categoryId: id(7001), transferToAccountId: null })});
      UPDATE public.transactions SET source='receipt' WHERE id='${transferPayment}';
      UPDATE public.accounts SET balance=852 WHERE id='${account}';`;
    expect(await run(save(), balances, extra)).toEqual({
      source: 877,
      destination: 975,
      other: 960,
    });
  });
  it("preserves zero net account contributions and does not advance unchanged account versions", async () => {
    const extra = `UPDATE public.transactions SET amount=25 WHERE id='${transferPayment}';
      UPDATE public.accounts SET balance=877,version=9007199254740991 WHERE id='${account}';
      UPDATE public.accounts SET balance=975 WHERE id='${otherAccount}';`;
    const result = flowAccountReplacementResultSchema.parse(
      await run(save(), undefined, extra),
    );
    expect(result.updatedCount).toBe(3);
    expect(result.entities.every((row) => row.kind === "flow")).toBe(true);
  });
  it.each(["bank-reconciled", "receipt", "inert", "deferred"])(
    "rolls back changed %s payment context",
    async (kind) => {
      const patch =
        kind === "inert" || kind === "deferred"
          ? `balance_state='${kind}'`
          : `source='${kind}'`;
      expect(
        await rollback(
          request,
          "23503",
          "EB_DEPENDENCY_CONFLICT",
          `UPDATE public.transactions SET ${patch} WHERE id='${openPayment}';`,
        ),
      ).toBe(true);
    },
  );
  it("refuses a receipt association even without a payment row", async () => {
    expect(
      await rollback(
        request,
        "23503",
        "EB_DEPENDENCY_CONFLICT",
        `DELETE FROM public.transactions WHERE id='${openPayment}';
      INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position)
        VALUES('${id(7970)}','${budget}','JPY','${openSchedule}','${openSchedule}',1);`,
      ),
    ).toBe(true);
  });
  it("refuses a protected source-identity link even on a manual payment", async () => {
    expect(
      await rollback(
        request,
        "23503",
        "EB_DEPENDENCY_CONFLICT",
        `SET CONSTRAINTS public.fk_source_identities_transaction,public.fk_transactions_source_pair DEFERRED;
      INSERT INTO public.source_identities(id,budget_id,account_id,source,source_account_key,source_key,transaction_id)
      VALUES('${id(7971)}','${budget}','${account}','file','synthetic-account-namespace','synthetic-reference','${openPayment}');
      UPDATE public.transactions SET source_identity='${id(7971)}' WHERE id='${openPayment}';SET CONSTRAINTS ALL IMMEDIATE;`,
      ),
    ).toBe(true);
  });
  it.each(["base", "override"])(
    "refuses a collapsed %s transfer with whole rollback",
    async (kind) => {
      const extra =
        kind === "base"
          ? `UPDATE public.flows SET account_id='${destination}' WHERE id='${transferFlow}';`
          : `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch)
        VALUES('${id(7972)}','${budget}','${transferFlow}','${transferSchedule}',1,${json({ accountId: destination })});`;
      expect(
        await rollback(request, "23514", "EB_TRANSFER_ACCOUNT", extra),
      ).toBe(true);
    },
  );
  it("rejects an open override collision even when no payment is present", async () => {
    const extra = `DELETE FROM public.transactions WHERE id='${transferPayment}';
      INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch)
        VALUES('${id(7972)}','${budget}','${transferFlow}','${transferSchedule}',1,${json({ accountId: destination })});`;
    expect(await rollback(request, "23514", "EB_TRANSFER_ACCOUNT", extra)).toBe(
      true,
    );
  });
  it("returns and replays a durable empty result without touching later matching parents", async () => {
    const empty = { ...request, oldAccountId: id(7998) };
    expect(
      await run(
        `${save(empty)}RESET ROLE;
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(7998)}','${budget}','Synthetic later source','checking');
      UPDATE public.flows SET account_id='${id(7998)}' WHERE id='${secondFlow}';${claims()}${save(empty)}`,
        `jsonb_build_array(current_setting('synthetic.result')::jsonb,(SELECT account_id FROM public.flows WHERE id='${secondFlow}'),
      (SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([
      {
        requestId: request.requestId,
        scopeRevision: 1,
        updatedCount: 0,
        entities: [],
        deleted: [],
      },
      id(7998),
      1,
    ]);
  });
  it("replays the exact original receipt after destination changes and never moves the contribution twice", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);RESET ROLE;
      UPDATE public.accounts SET name='Synthetic later destination',version=version+1 WHERE id='${destination}';${claims()}${save()}`,
        `jsonb_build_array(current_setting('synthetic.first')=current_setting('synthetic.result'),${balances},
        (SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'))`,
      ),
    ).toEqual([true, { source: 877, destination: 1015, other: 960 }, 1, 1]);
  });
  it("normalizes integer JSON spelling for exact replay", async () => {
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      SELECT set_config('synthetic.result',public.fn_flow_account_replace(${json(request).replace('"expectedScopeRevision":0', '"expectedScopeRevision":0.0')})::text,true);`,
        `jsonb_build_array(current_setting('synthetic.first')=current_setting('synthetic.result'),(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual([true, 1]);
  });
  it.each([
    [null, "EB_UNAUTHENTICATED"],
    [3, "EB_MEMBERSHIP_REQUIRED"],
    [5, "EB_DENIED"],
    [6, "EB_DENIED"],
  ] as const)(
    "rejects unauthorized actor %s before destination-dependent results",
    async (actor, message) => {
      for (const newAccountId of [destination, id(7999)])
        expect(
          await rollback(
            { ...request, newAccountId },
            "42501",
            message,
            "",
            actor,
          ),
        ).toBe(true);
    },
  );
  it("rechecks current authority before replay", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';
      DO $capture$ BEGIN PERFORM set_config('synthetic.before',(${snapshot})::text,true);END $capture$;${claims(2)}${reject(request, "42501", "EB_DENIED")}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
        "",
        2,
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    {},
    { ...request, actorId: id(1) },
    { ...request, updatedCount: 3 },
    { ...request, newAccountId: null },
    { ...request, newAccountId: account },
    { ...request, oldAccountId: "invalid" },
    { ...request, requestId: null },
    { ...request, budgetId: "invalid" },
    { ...request, command: "flow.update" },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: 0.5 },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
  ])("rejects malformed or client-authoritative command %#", async (value) => {
    expect(await rollback(value)).toBe(true);
  });
  it("refuses missing and foreign destinations while allowing a foreign unused source without disclosure", async () => {
    const foreign = id(7997);
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other','JPY');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${foreign}','${id(21)}','Synthetic foreign','checking');`;
    for (const newAccountId of [foreign, id(7999)])
      expect(
        await rollback(
          { ...request, newAccountId },
          undefined,
          undefined,
          extra,
        ),
      ).toBe(true);
    expect(
      await run(save({ ...request, oldAccountId: foreign }), undefined, extra),
    ).toEqual({
      requestId: request.requestId,
      scopeRevision: 1,
      updatedCount: 0,
      entities: [],
      deleted: [],
    });
  });
  it("refuses stale revisions and changed request reuse", async () => {
    expect(
      await rollback(
        { ...request, expectedScopeRevision: 1 },
        "P0001",
        "EB_VERSION_CONFLICT",
      ),
    ).toBe(true);
    expect(
      await run(
        `${save()}RESET ROLE;DO $capture$ BEGIN PERFORM set_config('synthetic.before',(${snapshot})::text,true);END $capture$;${claims()}
      ${reject({ ...request, newAccountId: otherAccount }, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
  });
  it.each(["flow", "source", "destination"])(
    "refuses exhausted %s versions without partial writes",
    async (kind) => {
      const extra =
        kind === "flow"
          ? `UPDATE public.flows SET version=9007199254740991 WHERE id='${secondFlow}';`
          : `UPDATE public.accounts SET version=9007199254740991 WHERE id='${kind === "source" ? account : destination}';`;
      expect(
        await rollback(request, "22003", "EB_VERSION_OVERFLOW", extra),
      ).toBe(true);
    },
  );
  it("accepts the last safe scope successor with exact replay", async () => {
    const value = {
      ...request,
      expectedScopeRevision: Number.MAX_SAFE_INTEGER - 1,
    };
    expect(
      flowAccountReplacementResultSchema.parse(
        await run(
          `${save(value)}${save(value)}`,
          undefined,
          `UPDATE public.scope_revisions SET revision=9007199254740990 WHERE kind='budget' AND id='${budget}';`,
        ),
      ).scopeRevision,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("refuses final balance overflow atomically", async () => {
    expect(
      await rollback(
        request,
        "22003",
        "EB_AMOUNT_OVERFLOW",
        `UPDATE public.transactions SET amount=0 WHERE id='${transferPayment}';
      UPDATE public.accounts SET balance=CASE WHEN id='${account}' THEN 9007199254740991 ELSE 0 END;`,
      ),
    ).toBe(true);
  });
  it("refuses aggregate account-type overflow even when individual balances remain safe", async () => {
    const extra = `UPDATE public.transactions SET amount=0 WHERE id='${transferPayment}';
      UPDATE public.accounts SET balance=CASE WHEN id='${otherAccount}' THEN 9007199254740991 ELSE 0 END,
        type=CASE WHEN id='${destination}' THEN 'savings' ELSE 'checking' END;`;
    expect(await rollback(request, "22003", "EB_AMOUNT_OVERFLOW", extra)).toBe(
      true,
    );
  });
  it("refuses a receipt recorded for a different command under the same request identifier", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;UPDATE public.mutation_receipts SET command='flow.update';
      DO $capture$ BEGIN PERFORM set_config('synthetic.before',(${snapshot})::text,true);END $capture$;${claims()}
      ${reject(request, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
  });
  it("allows aggregate internal deltas beyond the wire range when final balances remain safe", async () => {
    const extra = `UPDATE public.transactions SET amount=9007199254740991 WHERE id='${openPayment}';DELETE FROM public.transactions WHERE id='${transferPayment}';
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(7973)}','${budget}','${secondFlow}',1,'one-time','2026-02-01');
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
        VALUES('${id(7974)}','${budget}','${secondFlow}','${id(7973)}','${id(7973)}',1,'2026-02-01',9007199254740991,'manual','applied');
      UPDATE public.accounts SET balance=CASE WHEN id='${account}' THEN -9007199254740991 WHEN id='${destination}' THEN 9007199254740991 ELSE 0 END;`;
    expect(await run(save(), balances, extra)).toEqual({
      source: Number.MAX_SAFE_INTEGER,
      destination: -Number.MAX_SAFE_INTEGER,
      other: 0,
    });
  });
  it("rolls back all parent and balance writes after late delivery failure", async () => {
    const extra = `CREATE FUNCTION pg_temp.reject_delivery() RETURNS trigger LANGUAGE plpgsql AS $test$ BEGIN RAISE EXCEPTION 'Synthetic delivery failure' USING ERRCODE='P0001';END $test$;
      CREATE TRIGGER synthetic_reject_delivery BEFORE INSERT ON public.change_delivery FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_delivery();`;
    expect(
      await rollback(request, "P0001", "Synthetic delivery failure", extra),
    ).toBe(true);
  });
  it("rolls back an undeliverable oversized receipt", async () => {
    const extra = `INSERT INTO public.flows(id,budget_id,name,description,account_id,category_id)
      SELECT ('00000000-0000-4000-8000-'||lpad((100000+n)::text,12,'0'))::uuid,'${budget}','Synthetic capacity '||n,repeat('🙂',1000),'${account}','${id(7001)}' FROM generate_series(1,2500) n;
      DO $capacity$ BEGIN IF (SELECT octet_length(jsonb_agg(eb_private.fn_flow_json('${budget}',id))::text) FROM public.flows WHERE budget_id='${budget}' AND account_id='${account}')<=8388608 THEN
        RAISE EXCEPTION 'Synthetic receipt must exceed the transport envelope';END IF;END $capacity$;`;
    expect(await rollback(request, "22023", "EB_INVALID_INPUT", extra)).toBe(
      true,
    );
  });
  it("keeps helpers private, public execution narrow and local recovery mandatory", async () => {
    for (const signature of [
      "eb_private.fn_flow_account_replacement_input(jsonb)",
      "public.fn_flow_account_replace(jsonb)",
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
          "SELECT has_function_privilege('eb_local_app','public.fn_flow_account_replace(jsonb)','EXECUTE'),has_function_privilege('eb_local_app','eb_private.fn_flow_account_replacement_input(jsonb)','EXECUTE'),(SELECT count(*) FROM public.mutation_receipts)",
        ),
      ).toBe("t|f|0");
    } finally {
      await local.dispose();
    }
  });
});
