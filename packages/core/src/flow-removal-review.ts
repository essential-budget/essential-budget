import type {
  FlowEditorInput,
  FlowEntity,
  FlowScheduleRemovalReview,
} from "./flows.js";
import type { ScheduleDeletionImpact } from "./schedule-deletion.js";

/** Persisted omissions need a current explicit review; anonymous draft children do not. */
export function flowFormRemovedSchedules(
  baseline: Readonly<FlowEntity>,
  input: FlowEditorInput,
) {
  const retained = new Set(input.schedules.map((schedule) => schedule.id));
  return baseline.schedules.filter((schedule) => !retained.has(schedule.id));
}

/** Combine only one coherent, exact review of the complete persisted omission set. */
export function flowFormRemovalReview(
  baseline: Readonly<FlowEntity>,
  input: FlowEditorInput,
  impacts: readonly ScheduleDeletionImpact[],
):
  | { state: "ready"; review: FlowScheduleRemovalReview | null }
  | { state: "changed"; review: null } {
  const removed = flowFormRemovedSchedules(baseline, input);
  if (removed.length === 0) return { state: "ready", review: null };
  if (
    impacts.length !== removed.length ||
    new Set(impacts.map((impact) => impact.scheduleId)).size !== impacts.length
  )
    return { state: "changed", review: null };
  const revision = impacts[0]!.scopeRevision;
  for (const schedule of removed) {
    const impact = impacts.find((value) => value.scheduleId === schedule.id);
    if (
      !impact ||
      impact.budgetId !== baseline.budgetId ||
      impact.flow.budgetId !== baseline.budgetId ||
      impact.flow.id !== baseline.id ||
      impact.flow.version !== baseline.version ||
      impact.scopeRevision !== revision ||
      impact.flow.schedules.find((child) => child.id === schedule.id)
        ?.version !== schedule.version
    )
      return { state: "changed", review: null };
  }
  return {
    state: "ready",
    review: {
      expectedScopeRevision: revision,
      schedules: removed.map((schedule) => ({
        scheduleId: schedule.id,
        expectedVersion: schedule.version,
      })),
    },
  };
}
