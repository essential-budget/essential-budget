import {
  budgetOccurrencesSchema,
  projectBudgetOccurrencePositions,
} from "./budget-occurrences.js";
import {
  occurrencePositionSchema,
  type OccurrencePosition,
} from "./occurrences.js";
import {
  occurrenceMoveIntent,
  occurrenceMoveIntentSchema,
} from "./occurrence-move-intent.js";
import { planPlannerMove } from "./planner-move.js";
import {
  plannerMoveTargetSchema,
  plannerMoveContext,
} from "./planner-move-target.js";
import { plannerOccurrenceId } from "./planner-view.js";
import { schedulePositionsOnDate } from "./schedules.js";
import { scheduleEntityToProjection } from "./flows.js";
import { DomainError, uuidSchema } from "./primitives.js";

/** Reconstruct complete target-day peers from one original read, before any display filtering. */
export function plannerMoveOccurrences(
  snapshotInput: unknown,
  targetInput: unknown,
  locale: string,
) {
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  const target = plannerMoveTargetSchema.parse(targetInput);
  if (snapshot.permission !== "edit" && snapshot.permission !== "owner")
    throw new DomainError("denied");
  const [scheduleId, positionText] = target.eventId.split(":");
  const flow = snapshot.flows.find((row) =>
    row.schedules.some((schedule) => schedule.id === scheduleId),
  );
  if (!flow) throw new DomainError("missing_reference");
  const moving = occurrencePositionSchema.parse({
    flowId: flow.id,
    scheduleId,
    position: Number(positionText),
  });
  if (plannerOccurrenceId(moving) !== target.eventId)
    throw new DomainError("invalid_input");
  const selected = new Map<string, OccurrencePosition>();
  const add = (row: OccurrencePosition) => {
    selected.set(plannerOccurrenceId(row), row);
  };
  add(moving);
  for (const parent of snapshot.flows)
    for (const schedule of parent.schedules)
      for (const position of schedulePositionsOnDate(
        scheduleEntityToProjection(schedule).timing,
        target.payOnDate,
      ))
        add({ flowId: parent.id, scheduleId: schedule.id, position });
  for (const change of snapshot.changes)
    if (change.payOnDate === target.payOnDate)
      add({
        flowId: change.flowId,
        scheduleId: change.scheduleId,
        position: change.position,
      });
  const closed = new Set(snapshot.history.map(plannerOccurrenceId));
  return projectBudgetOccurrencePositions(
    snapshot,
    [...selected.values()].filter(
      (row) => !closed.has(plannerOccurrenceId(row)),
    ),
    locale,
  ).openOccurrences.filter(
    (row) =>
      row.payOnDate === target.payOnDate ||
      plannerOccurrenceId(row) === target.eventId,
  );
}

/** Bind the complete target-day plan to the original read and durable request. */
export function preparePlannerMove(
  snapshotInput: unknown,
  targetInput: unknown,
  requestInput: unknown,
  locale: string,
) {
  const snapshot = budgetOccurrencesSchema.parse(snapshotInput);
  const target = plannerMoveTargetSchema.parse(targetInput);
  const requestId = uuidSchema.parse(requestInput);
  const rows = plannerMoveOccurrences(snapshot, target, locale);
  const moves = planPlannerMove(rows, target);
  if (moves.length === 0) return null;
  const intent = occurrenceMoveIntent(
    {
      command: "occurrence.move",
      requestId,
      budgetId: snapshot.budgetId,
      expectedScopeRevision: snapshot.scopeRevision,
      moves: moves.map((move) => ({
        ...move,
        expectedFlowVersion: snapshot.flows.find(
          (row) => row.id === move.flowId,
        )!.version,
        expectedVersion:
          snapshot.changes.find(
            (row) => plannerOccurrenceId(row) === plannerOccurrenceId(move),
          )?.version ?? null,
      })),
    },
    snapshot,
  );
  return occurrenceMoveIntentSchema.parse({
    ...intent,
    planner: plannerMoveContext(
      target,
      rows.find((row) => plannerOccurrenceId(row) === target.eventId)!,
      target.afterId === null
        ? null
        : rows.find((row) => plannerOccurrenceId(row) === target.afterId)!,
    ),
  });
}
