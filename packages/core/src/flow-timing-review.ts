import { z } from "zod";
import {
  scheduleEditorInputSchema,
  scheduleEntityToProjection,
  type FlowEditorInput,
  type FlowEntity,
  type FlowScheduleTimingReview,
} from "./flows.js";
import { scheduleTimingSchema } from "./schedules.js";
import {
  matchesScheduleTimingImpact,
  type ScheduleTimingImpact,
} from "./schedule-timing-impact.js";
import { flowFormRemovalReview } from "./flow-removal-review.js";
import { flowFormAmountReview } from "./flow-amount-review.js";
import type { ScheduleDeletionImpact } from "./schedule-deletion.js";
import type { FlowFormReviews } from "./flow-form.js";

const timingInputsSchema = z
  .array(scheduleEditorInputSchema.omit({ amount: true }).strip())
  .refine((entries) => {
    const ids = entries.flatMap((entry) =>
      entry.id === undefined ? [] : [entry.id],
    );
    return new Set(ids).size === ids.length;
  });

/** Canonical timing changes require review even when an end extension affects no stored positions. */
export function flowFormTimingTargets(
  baseline: Readonly<FlowEntity>,
  schedules: unknown,
): FlowScheduleTimingReview["schedules"] | null {
  const inputs = timingInputsSchema.parse(schedules);
  const targets: FlowScheduleTimingReview["schedules"] = [];
  for (const proposed of inputs) {
    if (proposed.id === undefined) continue;
    const current = baseline.schedules.find((row) => row.id === proposed.id);
    if (!current) return null;
    const original = scheduleTimingSchema.parse(
      scheduleEntityToProjection(current).timing,
    );
    if (JSON.stringify(original) === JSON.stringify(proposed.timing)) continue;
    targets.push({
      scheduleId: current.id,
      expectedVersion: current.version,
      timing: proposed.timing,
    });
  }
  return targets;
}

/** Accept only the exact current target/proposal set at one root, child and scope revision. */
export function flowFormTimingReview(
  baseline: Readonly<FlowEntity>,
  input: { schedules: unknown },
  impacts: readonly ScheduleTimingImpact[],
):
  | { state: "ready"; review: FlowScheduleTimingReview | null }
  | { state: "changed"; review: null } {
  const targets = flowFormTimingTargets(baseline, input.schedules);
  if (targets === null) return { state: "changed", review: null };
  if (targets.length === 0) return { state: "ready", review: null };
  if (
    targets.length !== impacts.length ||
    new Set(impacts.map((impact) => impact.scheduleId)).size !== impacts.length
  )
    return { state: "changed", review: null };
  const revision = impacts[0]!.scopeRevision;
  for (const target of targets) {
    const impact = impacts.find(
      (value) => value.scheduleId === target.scheduleId,
    );
    if (
      !impact ||
      !matchesScheduleTimingImpact(
        {
          budgetId: baseline.budgetId,
          flowId: baseline.id,
          scheduleId: target.scheduleId,
          timing: target.timing,
        },
        impact,
      ) ||
      impact.flow.version !== baseline.version ||
      impact.scopeRevision !== revision ||
      impact.flow.schedules.find((child) => child.id === target.scheduleId)!
        .version !== target.expectedVersion
    )
      return { state: "changed", review: null };
  }
  return {
    state: "ready",
    review: { expectedScopeRevision: revision, schedules: targets },
  };
}

/** Destructive reviews keep their accepted scope; only amount-only edits use the latest known revision. */
export function flowFormReviewedSchedules(
  baseline: Readonly<FlowEntity>,
  input: FlowEditorInput,
  removals: readonly ScheduleDeletionImpact[],
  timings: readonly ScheduleTimingImpact[],
  latestRevision: number,
):
  | { state: "ready"; reviews: FlowFormReviews }
  | { state: "changed"; reviews: null } {
  const removal = flowFormRemovalReview(baseline, input, removals);
  const timing = flowFormTimingReview(baseline, input, timings);
  if (
    removal.state === "changed" ||
    timing.state === "changed" ||
    (removal.review !== null &&
      timing.review !== null &&
      removal.review.expectedScopeRevision !==
        timing.review.expectedScopeRevision)
  )
    return { state: "changed", reviews: null };
  const amounts = flowFormAmountReview(
    baseline,
    input,
    timing.review?.expectedScopeRevision ??
      removal.review?.expectedScopeRevision ??
      latestRevision,
  );
  return {
    state: "ready",
    reviews: {
      ...(removal.review ? { scheduleRemovals: removal.review } : {}),
      ...(timing.review ? { scheduleTimings: timing.review } : {}),
      ...(amounts ? { scheduleAmounts: amounts } : {}),
    },
  };
}
