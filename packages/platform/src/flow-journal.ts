import {
  flowCommandSchema,
  type preferenceKey,
  type FlowCommand,
} from "@essential-budget/core";
import { createBrowserFinancialJournal } from "./financial-journal.js";

export interface FlowMutationJournal {
  read(): FlowCommand[];
  put(command: FlowCommand): void;
  remove(requestId: string): void;
}

/** Atomic per-request records isolate each instance, user and budget across tabs. */
export function createBrowserFlowJournal(
  storage: Storage,
  scope: Parameters<typeof preferenceKey>[0],
  target: string,
): FlowMutationJournal {
  return createBrowserFinancialJournal({
    storage,
    scope,
    budgetId: target,
    kind: "flow",
    schema: flowCommandSchema,
  });
}
