import {
  flowAccountReplacementIntentSchema,
  matchesFlowAccountReplacementIntent,
} from "./flow-account-replacement-intent.js";
import { flowAccountReplacementResultSchema } from "./flow-account-replacement.js";
import { z } from "zod";
import {
  flowCategoryReplacementIntentSchema,
  flowCategoryReplacementResultSchema,
  matchesFlowCategoryReplacementIntent,
} from "./flow-category-replacement.js";
import {
  occurrenceMutationIntentSchema,
  matchesOccurrenceIntent,
} from "./occurrence-intent.js";
import { occurrenceMutationResultSchema } from "./occurrence-changes.js";
import {
  resolutionMutationIntentSchema,
  matchesResolutionIntent,
} from "./resolution-intent.js";
import { resolutionMutationResultSchema } from "./resolutions.js";
import {
  transactionMutationIntentSchema,
  matchesTransactionIntent,
} from "./transaction-intent.js";
import { transactionMutationResultSchema } from "./transactions.js";
import {
  occurrenceSaveIntentSchema,
  matchesOccurrenceSaveIntent,
} from "./occurrence-save-intent.js";
import { occurrenceSaveResultSchema } from "./occurrence-save.js";
import {
  occurrenceMoveIntentSchema,
  matchesOccurrenceMoveIntent,
} from "./occurrence-move-intent.js";
import { occurrenceMoveResultSchema } from "./occurrence-move.js";
import {
  occurrenceBatchIntentSchema,
  matchesOccurrenceBatchIntent,
} from "./occurrence-batch-intent.js";
import { occurrenceBatchResultSchema } from "./occurrence-batch.js";
import {
  historyDeletionIntentSchema,
  historyDeletionResultSchema,
  historyDeletionIntentCommand,
  matchesHistoryDeletionReceipt,
} from "./history-deletion.js";

/** One scoped financial owner accepts supported command families without changing old journals. */
export const occurrenceWriteIntentSchema = z.union([
  occurrenceMutationIntentSchema,
  resolutionMutationIntentSchema,
  transactionMutationIntentSchema,
  occurrenceSaveIntentSchema,
  occurrenceMoveIntentSchema,
  occurrenceBatchIntentSchema,
  historyDeletionIntentSchema,
  flowCategoryReplacementIntentSchema,
  flowAccountReplacementIntentSchema,
]);
export const occurrenceWriteResultSchema = z.union([
  occurrenceMutationResultSchema,
  resolutionMutationResultSchema,
  transactionMutationResultSchema,
  occurrenceSaveResultSchema,
  occurrenceMoveResultSchema,
  occurrenceBatchResultSchema,
  historyDeletionResultSchema,
  flowCategoryReplacementResultSchema,
  flowAccountReplacementResultSchema,
]);
export type OccurrenceWriteIntent = z.infer<typeof occurrenceWriteIntentSchema>;
export type OccurrenceWriteResult = z.infer<typeof occurrenceWriteResultSchema>;

export function matchesOccurrenceWrite(intentInput: unknown, result: unknown) {
  const intent = occurrenceWriteIntentSchema.safeParse(intentInput);
  if (!intent.success) return false;
  if (intent.data.command === "flow.replaceAccount")
    return matchesFlowAccountReplacementIntent(intent.data, result);
  if (intent.data.command === "flow.replaceCategory")
    return matchesFlowCategoryReplacementIntent(intent.data, result);
  if (intent.data.command === "history.delete")
    return matchesHistoryDeletionReceipt(
      historyDeletionIntentCommand(intent.data),
      result,
    );
  if (intent.data.command === "occurrence.batchUpdate")
    return matchesOccurrenceBatchIntent(intent.data, result);
  if (intent.data.command === "occurrence.move")
    return matchesOccurrenceMoveIntent(intent.data, result);
  if (intent.data.command === "occurrence.save")
    return matchesOccurrenceSaveIntent(intent.data, result);
  if (
    intent.data.command === "transaction.create" ||
    intent.data.command === "transaction.update" ||
    intent.data.command === "transaction.delete"
  )
    return matchesTransactionIntent(intent.data, result);
  return intent.data.command === "occurrence.update" ||
    intent.data.command === "occurrence.reset"
    ? matchesOccurrenceIntent(intent.data, result)
    : matchesResolutionIntent(intent.data, result);
}
