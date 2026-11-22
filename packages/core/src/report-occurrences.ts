import {
  budgetOccurrencesSchema,
  budgetOccurrenceProjectionInput,
} from "./budget-occurrences.js";
import { dateRangeSchema } from "./dates.js";
import { schedulePositionsInRange } from "./schedules.js";
import {
  selectedFlowCalculationSchema,
  type OccurrencePosition,
} from "./occurrences.js";
import {
  occurrenceProjectionInputSchema,
  projectSelectedFlowOccurrences,
} from "./occurrence-projection.js";

// Drop only the already-validated legacy window fields when selecting exact ordinals.
const reportCurrentSchema = selectedFlowCalculationSchema
  .omit({ positions: true })
  .strip();

const key = (row: Pick<OccurrencePosition, "scheduleId" | "position">) =>
  `${row.scheduleId}:${row.position}`;

/** Select payment-date reports from shared calculation inputs, including calculation-only drafts. */
export function projectReportOccurrences(input: unknown, rangeInput: unknown) {
  const calculation = occurrenceProjectionInputSchema.parse(input);
  const range = dateRangeSchema.parse(rangeInput);
  const includes = (date: string) => date >= range.start && date <= range.end;
  const selected = new Map<string, OccurrencePosition>();
  for (const flow of calculation.current.flows)
    for (const schedule of flow.schedules)
      for (const position of schedulePositionsInRange(schedule.timing, range)) {
        const row = { flowId: flow.id, scheduleId: schedule.id, position };
        selected.set(key(row), row);
      }
  // Original due dates can be outside the requested payment-date range.
  for (const change of calculation.current.changes)
    if (change.payOnDate !== undefined && includes(change.payOnDate))
      selected.set(key(change), {
        flowId: change.flowId,
        scheduleId: change.scheduleId,
        position: change.position,
      });
  const closed = new Set(calculation.history.map(key));
  const projection = projectSelectedFlowOccurrences({
    budgetId: calculation.budgetId,
    history: calculation.history,
    current: {
      ...reportCurrentSchema.parse(calculation.current),
      positions: [...selected.values()].filter((row) => !closed.has(key(row))),
    },
  });
  return {
    range,
    openOccurrences: projection.openOccurrences.filter((row) =>
      includes(row.payOnDate),
    ),
    history: projection.history.filter((row) => includes(row.payOnDate)),
  };
}
/** A complete-read report slice, never an authoritative complete budget read. */
export function projectBudgetReportOccurrences(
  input: unknown,
  rangeInput: unknown,
  locale: string,
) {
  const snapshot = budgetOccurrencesSchema.parse(input);
  const range = dateRangeSchema.parse(rangeInput);
  return {
    budgetId: snapshot.budgetId,
    scopeRevision: snapshot.scopeRevision,
    ...projectReportOccurrences(
      budgetOccurrenceProjectionInput(snapshot, {
        from: range.start,
        until: range.end,
        locale,
      }),
      range,
    ),
  };
}
export type BudgetReportOccurrences = ReturnType<
  typeof projectBudgetReportOccurrences
>;
