import {
  budgetOccurrencesSchema,
  projectBudgetOccurrencePositions,
} from "./budget-occurrences.js";
import { dateRangeSchema } from "./dates.js";
import { scheduleEntityToProjection } from "./flows.js";
import { schedulePositionsInRange } from "./schedules.js";
import type { OccurrencePosition } from "./occurrences.js";

const key = (row: Pick<OccurrencePosition, "scheduleId" | "position">) =>
  `${row.scheduleId}:${row.position}`;

/** A payment-date report slice, never an authoritative complete budget read. */
export function projectBudgetReportOccurrences(
  input: unknown,
  rangeInput: unknown,
  locale: string,
) {
  const snapshot = budgetOccurrencesSchema.parse(input);
  const range = dateRangeSchema.parse(rangeInput);
  const includes = (date: string) => date >= range.start && date <= range.end;
  const selected = new Map<string, OccurrencePosition>();
  for (const flow of snapshot.flows)
    for (const schedule of flow.schedules)
      for (const position of schedulePositionsInRange(
        scheduleEntityToProjection(schedule).timing,
        range,
      )) {
        const row = { flowId: flow.id, scheduleId: schedule.id, position };
        selected.set(key(row), row);
      }
  // Original due dates can be outside the requested payment-date range.
  for (const change of snapshot.changes)
    if (change.payOnDate !== undefined && includes(change.payOnDate))
      selected.set(key(change), {
        flowId: change.flowId,
        scheduleId: change.scheduleId,
        position: change.position,
      });
  const closed = new Set(snapshot.history.map(key));
  const projection = projectBudgetOccurrencePositions(
    snapshot,
    [...selected.values()].filter((row) => !closed.has(key(row))),
    locale,
  );
  return {
    budgetId: snapshot.budgetId,
    scopeRevision: snapshot.scopeRevision,
    range,
    openOccurrences: projection.openOccurrences.filter((row) =>
      includes(row.payOnDate),
    ),
    history: projection.history.filter((row) => includes(row.payOnDate)),
  };
}
export type BudgetReportOccurrences = ReturnType<
  typeof projectBudgetReportOccurrences
>;
