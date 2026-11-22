import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  flowCommandSchema,
  flowEntitySchema,
  flowMutationResultSchema,
} from "../../packages/core/src/flows.js";
import { matchesFlowReceipt } from "../../packages/core/src/flow-receipt.js";
import { flowDeletionImpactSchema } from "../../packages/core/src/flow-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  account,
  destination,
  snapshot,
} from "./flow-account-replacement-fixture.js";
import {
  sourceCategory,
  destination as categoryDestination,
} from "./flow-category-replacement-fixture.js";

const targets = [id(8000), id(8001)];
const targetSchedules = [id(8002), id(8003)];
const targetIds = targets.map((target) => `'${target}'`).join(",");
const scheduleIds = targetSchedules.map((target) => `'${target}'`).join(",");
const stable = `jsonb_build_object(
  'financial',(${snapshot}-ARRAY['flows','schedules','scope_revisions','scope_changes','change_delivery','mutation_receipts']),
  'flows',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.flows r WHERE id NOT IN (${targetIds})),
  'schedules',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.schedules r WHERE id NOT IN (${scheduleIds})))`;
const state = `jsonb_build_object(
  'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
  'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_kind='budget' AND scope_id='${budget}'),
  'changes',(SELECT count(*) FROM public.scope_changes WHERE scope_kind='budget' AND scope_id='${budget}'),
  'deliveries',(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget' AND scope_id='${budget}'))`;
const outcomeSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("committed"),
    receipt: flowMutationResultSchema,
  }),
  z.strictObject({ status: z.enum(["stale", "conflict", "denied"]) }),
]);
async function initialize() {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(`BEGIN;${fixture}${seed}
      INSERT INTO public.flows(id,budget_id,name,account_id,category_id) VALUES
        ('${targets[0]}','${budget}','Synthetic first unused flow','${account}','${sourceCategory}'),
        ('${targets[1]}','${budget}','Synthetic second unused flow','${account}','${sourceCategory}');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
        ('${targetSchedules[0]}','${budget}','${targets[0]}',11,'one-time','2026-11-01'),
        ('${targetSchedules[1]}','${budget}','${targets[1]}',22,'one-time','2026-11-02');
      SET CONSTRAINTS ALL IMMEDIATE;COMMIT;`);
    return database;
  } catch (error) {
    await database.dispose();
    throw error;
  }
}
async function read(
  database: DisposableDatabase,
  expression: string,
): Promise<unknown> {
  return JSON.parse(await database.sql(`SELECT to_jsonb(${expression})`));
}
async function parents(database: DisposableDatabase) {
  return z
    .array(flowEntitySchema)
    .parse(
      await read(
        database,
        `(SELECT COALESCE(jsonb_agg(eb_private.fn_flow_json('${budget}',id) ORDER BY id),'[]'::jsonb) FROM public.flows WHERE id IN (${targetIds}))`,
      ),
    );
}
const participant = (request: unknown, actor = 2) => ({
  prepare: `CREATE FUNCTION pg_temp.independent_flow_write() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN RETURN jsonb_build_object('status','committed','receipt',public.fn_flow_mutate(${json(request)}))::text;
    EXCEPTION WHEN serialization_failure THEN RETURN '{"status":"stale"}';
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN '{"status":"conflict"}';END IF;RAISE;
      WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN '{"status":"denied"}';END IF;RAISE;
    END $test$;GRANT EXECUTE ON FUNCTION pg_temp.independent_flow_write() TO authenticated;`,
  run: `${claims(actor)}SELECT pg_temp.independent_flow_write()`,
});
async function attempt(
  database: DisposableDatabase,
  request: unknown,
  actor = 2,
) {
  const { prepare, run } = participant(request, actor);
  const raw = await database.sql(`${prepare} BEGIN;${run};COMMIT;`);
  return outcomeSchema.parse(JSON.parse(raw.split("\n").at(-2) ?? ""));
}
async function review(database: DisposableDatabase, target: string) {
  const raw = await database.sql(
    `BEGIN;${claims(2)}SELECT public.fn_flow_deletion_read(${json({ budgetId: budget, flowId: target })});COMMIT;`,
  );
  return flowDeletionImpactSchema.parse(
    JSON.parse(raw.split("\n").at(-2) ?? ""),
  );
}
const update = (
  target: string,
  index: number,
  field: "accountId" | "categoryId",
) =>
  flowCommandSchema.parse({
    command: "flow.update",
    requestId: id(8800 + index),
    budgetId: budget,
    flowId: target,
    expectedVersion: 1,
    patch: {
      [field]: field === "accountId" ? destination : categoryDestination,
    },
  });

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "%s independent flow requests",
  (isolation) => {
    it.each(["accountId", "categoryId"] as const)(
      "completes both concurrent %s updates with exact receipts and independent readback",
      async (field) => {
        const database = await initialize();
        try {
          const before = await read(database, stable);
          const original = await parents(database);
          expect(original.map((flow) => flow.id)).toEqual(targets);
          expect(
            original.map((flow) =>
              flow.schedules.map((schedule) => schedule.id),
            ),
          ).toEqual(targetSchedules.map((schedule) => [schedule]));
          const requests = targets.map((target, index) =>
            update(target, index, field),
          );
          const outcomes = (
            await synchronizedSql(
              database,
              isolation,
              requests.map((request) => participant(request)),
            )
          ).map((raw) => outcomeSchema.parse(JSON.parse(raw)));
          expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(
            isolation === "READ COMMITTED"
              ? ["committed", "committed"]
              : ["committed", "stale"],
          );
          const receipts = [];
          for (const [index, outcome] of outcomes.entries()) {
            // A rolled-back serialization failure retries the same original on a fresh transaction.
            const result =
              outcome.status === "stale"
                ? await attempt(database, requests[index])
                : outcome;
            expect(result.status).toBe("committed");
            if (result.status !== "committed")
              throw new Error("Expected committed synthetic update");
            expect(matchesFlowReceipt(requests[index], result.receipt)).toBe(
              true,
            );
            expect(result.receipt.entities).toHaveLength(1);
            const entity = result.receipt.entities[0]!.entity;
            expect({
              ...entity,
              updatedAt: original[index]!.updatedAt,
            }).toEqual({
              ...original[index],
              version: 2,
              [field]:
                field === "accountId" ? destination : categoryDestination,
            });
            receipts.push(result.receipt);
          }
          expect(
            receipts.map((receipt) => receipt.scopeRevision).sort(),
          ).toEqual([1, 2]);
          expect(await parents(database)).toEqual(
            receipts.map((receipt) => receipt.entities[0]!.entity),
          );
          expect(await read(database, stable)).toEqual(before);
          expect(await read(database, state)).toEqual({
            revision: 2,
            receipts: 2,
            changes: 2,
            deliveries: 2,
          });
          const committed = await read(database, snapshot);
          const replayed = await Promise.all(
            requests.map((request) => attempt(database, request)),
          );
          expect(replayed).toEqual(
            receipts.map((receipt) => ({ status: "committed", receipt })),
          );
          expect(await read(database, snapshot)).toEqual(committed);
        } finally {
          await database.dispose();
        }
      },
    );

    it("keeps a denied independent request from rolling back the authorized update", async () => {
      const database = await initialize();
      try {
        const before = await read(database, stable);
        const original = await parents(database);
        const requests = targets.map((target, index) =>
          update(target, index, "accountId"),
        );
        const outcomes = (
          await synchronizedSql(database, isolation, [
            participant(requests[0]),
            participant(requests[1], 6),
          ])
        ).map((raw) => outcomeSchema.parse(JSON.parse(raw)));
        expect(outcomes[0]!.status).toBe("committed");
        // The identity guard precedes authorization and may invalidate the older snapshot.
        expect(
          isolation === "READ COMMITTED" ? ["denied"] : ["denied", "stale"],
        ).toContain(outcomes[1]!.status);
        const first = outcomes[0]!;
        if (first.status !== "committed")
          throw new Error("Expected committed synthetic update");
        expect(matchesFlowReceipt(requests[0], first.receipt)).toBe(true);
        expect(await parents(database)).toEqual([
          first.receipt.entities[0]!.entity,
          original[1],
        ]);
        expect(await read(database, stable)).toEqual(before);
        expect(await read(database, state)).toEqual({
          revision: 1,
          receipts: 1,
          changes: 1,
          deliveries: 1,
        });
        const committed = await read(database, snapshot);
        expect(await attempt(database, requests[1], 6)).toEqual({
          status: "denied",
        });
        expect(await read(database, snapshot)).toEqual(committed);
      } finally {
        await database.dispose();
      }
    });

    it("requires fresh review after concurrent deletions conflict and then deletes both exact targets", async () => {
      const database = await initialize();
      try {
        const before = await read(database, stable);
        const reviews = await Promise.all(
          targets.map((target) => review(database, target)),
        );
        expect(reviews.map((value) => value.scopeRevision)).toEqual([0, 0]);
        const requests = reviews.map((value, index) =>
          flowCommandSchema.parse({
            command: "flow.delete",
            requestId: id(8800 + index),
            budgetId: budget,
            flowId: value.flow.id,
            expectedVersion: value.flow.version,
            expectedScopeRevision: value.scopeRevision,
            replacement: null,
          }),
        );
        const outcomes = (
          await synchronizedSql(
            database,
            isolation,
            requests.map((request) => participant(request)),
          )
        ).map((raw) => outcomeSchema.parse(JSON.parse(raw)));
        expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
          "committed",
          isolation === "READ COMMITTED" ? "conflict" : "stale",
        ]);
        const winner = outcomes.findIndex(
          (value) => value.status === "committed",
        );
        const loser = 1 - winner;
        const first = outcomes[winner]!;
        if (first.status !== "committed")
          throw new Error("Expected committed synthetic deletion");
        expect(matchesFlowReceipt(requests[winner], first.receipt)).toBe(true);
        expect((await parents(database)).map((flow) => flow.id)).toEqual([
          targets[loser],
        ]);
        expect(await read(database, state)).toEqual({
          revision: 1,
          receipts: 1,
          changes: 2,
          deliveries: 1,
        });
        const committed = await read(database, snapshot);
        expect(await attempt(database, requests[loser])).toEqual({
          status: "conflict",
        });
        expect(await read(database, snapshot)).toEqual(committed);
        const fresh = await review(database, targets[loser]!);
        expect(fresh.scopeRevision).toBe(1);
        expect(fresh.flow.version).toBe(1);
        expect(fresh.affected.schedules).toBe(1);
        const reconsidered = flowCommandSchema.parse({
          command: "flow.delete",
          requestId: id(8802),
          budgetId: budget,
          flowId: fresh.flow.id,
          expectedVersion: fresh.flow.version,
          expectedScopeRevision: fresh.scopeRevision,
          replacement: null,
        });
        const second = await attempt(database, reconsidered);
        expect(second.status).toBe("committed");
        if (second.status !== "committed")
          throw new Error("Expected freshly reviewed synthetic deletion");
        expect(matchesFlowReceipt(reconsidered, second.receipt)).toBe(true);
        expect(second.receipt.scopeRevision).toBe(2);
        expect(await parents(database)).toEqual([]);
        expect(
          await database.sql(
            `SELECT count(*) FROM public.schedules WHERE id IN (${scheduleIds})`,
          ),
        ).toBe("0");
        expect(await read(database, stable)).toEqual(before);
        expect(await read(database, state)).toEqual({
          revision: 2,
          receipts: 2,
          changes: 4,
          deliveries: 2,
        });
        const complete = await read(database, snapshot);
        expect(await attempt(database, requests[winner])).toEqual(first);
        expect(await attempt(database, reconsidered)).toEqual(second);
        expect(await read(database, snapshot)).toEqual(complete);
      } finally {
        await database.dispose();
      }
    });
  },
);
