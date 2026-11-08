import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  flowEntitySchema,
  scheduleEntityToProjection,
} from "../../packages/core/src/flows.js";
import { historyEntitySchema } from "../../packages/core/src/history.js";
import {
  accountSchema,
  categorySchema,
  occurrenceChangeSchema,
} from "../../packages/core/src/occurrences.js";
import { projectFlowOccurrences } from "../../packages/core/src/occurrence-projection.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
import { references } from "./flow-deletion-fixture.js";

const snapshotSchema = z.strictObject({
  flows: z.array(flowEntitySchema),
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
  changes: z.array(occurrenceChangeSchema),
  history: z.array(historyEntitySchema),
});
const snapshot = `jsonb_build_object(
  'flows',(SELECT COALESCE(jsonb_agg(eb_private.fn_flow_json('${budget}',f.id) ORDER BY f.id),'[]') FROM public.flows f WHERE f.id='${id(50)}'),
  'accounts',(SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'balance',a.balance) ORDER BY a.id) FROM public.accounts a WHERE a.budget_id='${budget}'),
  'categories',(SELECT jsonb_agg(jsonb_build_object('id',c.id,'type',c.type,'sortOrder',c.sort_order::text) ORDER BY c.id) FROM public.categories c WHERE c.budget_id='${budget}'),
  'changes',(SELECT COALESCE(jsonb_agg(c.patch || jsonb_build_object('flowId',c.flow_id,'scheduleId',c.schedule_id,'position',c.position,'actualAmount',NULL,'transactions',
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id,'amount',t.amount,'balanceState',t.balance_state) ORDER BY t.id),'[]') FROM public.transactions t WHERE t.budget_id=c.budget_id AND t.schedule_id=c.schedule_id AND t.position=c.position AND t.balance_state<>'inert')) ORDER BY c.id),'[]') FROM public.occurrence_changes c WHERE c.flow_id='${id(50)}'),
  'history',(SELECT COALESCE(jsonb_agg(eb_private.fn_history_json('${budget}',h.id) ORDER BY h.id),'[]') FROM public.history h WHERE h.budget_id='${budget}'))`;
const definitions = [60, 66, 67, 68].map((number) => ({
  id: id(number),
  amount: number === 60 ? 10 : number - 54,
  timing: {
    kind: "one-time",
    oneTimeDate: `2026-10-0${number === 60 ? 1 : number - 64}`,
    startingPosition: 1,
    endDate: null,
  },
}));
const proposed = {
  kind: "monthly",
  startDate: "2026-11-01",
  intervalEvery: 1,
  monthDays: [1],
  startingPosition: 1,
  endDate: null,
};
const base = {
  command: "flow.update",
  requestId: id(9970),
  budgetId: budget,
  flowId: id(50),
  expectedVersion: 1,
};
const timing = {
  ...base,
  patch: {
    name: "Synthetic edited name",
    schedules: definitions.map((entry) =>
      entry.id === id(68) ? entry : { ...entry, timing: proposed },
    ),
  },
  scheduleTimings: {
    expectedScopeRevision: 0,
    schedules: [60, 66, 67].map((number) => ({
      scheduleId: id(number),
      expectedVersion: 1,
      timing: proposed,
    })),
  },
};
const amount = {
  ...base,
  patch: {
    name: "Synthetic edited name",
    schedules: definitions.map((entry) =>
      entry.id === id(66) ? { ...entry, amount: 99 } : entry,
    ),
  },
  scheduleAmounts: {
    expectedScopeRevision: 0,
    schedules: [{ scheduleId: id(66), expectedVersion: 1, amount: 99 }],
  },
};
const removal = {
  ...base,
  patch: { name: "Synthetic edited name", schedules: [definitions[3]] },
  scheduleRemovals: {
    expectedScopeRevision: 0,
    schedules: [60, 66, 67].map((number) => ({
      scheduleId: id(number),
      expectedVersion: 1,
    })),
  },
};
function project(value: z.infer<typeof snapshotSchema>, until = "2026-12-01") {
  return projectFlowOccurrences({
    budgetId: budget,
    history: value.history,
    current: {
      accounts: value.accounts,
      categories: value.categories,
      changes: value.changes,
      from: null,
      until,
      locale: "en-US",
      flows: value.flows.map((entry) => ({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        accountId: entry.accountId,
        categoryId: entry.categoryId,
        transferToAccountId: entry.transferToAccountId,
        sortOrder: entry.sortOrder,
        spansPeriod: entry.spansPeriod,
        schedules: entry.schedules.map(scheduleEntityToProjection),
      })),
    },
  });
}

describe("authoritative history-aware occurrence projection", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(command: unknown, extra = "") {
    const result =
      await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${relations}${references}${extra}
      SELECT set_config('synthetic.before',(${snapshot})::text,true);
      ${claims()}SELECT public.fn_flow_mutate(${json(command)});RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;
      SELECT jsonb_build_object('before',current_setting('synthetic.before')::jsonb,'after',${snapshot});ROLLBACK;`);
    return z
      .strictObject({ before: snapshotSchema, after: snapshotSchema })
      .parse(JSON.parse(result.split("\n").at(-2) ?? ""));
  }

  it("retains resolved and skipped dates after cadence reset while suppressing recycled positions", async () => {
    const { before, after } = await run(timing);
    const result = project(after);
    expect(after.accounts).toEqual(before.accounts);
    expect(
      result.history
        .filter((entry) => [id(280), id(281)].includes(entry.id))
        .map((entry) => [
          entry.id,
          entry.status,
          entry.dueDate,
          entry.name,
          entry.amount,
        ]),
    ).toEqual([
      [id(280), "resolved", "2026-10-02", "Synthetic resolved event", -12],
      [id(281), "deleted", "2026-10-03", "Synthetic deleted event", -13],
    ]);
    expect(
      result.openOccurrences.map((entry) => [
        entry.scheduleId,
        entry.position,
        entry.dueDate,
      ]),
    ).toEqual([
      [id(68), 1, "2026-10-04"],
      [id(60), 2, "2026-12-01"],
      [id(66), 2, "2026-12-01"],
      [id(67), 2, "2026-12-01"],
    ]);
    expect(after.changes.map((entry) => entry.scheduleId)).toEqual([id(68)]);
  });

  it.each(["applied", "deferred", "inert"] as const)(
    "keeps %s archived payments out of future projection",
    async (state) => {
      const extra =
        state === "applied"
          ? ""
          : `SET CONSTRAINTS ALL DEFERRED;DELETE FROM public.receipt_postings;UPDATE public.transactions SET receipt_id=NULL,source='manual',source_identity=NULL,balance_state='${state}' WHERE id='${id(80)}';UPDATE public.source_identities SET transaction_id=NULL;UPDATE public.bank_transactions SET matched_transaction_id=NULL;SET CONSTRAINTS ALL IMMEDIATE;`;
      const { before, after } = await run(timing, extra);
      const result = project(after);
      expect(after.accounts).toEqual(before.accounts);
      expect(
        result.history.find((entry) => entry.scheduleId === id(60)),
      ).toMatchObject({
        status: "deleted",
        name: "Synthetic override",
        dueDate: "2026-10-01",
        payOnDate: "2026-10-02",
        amount: state === "applied" ? -10 : 0,
        transactionIds: [id(80)],
      });
      expect(
        result.openOccurrences.filter((entry) => entry.scheduleId === id(60)),
      ).toMatchObject([
        { position: 2, projectedAmount: -10, transactions: [] },
      ]);
    },
  );

  it("keeps recorded values after changing the resolved schedule amount", async () => {
    const { before, after } = await run(amount);
    const result = project(after);
    expect(after.history).toEqual(before.history);
    expect(after.accounts).toEqual(before.accounts);
    expect(
      after.flows[0]?.schedules.find((entry) => entry.id === id(66))?.amount,
    ).toBe(99);
    expect(
      result.openOccurrences.some((entry) => entry.scheduleId === id(66)),
    ).toBe(false);
    expect(result.history.find((entry) => entry.id === id(280))?.amount).toBe(
      -12,
    );
  });

  it("retains a resolved key beyond a new starting offset without renumbering history", async () => {
    const next = { ...proposed, startingPosition: 100 };
    const request = {
      ...base,
      patch: {
        schedules: definitions.map((entry) =>
          entry.id === id(66) ? { ...entry, timing: next } : entry,
        ),
      },
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(66), expectedVersion: 1, timing: next }],
      },
    };
    const { before, after } = await run(request);
    const result = project(after);
    expect(after.accounts).toEqual(before.accounts);
    expect(result.history.find((entry) => entry.id === id(280))).toMatchObject({
      position: 1,
      dueDate: "2026-10-02",
      amount: -12,
    });
    expect(
      result.openOccurrences
        .filter((entry) => entry.scheduleId === id(66))
        .map((entry) => [entry.position, entry.dueDate]),
    ).toEqual([
      [100, "2026-11-01"],
      [101, "2026-12-01"],
    ]);
  });

  it("keeps frozen history and only the retained open range after an end-date truncation", async () => {
    const next = {
      ...proposed,
      startDate: "2026-10-02",
      monthDays: [2],
      endDate: "2026-11-02",
    };
    const request = {
      ...base,
      patch: {
        schedules: definitions.map((entry) =>
          entry.id === id(66) ? { ...entry, timing: next } : entry,
        ),
      },
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(66), expectedVersion: 1, timing: next }],
      },
    };
    const setup = `UPDATE public.schedules SET kind='monthly',one_time_date=NULL,start_date='2026-10-02',interval_every=1,month_days=ARRAY[2] WHERE id='${id(66)}';`;
    const { before, after } = await run(request, setup);
    const result = project(after, "2027-01-01");
    expect(after.accounts).toEqual(before.accounts);
    expect(after.history).toEqual(before.history);
    expect(
      result.openOccurrences
        .filter((entry) => entry.scheduleId === id(66))
        .map((entry) => [entry.position, entry.dueDate]),
    ).toEqual([[2, "2026-11-02"]]);
  });

  it("preserves complete context after removing all three recorded schedule definitions", async () => {
    const { before, after } = await run(removal);
    const result = project(after);
    expect(after.accounts).toEqual(before.accounts);
    expect(result.openOccurrences.map((entry) => entry.scheduleId)).toEqual([
      id(68),
    ]);
    expect(result.history.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(before.history.map((entry) => entry.id)),
    );
    expect(
      result.history.find((entry) => entry.scheduleId === id(60)),
    ).toMatchObject({
      flowId: null,
      status: "deleted",
      name: "Synthetic override",
      amount: -10,
      transactionIds: [id(80)],
    });
    expect(result.history.find((entry) => entry.id === id(91))).toEqual(
      before.history.find((entry) => entry.id === id(91)),
    );
  });
});
