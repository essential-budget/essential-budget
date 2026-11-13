import { z } from "zod";
import {
  occurrenceChangeEntitySchema,
  occurrenceCommandSchema,
  type OccurrenceCommand,
} from "./occurrence-changes.js";
import { matchesOccurrenceReceipt } from "./occurrence-receipt.js";

/** Internal recovery data travels with the original command, never with its RPC payload. */
export const occurrenceMutationIntentSchema = z
  .discriminatedUnion("command", [
    occurrenceCommandSchema.options[0].extend({
      baseline: occurrenceChangeEntitySchema.nullable(),
    }),
    occurrenceCommandSchema.options[1].extend({
      baseline: occurrenceChangeEntitySchema,
    }),
  ])
  .refine((intent) => {
    const previous = intent.baseline;
    return (
      intent.expectedFlowVersion < Number.MAX_SAFE_INTEGER &&
      intent.expectedVersion !== Number.MAX_SAFE_INTEGER &&
      (previous?.version ?? null) === intent.expectedVersion &&
      (previous === null ||
        (!Object.values(previous).includes(undefined) &&
          previous.budgetId === intent.budgetId &&
          previous.flowId === intent.flowId &&
          previous.scheduleId === intent.scheduleId &&
          previous.position === intent.position))
    );
  });
export type OccurrenceMutationIntent = z.infer<
  typeof occurrenceMutationIntentSchema
>;

export function occurrenceMutationIntent(
  command: unknown,
  baseline: unknown,
): OccurrenceMutationIntent {
  return occurrenceMutationIntentSchema.parse({
    ...occurrenceCommandSchema.parse(command),
    baseline,
  });
}

/** Re-validate the exact public command after removing private recovery context. */
export function occurrenceIntentCommand(input: unknown): OccurrenceCommand {
  const intent = occurrenceMutationIntentSchema.parse(input);
  return occurrenceCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(([key]) => key !== "baseline"),
    ),
  );
}

export function matchesOccurrenceIntent(
  intentInput: unknown,
  result: unknown,
): boolean {
  const intent = occurrenceMutationIntentSchema.safeParse(intentInput);
  return (
    intent.success &&
    matchesOccurrenceReceipt(
      occurrenceIntentCommand(intent.data),
      result,
      intent.data.baseline,
    )
  );
}

type BudgetWriteScope = { budgetId: string; expectedScopeRevision: number };
/** Every complete-revision command serializes all writes in its budget. */
export function occurrenceMutationResource(
  intent: Pick<OccurrenceMutationIntent, "flowId"> | BudgetWriteScope,
): string {
  return "expectedScopeRevision" in intent
    ? `budget:${intent.budgetId}`
    : intent.flowId;
}
export function occurrenceMutationsOverlap(
  first:
    Pick<OccurrenceMutationIntent, "budgetId" | "flowId"> | BudgetWriteScope,
  second:
    Pick<OccurrenceMutationIntent, "budgetId" | "flowId"> | BudgetWriteScope,
): boolean {
  return (
    first.budgetId === second.budgetId &&
    ("expectedScopeRevision" in first ||
      "expectedScopeRevision" in second ||
      first.flowId === second.flowId)
  );
}
