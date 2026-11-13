import { useCallback, useState } from "react";
import {
  historyUndoIntent,
  type HistoryUndoContext,
  type BudgetOccurrenceCollection,
} from "@essential-budget/platform";
import { useHistoryMutation } from "./useHistoryMutation.js";

/** Undo retains its explicit balance choice with the shared original-intent owner. */
export function useHistoryUndo(input: {
  store: BudgetOccurrenceCollection;
  context: HistoryUndoContext;
  readCurrent(signal: AbortSignal): Promise<HistoryUndoContext>;
  onClose(): void;
  onCommitted(): void;
}) {
  const [reverseBalance, setReverseBalance] = useState(
    input.context.allowsBalanceReversal,
  );
  const prepare = useCallback(
    (requestId: string, context: HistoryUndoContext) =>
      historyUndoIntent(requestId, context, reverseBalance),
    [reverseBalance],
  );
  const mutation = useHistoryMutation({
    ...input,
    prepare,
    actionLabel: "historyUndo",
    reviewLabel: "historyUndoReview",
  });
  return { ...mutation, reverseBalance, setReverseBalance };
}
