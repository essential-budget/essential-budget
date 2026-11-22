import type { z } from "zod";
import {
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
  matchesOccurrenceBatchReceipt,
  type OccurrenceBatchCommand,
} from "./occurrence-batch.js";
import {
  occurrenceGroupOriginalSchema,
  occurrenceGroupOriginal,
  validOccurrenceGroupOriginal,
  matchesOccurrenceGroupOriginal,
  preservesOccurrenceGroupOriginal,
} from "./occurrence-group-original.js";

const group = (command: OccurrenceBatchCommand) => ({
  budgetId: command.budgetId,
  expectedScopeRevision: command.expectedScopeRevision,
  targets: command.changes,
});
/** Pinned originals remain local to recovery storage and never enter the RPC. */
export const occurrenceBatchIntentSchema = occurrenceBatchCommandSchema
  .safeExtend({ baseline: occurrenceGroupOriginalSchema })
  .refine((intent) =>
    validOccurrenceGroupOriginal(group(intent), intent.baseline),
  );
export type OccurrenceBatchIntent = z.infer<typeof occurrenceBatchIntentSchema>;

export function occurrenceBatchIntent(
  commandInput: unknown,
  snapshotInput: unknown,
): OccurrenceBatchIntent {
  const command = occurrenceBatchCommandSchema.parse(commandInput);
  return occurrenceBatchIntentSchema.parse({
    ...command,
    baseline: occurrenceGroupOriginal(group(command), snapshotInput),
  });
}
export function occurrenceBatchIntentCommand(
  input: unknown,
): OccurrenceBatchCommand {
  const intent = occurrenceBatchIntentSchema.parse(input);
  return occurrenceBatchCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(([field]) => field !== "baseline"),
    ),
  );
}
export function matchesOccurrenceBatchOriginal(
  intentInput: unknown,
  snapshotInput: unknown,
): boolean {
  const parsed = occurrenceBatchIntentSchema.safeParse(intentInput);
  return (
    parsed.success &&
    matchesOccurrenceGroupOriginal(
      group(parsed.data),
      parsed.data.baseline,
      snapshotInput,
    )
  );
}
export function matchesOccurrenceBatchIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const parsed = occurrenceBatchIntentSchema.safeParse(intentInput);
  if (!parsed.success) return false;
  const intent = parsed.data;
  if (
    !matchesOccurrenceBatchReceipt(
      occurrenceBatchIntentCommand(intent),
      resultInput,
    )
  )
    return false;
  const receipt = occurrenceBatchResultSchema.parse(resultInput);
  return preservesOccurrenceGroupOriginal(
    intent.baseline,
    intent.changes,
    receipt.entities
      .filter((row) => row.kind === "flow")
      .map((row) => row.entity),
    receipt.entities
      .filter((row) => row.kind === "occurrence-change")
      .map((row) => row.entity),
  );
}
