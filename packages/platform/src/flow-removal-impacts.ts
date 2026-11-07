import {
  flowFormRemovedSchedules,
  platformError,
  type FlowEditorInput,
  type FlowEntity,
  type ScheduleDeletionImpact,
  type SessionContext,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import { refreshFinancialCollections } from "./financial-refresh.js";

/** Keep review reads concurrent within the shared admission bound, with one transient retry. */
export async function readFlowRemovalImpacts(
  data: Pick<DataAdapter, "readScheduleDeletionImpact">,
  context: SessionContext,
  flow: Readonly<FlowEntity>,
  input: FlowEditorInput,
  signal: AbortSignal,
): Promise<ScheduleDeletionImpact[]> {
  const targets = flowFormRemovedSchedules(flow, input);
  const impacts: ScheduleDeletionImpact[] = [];
  for (let offset = 0; offset < targets.length; offset += 3) {
    if (signal.aborted) throw platformError("cancelled");
    await refreshFinancialCollections(
      targets.slice(offset, offset + 3).map((schedule, index) => ({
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
          impacts[offset + index] = impact;
        },
      })),
      signal,
    );
  }
  if (signal.aborted) throw platformError("cancelled");
  return impacts;
}
