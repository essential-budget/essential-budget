import {
  budgetOccurrencesSchema,
  historyEntitySchema,
  resolutionMutationIntent,
  resolutionMutationResultSchema,
  occurrenceMutationIntent,
  scheduleEntityToProjection,
  transactionEntitySchema,
} from "@essential-budget/core";
import { populatedOccurrenceSnapshot } from "./budget-occurrence-fixture.js";

export const resolutionId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function resolutionOwnerFixture() {
  const initial = populatedOccurrenceSnapshot();
  const flow = initial.flows[0]!;
  const schedule = flow.schedules[0]!;
  const account = initial.accounts[0]!;
  const category = initial.categories[0]!;
  const original = transactionEntitySchema.parse({
    id: resolutionId(80),
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
    date: "2026-01-01",
    amount: 25,
    description: null,
    source: "manual",
    sourceIdentity: null,
    receiptId: null,
    historyId: null,
    balanceState: "applied",
    createdAt: flow.createdAt,
    updatedAt: flow.updatedAt,
    version: 1,
  });
  initial.openTransactions = [
    { ...original, flowId: flow.id, historyId: null },
  ];
  const history = historyEntitySchema.parse({
    id: resolutionId(90),
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
    status: "resolved",
    dueDate: "2026-01-01",
    payOnDate: "2026-01-01",
    paidDate: "2026-01-01",
    name: initial.changes[0]!.name,
    description: null,
    amount: -25,
    budgetedAmount: 100,
    accountId: account.id,
    categoryId: category.id,
    transferToAccountId: null,
    accountSnapshot: {
      id: account.id,
      name: account.name,
      type: account.type,
      iconName: account.iconName,
    },
    categorySnapshot: {
      id: category.id,
      name: category.name,
      type: category.type,
      iconName: category.iconName,
      parent: null,
      paletteIndex: null,
    },
    transferSnapshot: null,
    scheduleSnapshot: {
      id: schedule.id,
      flowId: flow.id,
      amount: schedule.amount,
      timing: scheduleEntityToProjection(schedule).timing,
    },
    changeId: initial.changes[0]!.id,
    trackActuals: false,
    transactionIds: [original.id],
    createdAt: flow.createdAt,
    updatedAt: flow.updatedAt,
    version: 1,
  });
  const archivedPayment = { ...original, historyId: history.id, version: 2 };
  const restoredPayment = {
    ...original,
    flowId: flow.id,
    historyId: null,
    version: 3,
  };
  const closedFlow = {
    ...flow,
    version: 2,
    schedules: [{ ...schedule, version: 2, resolvedPositions: [1] }],
  };
  const reopenedFlow = {
    ...flow,
    version: 3,
    schedules: [{ ...schedule, version: 3 }],
  };
  const target = {
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: schedule.id,
    position: 1,
  };
  const intent = resolutionMutationIntent(
    {
      ...target,
      command: "occurrence.resolve",
      requestId: resolutionId(91),
      expectedFlowVersion: 1,
      paidDate: "2026-01-01",
    },
    { history: null, transactions: [original] },
  );
  const undo = resolutionMutationIntent(
    {
      ...target,
      command: "occurrence.unresolve",
      requestId: resolutionId(92),
      expectedFlowVersion: 2,
      historyId: history.id,
      expectedVersion: 1,
      reverseBalance: true,
    },
    { history, transactions: [archivedPayment] },
  );
  if (
    intent.command !== "occurrence.resolve" ||
    undo.command !== "occurrence.unresolve"
  )
    throw new Error("Synthetic resolution fixture discriminant");
  const receipt = resolutionMutationResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 5,
    deleted: [],
    entities: [
      { kind: "flow", entity: closedFlow },
      { kind: "history", entity: history },
      { kind: "transaction", entity: archivedPayment },
    ],
  });
  const undoReceipt = resolutionMutationResultSchema.parse({
    requestId: undo.requestId,
    scopeRevision: 6,
    deleted: [{ kind: "history", id: history.id, version: 2 }],
    entities: [
      { kind: "flow", entity: reopenedFlow },
      { kind: "transaction", entity: restoredPayment },
    ],
  });
  const closed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [closedFlow],
    history: [history],
    openTransactions: [],
  });
  const reopened = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 6,
    flows: [reopenedFlow],
    openTransactions: [restoredPayment],
  });
  const edit = occurrenceMutationIntent(
    {
      ...target,
      command: "occurrence.update",
      requestId: resolutionId(93),
      expectedFlowVersion: 1,
      expectedVersion: 1,
      patch: { name: { operation: "set", value: "Changed" } },
    },
    initial.changes[0],
  );
  return {
    initial,
    closed,
    reopened,
    intent,
    undo,
    receipt,
    undoReceipt,
    edit,
  };
}
