import type { z } from "zod";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
  type OccurrenceMoveCommand,
} from "./occurrence-move.js";
import { matchesOccurrenceMoveReceipt } from "./occurrence-move-receipt.js";
import { plannerMoveContextSchema } from "./planner-move-target.js";
import {
  occurrenceGroupOriginalSchema,
  occurrenceGroupOriginal,
  validOccurrenceGroupOriginal,
  matchesOccurrenceGroupOriginal,
  preservesOccurrenceGroupOriginal,
} from "./occurrence-group-original.js";

const group = (command: OccurrenceMoveCommand) => ({
  budgetId: command.budgetId,
  expectedScopeRevision: command.expectedScopeRevision,
  targets: command.moves,
});
/** Only exact affected originals travel in recovery storage; none enters the RPC. */
export const occurrenceMoveIntentSchema = occurrenceMoveCommandSchema
  .safeExtend({
    baseline: occurrenceGroupOriginalSchema,
    planner: plannerMoveContextSchema.optional(),
  })
  .refine(
    (intent) =>
      (intent.planner === undefined ||
        intent.planner.target.payOnDate === intent.moves[0]!.payOnDate) &&
      validOccurrenceGroupOriginal(group(intent), intent.baseline),
  );
export type OccurrenceMoveIntent = z.infer<typeof occurrenceMoveIntentSchema>;

/** Pin the command against its complete original read, retaining only affected rows. */
export function occurrenceMoveIntent(
  commandInput: unknown,
  snapshotInput: unknown,
): OccurrenceMoveIntent {
  const command = occurrenceMoveCommandSchema.parse(commandInput);
  return occurrenceMoveIntentSchema.parse({
    ...command,
    baseline: occurrenceGroupOriginal(group(command), snapshotInput),
  });
}
export function occurrenceMoveIntentCommand(
  input: unknown,
): OccurrenceMoveCommand {
  const intent = occurrenceMoveIntentSchema.parse(input);
  return occurrenceMoveCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(
        ([field]) => field !== "baseline" && field !== "planner",
      ),
    ),
  );
}
/** Optimistic visibility requires every original affected row and the same complete scope. */
export function matchesOccurrenceMoveOriginal(
  intentInput: unknown,
  snapshotInput: unknown,
): boolean {
  const parsed = occurrenceMoveIntentSchema.safeParse(intentInput);
  return (
    parsed.success &&
    matchesOccurrenceGroupOriginal(
      group(parsed.data),
      parsed.data.baseline,
      snapshotInput,
    )
  );
}
/** Match stable original IDs, unchanged parent definitions and every unrelated override. */
export function matchesOccurrenceMoveIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const parsed = occurrenceMoveIntentSchema.safeParse(intentInput);
  if (!parsed.success) return false;
  const intent = parsed.data;
  if (
    !matchesOccurrenceMoveReceipt(
      occurrenceMoveIntentCommand(intent),
      resultInput,
    )
  )
    return false;
  const receipt = occurrenceMoveResultSchema.parse(resultInput);
  return preservesOccurrenceGroupOriginal(
    intent.baseline,
    intent.moves.map((move) => ({
      flowId: move.flowId,
      scheduleId: move.scheduleId,
      position: move.position,
      patch: {
        payOnDate: { operation: "set", value: move.payOnDate },
        sortOrder: { operation: "set", value: move.sortOrder },
      },
    })),
    receipt.entities
      .filter((row) => row.kind === "flow")
      .map((row) => row.entity),
    receipt.entities
      .filter((row) => row.kind === "occurrence-change")
      .map((row) => row.entity),
  );
}
