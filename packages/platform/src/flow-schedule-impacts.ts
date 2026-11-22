import {
  platformError,
  type FlowEntity,
  type FlowScheduleTimingReview,
  type ScheduleDeletionImpact,
  type ScheduleTimingImpact,
  type SessionContext,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import { refreshFinancialCollections } from "./financial-refresh.js";

/** Share the admission bound across removal and timing reads; retry only transient failures once. */
export async function readFlowScheduleImpacts(
  data: Pick<
    DataAdapter,
    "readScheduleDeletionImpact" | "readScheduleTimingImpact"
  >,
  context: SessionContext,
  flow: Pick<FlowEntity, "budgetId" | "id">,
  targets: {
    removals: readonly { id: string }[];
    timings: FlowScheduleTimingReview["schedules"];
  },
  signal: AbortSignal,
): Promise<{
  removals: ScheduleDeletionImpact[];
  timings: ScheduleTimingImpact[];
}> {
  const removals: ScheduleDeletionImpact[] = [];
  const timings: ScheduleTimingImpact[] = [];
  const reads = [
    ...targets.removals.map((schedule, index) => ({
      async refresh() {
        const impact = await data.readScheduleDeletionImpact(
          context,
          {
            budgetId: flow.budgetId,
            flowId: flow.id,
            scheduleId: schedule.id,
          },
          { signal },
        );
        if (signal.aborted) throw platformError("cancelled");
        removals[index] = impact;
      },
    })),
    ...targets.timings.map((target, index) => ({
      async refresh() {
        const impact = await data.readScheduleTimingImpact(
          context,
          {
            budgetId: flow.budgetId,
            flowId: flow.id,
            scheduleId: target.scheduleId,
            timing: target.timing,
          },
          { signal },
        );
        if (signal.aborted) throw platformError("cancelled");
        timings[index] = impact;
      },
    })),
  ];
  for (let offset = 0; offset < reads.length; offset += 3) {
    if (signal.aborted) throw platformError("cancelled");
    try {
      await refreshFinancialCollections(
        reads.slice(offset, offset + 3),
        signal,
      );
    } catch (error) {
      if (signal.aborted) throw platformError("cancelled");
      throw error;
    }
  }
  if (signal.aborted) throw platformError("cancelled");
  return { removals, timings };
}
