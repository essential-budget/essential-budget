import {
  occurrenceWriteIntentSchema,
  type OccurrenceWriteIntent,
  type preferenceKey,
} from "@essential-budget/core";
import { createBrowserFinancialJournal } from "./financial-journal.js";

export interface OccurrenceMutationJournal {
  read(): OccurrenceWriteIntent[];
  put(intent: OccurrenceWriteIntent): void;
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
    schema: occurrenceWriteIntentSchema,
  });
}
