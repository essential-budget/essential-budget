import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  accountCommandSchema,
  budgetCommandSchema,
  categoryCommandSchema,
  flowCommandSchema,
  occurrenceCommandSchema,
  resolutionCommandSchema,
  transactionCommandSchema,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { DataAdapter } from "../src/data-adapter.js";

/** Synthetic behavioral scenario for real adapters, never imported by product code. */
export async function dataConformance(
  adapter: DataAdapter,
  session: SessionContext,
) {
  const createBudget = budgetCommandSchema.parse({
    command: "budget.create",
    requestId: randomUUID(),
    input: { name: " Synthetic adapter budget ", currency: "BHD" },
  });
  assert.equal(createBudget.command, "budget.create");
  const created = await adapter.mutateBudget(session, createBudget);
  const budget = created.entities[0]?.entity;
  assert(budget);
  assert.equal(budget.name, "Synthetic adapter budget");
  assert.equal(budget.currency, "BHD");
  assert.equal(budget.version, 1);
  assert.deepEqual(await adapter.mutateBudget(session, createBudget), created);
  const mismatch = {
    ...createBudget,
    input: { ...createBudget.input, name: "Synthetic changed request" },
  };
  await assert.rejects(
    adapter.mutateBudget(session, mismatch),
    platformError("duplicate_request_mismatch", createBudget.requestId),
  );
  const budgetId = budget.id;
  const accountResult = await adapter.mutateAccount(
    session,
    accountCommandSchema.parse({
      command: "account.create",
      requestId: randomUUID(),
      budgetId,
      input: { name: "Synthetic checking", balance: 1000 },
    }),
  );
  const account = accountResult.entities[0]?.entity;
  assert(account);
  assert.equal(account.balance, 1000);
  const categoryResult = await adapter.mutateCategory(
    session,
    categoryCommandSchema.parse({
      command: "category.create",
      requestId: randomUUID(),
      budgetId,
      input: { name: "Synthetic expense", type: "expense" },
    }),
  );
  const category = categoryResult.entities[0]?.entity;
  assert(category);
  const flowResult = await adapter.mutateFlow(
    session,
    flowCommandSchema.parse({
      command: "flow.create",
      requestId: randomUUID(),
      budgetId,
      input: {
        name: "Synthetic flow",
        accountId: account.id,
        categoryId: category.id,
        schedules: [
          {
            amount: 125,
            timing: {
              kind: "one-time",
              oneTimeDate: "2024-02-29",
              endDate: null,
              startingPosition: 1,
            },
          },
        ],
      },
    }),
  );
  const flow = flowResult.entities[0]?.entity;
  assert(flow);
  const schedule = flow.schedules[0];
  assert(schedule);
  assert.equal(schedule.oneTimeDate, "2024-02-29");
  assert.equal(schedule.amount, 125);
  const target = {
    budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
  };
  const occurrence = await adapter.mutateOccurrence(
    session,
    occurrenceCommandSchema.parse({
      ...target,
      command: "occurrence.update",
      requestId: randomUUID(),
      expectedFlowVersion: 1,
      expectedVersion: null,
      patch: { description: { operation: "set", value: "Synthetic override" } },
    }),
  );
  assert.equal(
    occurrence.entities.find((entry) => entry.kind === "flow")?.entity.version,
    2,
  );
  assert.equal(
    occurrence.entities.find((entry) => entry.kind === "occurrence-change")
      ?.entity.description,
    "Synthetic override",
  );
  const paymentRequest = transactionCommandSchema.parse({
    ...target,
    command: "transaction.create",
    requestId: randomUUID(),
    expectedFlowVersion: 2,
    input: { amount: 75, date: "2024-02-29" },
  });
  const payment = await adapter.mutateTransaction(session, paymentRequest);
  const transaction = payment.entities.find(
    (entry) => entry.kind === "transaction",
  )?.entity;
  assert(transaction);
  assert.equal(transaction.amount, 75);
  assert.equal(transaction.date, "2024-02-29");
  assert.equal(transaction.balanceState, "applied");
  assert.equal(
    payment.entities.find((entry) => entry.kind === "account")?.entity.balance,
    925,
  );
  assert.equal(
    payment.entities.find((entry) => entry.kind === "flow")?.entity.version,
    3,
  );
  assert.deepEqual(
    await adapter.mutateTransaction(session, paymentRequest),
    payment,
  );
  const stale = { ...paymentRequest, requestId: randomUUID() };
  await assert.rejects(
    adapter.mutateTransaction(session, stale),
    platformError("version_conflict", stale.requestId),
  );
  const resolutionRequest = resolutionCommandSchema.parse({
    ...target,
    command: "occurrence.resolve",
    requestId: randomUUID(),
    expectedFlowVersion: 3,
    paidDate: "2024-02-29",
  });
  const resolution = await adapter.mutateResolution(session, resolutionRequest);
  const history = resolution.entities.find(
    (entry) => entry.kind === "history",
  )?.entity;
  assert(history);
  assert.equal(history.amount, -75);
  assert.equal(history.budgetedAmount, 125);
  assert.equal(history.dueDate, "2024-02-29");
  assert.equal(history.description, "Synthetic override");
  assert.deepEqual(history.transactionIds, [transaction.id]);
  assert.equal(
    resolution.entities.find((entry) => entry.kind === "flow")?.entity.version,
    4,
  );
  assert(!resolution.entities.some((entry) => entry.kind === "account"));
  assert.deepEqual(
    await adapter.mutateResolution(session, resolutionRequest),
    resolution,
  );
  const restored = await adapter.mutateResolution(
    session,
    resolutionCommandSchema.parse({
      ...target,
      command: "occurrence.unresolve",
      requestId: randomUUID(),
      expectedFlowVersion: 4,
      historyId: history.id,
      expectedVersion: 1,
      reverseBalance: true,
    }),
  );
  const restoredPayment = restored.entities.find(
    (entry) => entry.kind === "transaction",
  )?.entity;
  assert(restoredPayment);
  assert.equal(restoredPayment.historyId, null);
  assert.equal(restoredPayment.version, 3);
  assert(!restored.entities.some((entry) => entry.kind === "account"));
  const removed = await adapter.mutateTransaction(
    session,
    transactionCommandSchema.parse({
      ...target,
      command: "transaction.delete",
      requestId: randomUUID(),
      expectedFlowVersion: 5,
      transactionId: transaction.id,
      expectedVersion: 3,
    }),
  );
  assert.equal(
    removed.entities.find((entry) => entry.kind === "account")?.entity.balance,
    1000,
  );
  assert.equal(
    removed.entities.find((entry) => entry.kind === "flow")?.entity.version,
    6,
  );
  assert.deepEqual(removed.deleted, [
    { kind: "transaction", id: transaction.id, version: 4 },
  ]);
  return {
    budgetId,
    accountId: account.id,
    flowId: flow.id,
    mutationFamilies: 7,
    idempotentReplays: 3,
    exactErrors: 2,
    finalBalance: 1000,
  };
}
