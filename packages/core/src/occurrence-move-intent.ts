import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { flowContentWithoutVersion, flowEntitySchema } from "./flows.js";
import { occurrenceChangeEntitySchema } from "./occurrence-changes.js";
import { matchesOccurrenceOverrides } from "./occurrence-receipt.js";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
  type OccurrenceMoveCommand,
} from "./occurrence-move.js";
import { matchesOccurrenceMoveReceipt } from "./occurrence-move-receipt.js";
import { countSchema, DomainError } from "./primitives.js";
import { plannerMoveContextSchema } from "./planner-move-target.js";

const key = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;
const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const baselineSchema = z.strictObject({
  scopeRevision: countSchema,
  flows: z.array(flowEntitySchema),
  changes: z.array(occurrenceChangeEntitySchema),
});

/** Only exact affected originals travel in recovery storage; none enters the RPC. */
export const occurrenceMoveIntentSchema = occurrenceMoveCommandSchema
  .safeExtend({
    baseline: baselineSchema,
    planner: plannerMoveContextSchema.optional(),
  })
  .refine((intent) => {
    const { baseline, moves } = intent;
    if (
      (intent.planner !== undefined &&
        intent.planner.target.payOnDate !== moves[0]!.payOnDate) ||
      intent.expectedScopeRevision === Number.MAX_SAFE_INTEGER ||
      baseline.scopeRevision !== intent.expectedScopeRevision ||
      !unique(baseline.flows.map((row) => row.id)) ||
      baseline.flows.length !== new Set(moves.map((row) => row.flowId)).size ||
      !unique(baseline.changes.map((row) => row.id)) ||
      !unique(baseline.changes.map(key)) ||
      !baseline.changes.every(
        (row) =>
          row.budgetId === intent.budgetId &&
          !Object.values(row).includes(undefined) &&
          moves.some(
            (move) => move.flowId === row.flowId && key(move) === key(row),
          ),
      )
    )
      return false;
    for (const move of moves) {
      const flow = baseline.flows.find((row) => row.id === move.flowId);
      if (
        move.expectedFlowVersion === Number.MAX_SAFE_INTEGER ||
        move.expectedVersion === Number.MAX_SAFE_INTEGER ||
        flow === undefined ||
        flow.budgetId !== intent.budgetId ||
        flow.version !== move.expectedFlowVersion
      )
        return false;
      const schedule = flow.schedules.find((row) => row.id === move.scheduleId);
      if (
        schedule === undefined ||
        schedule.resolvedPositions.includes(move.position) ||
        schedule.deletedPositions.includes(move.position)
      )
        return false;
      const change = baseline.changes.find((row) => key(row) === key(move));
      if ((change?.version ?? null) !== move.expectedVersion) return false;
    }
    return true;
  });
export type OccurrenceMoveIntent = z.infer<typeof occurrenceMoveIntentSchema>;

/** Pin the command against its complete original read, retaining only affected rows. */
export function occurrenceMoveIntent(
  commandInput: unknown,
  snapshotInput: unknown,
): OccurrenceMoveIntent {
  const command = occurrenceMoveCommandSchema.parse(commandInput);
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  if (snapshot.permission !== "edit" && snapshot.permission !== "owner")
    throw new DomainError("denied");
  if (snapshot.budgetId !== command.budgetId)
    throw new DomainError("invalid_input");
  if (
    snapshot.history.some((row) =>
      command.moves.some((move) => key(move) === key(row)),
    )
  )
    throw new DomainError("invalid_input");
  return occurrenceMoveIntentSchema.parse({
    ...command,
    baseline: {
      scopeRevision: snapshot.scopeRevision,
      flows: snapshot.flows.filter((flow) =>
        command.moves.some((move) => move.flowId === flow.id),
      ),
      changes: snapshot.changes.filter((row) =>
        command.moves.some((move) => key(move) === key(row)),
      ),
    },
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
  if (!parsed.success) return false;
  try {
    const current = occurrenceMoveIntent(
      occurrenceMoveIntentCommand(parsed.data),
      snapshotInput,
    );
    const content = (baseline: OccurrenceMoveIntent["baseline"]) =>
      JSON.stringify({
        ...baseline,
        flows: baseline.flows.toSorted((a, b) =>
          a.id.localeCompare(b.id, "en"),
        ),
        changes: baseline.changes.toSorted((a, b) =>
          a.id.localeCompare(b.id, "en"),
        ),
      });
    return content(current.baseline) === content(parsed.data.baseline);
  } catch {
    return false;
  }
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
  const flows = receipt.entities.filter((row) => row.kind === "flow");
  const changes = receipt.entities.filter(
    (row) => row.kind === "occurrence-change",
  );
  if (
    new Set(flows.map((row) => row.entity.updatedAt)).size !== 1 ||
    !flows.every(
      ({ entity }) =>
        flowContentWithoutVersion(entity) ===
        flowContentWithoutVersion(
          intent.baseline.flows.find((row) => row.id === entity.id)!,
        ),
    )
  )
    return false;
  return intent.moves.every((move) => {
    const flow = flows.find((row) => row.entity.id === move.flowId)!;
    const change = changes.find((row) => key(row.entity) === key(move))!;
    const original =
      intent.baseline.changes.find((row) => key(row) === key(move)) ?? null;
    return (
      (original === null || change.entity.id === original.id) &&
      matchesOccurrenceOverrides(
        {
          payOnDate: { operation: "set", value: move.payOnDate },
          sortOrder: { operation: "set", value: move.sortOrder },
        },
        change.entity,
        original,
      ) &&
      change.entity.createdAt ===
        (original?.createdAt ?? change.entity.updatedAt) &&
      change.entity.updatedAt === flow.entity.updatedAt
    );
  });
}
