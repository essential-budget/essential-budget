import {
  occurrenceMutationIntentSchema,
  type OccurrenceMutationIntent,
  type preferenceKey,
} from "@essential-budget/core";
import { createBrowserFinancialJournal } from "./financial-journal.js";

export interface OccurrenceMutationJournal {
  read(): OccurrenceMutationIntent[];
  put(intent: OccurrenceMutationIntent): void;
  remove(requestId: string): void;
}

export function createBrowserOccurrenceJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
  budgetId: string,
): OccurrenceMutationJournal {
  return createBrowserFinancialJournal({
    storage,
    scope,
    budgetId,
    kind: "occurrence",
    schema: occurrenceMutationIntentSchema,
  });
}
