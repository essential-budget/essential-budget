import {
  flowEditorInputSchema,
  flowScheduleAmountReviewSchema,
  type FlowEditorInput,
  type FlowEntity,
  type FlowScheduleAmountReview,
} from "./flows.js";
import { DomainError } from "./primitives.js";

/** Bind changed persisted amounts to the selected aggregate and coherent scope. */
export function flowFormAmountReview(
  baseline: Readonly<FlowEntity>,
  input: FlowEditorInput,
  scopeRevision: number,
): FlowScheduleAmountReview | null {
  const schedules: FlowScheduleAmountReview["schedules"] = [];
  for (const proposed of flowEditorInputSchema.parse(input).schedules) {
    if (proposed.id === undefined) continue;
    const current = baseline.schedules.find((row) => row.id === proposed.id);
    if (!current) throw new DomainError("version_conflict");
    if (current.amount === proposed.amount) continue;
    schedules.push({
      scheduleId: current.id,
      expectedVersion: current.version,
      amount: proposed.amount,
    });
  }
  return schedules.length === 0
    ? null
    : flowScheduleAmountReviewSchema.parse({
        expectedScopeRevision: scopeRevision,
        schedules,
      });
}
