import { z } from "zod";
import { historyEntitySchema } from "./history.js";
import {
  countSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

/** Removing a recorded item never requests balance reversal or occurrence reopening. */
export const historyDeletionCommandSchema = z.strictObject({
  command: z.literal("history.delete"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  historyId: uuidSchema,
  expectedVersion: versionSchema.max(Number.MAX_SAFE_INTEGER - 1),
  expectedScopeRevision: countSchema.max(Number.MAX_SAFE_INTEGER - 1),
});
export type HistoryDeletionCommand = z.infer<
  typeof historyDeletionCommandSchema
>;

/** A complete budget invalidation reloads the preserved guards and detached payments. */
export const historyDeletionResultSchema = z.strictObject({
  requestId: uuidSchema,
  scopeRevision: positionSchema,
  entities: z.array(z.never()).length(0),
  deleted: z.tuple([
    z.strictObject({
      kind: z.literal("history"),
      id: uuidSchema,
      budgetId: uuidSchema,
      version: versionSchema,
    }),
  ]),
});
export type HistoryDeletionResult = z.infer<typeof historyDeletionResultSchema>;

/** Current authority, hidden receipt links and stored payment state remain SQL enforced. */
export const historyDeletionIntentSchema = historyDeletionCommandSchema
  .extend({
    baseline: z.strictObject({
      history: historyEntitySchema,
      transactions: z.array(transactionEntitySchema),
    }),
  })
  .refine((intent) => {
    const { history, transactions } = intent.baseline;
    const ids = new Set(transactions.map((row) => row.id));
    return (
      history.id === intent.historyId &&
      history.budgetId === intent.budgetId &&
      history.version === intent.expectedVersion &&
      ids.size === transactions.length &&
      history.transactionIds.length === transactions.length &&
      history.transactionIds.every((id) => ids.has(id)) &&
      transactions.every(
        (row) =>
          row.budgetId === intent.budgetId &&
          row.historyId === history.id &&
          row.flowId === history.flowId &&
          row.scheduleId === history.scheduleId &&
          row.position === history.position &&
          row.version < Number.MAX_SAFE_INTEGER &&
          row.source === "manual" &&
          row.sourceIdentity === null &&
          row.receiptId === null &&
          row.balanceState === "applied",
      )
    );
  });
export type HistoryDeletionIntent = z.infer<typeof historyDeletionIntentSchema>;

/** Durable original context is retained locally and never sent as client authority. */
export function historyDeletionIntentCommand(
  input: unknown,
): HistoryDeletionCommand {
  const intent = historyDeletionIntentSchema.parse(input);
  return {
    command: intent.command,
    requestId: intent.requestId,
    budgetId: intent.budgetId,
    historyId: intent.historyId,
    expectedVersion: intent.expectedVersion,
    expectedScopeRevision: intent.expectedScopeRevision,
  };
}

export function matchesHistoryDeletionReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const expected = historyDeletionCommandSchema.safeParse(commandInput);
  const actual = historyDeletionResultSchema.safeParse(resultInput);
  if (!expected.success || !actual.success) return false;
  const command = expected.data;
  const result = actual.data;
  const removed = result.deleted[0];
  return (
    result.requestId === command.requestId &&
    result.scopeRevision === command.expectedScopeRevision + 1 &&
    removed.id === command.historyId &&
    removed.budgetId === command.budgetId &&
    removed.version === command.expectedVersion + 1
  );
}
