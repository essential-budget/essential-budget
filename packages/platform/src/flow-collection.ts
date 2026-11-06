import {
  initialFlowRecords,
  applyFlowRead,
  applyFlowReceipt,
  revokeFlowRecords,
  optimisticFlowRows,
  flowMutationResource,
  flowMutationsOverlap,
  flowCommandSchema,
  matchesFlowReceipt,
  type FlowListResult,
  type FlowMutationResult,
  type SessionContext,
  type FlowEntity,
  type FlowCommand,
  type FlowViewRow,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import type { FlowMutationJournal } from "./flow-journal.js";
import { createFinancialCollection } from "./financial-collection.js";

export function createFlowCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listFlows" | "mutateFlow">;
  initial: FlowListResult;
  journal: FlowMutationJournal;
}) {
  return createFinancialCollection<
    Readonly<FlowEntity>,
    ReturnType<typeof initialFlowRecords>,
    FlowCommand,
    FlowMutationResult,
    FlowViewRow
  >({
    kind: "flow",
    lifetime: input.lifetime,
    initial: input.initial,
    journal: input.journal,
    read: (budgetId, signal) =>
      input.data.listFlows(input.context, { budgetId }, { signal }),
    write: (command, signal) =>
      input.data.mutateFlow(input.context, command, { signal }),
    domain: {
      command: flowCommandSchema,
      initial: initialFlowRecords,
      read: applyFlowRead,
      receipt: applyFlowReceipt,
      revoke: revokeFlowRecords,
      optimistic: optimisticFlowRows,
      resource: flowMutationResource,
      overlaps: flowMutationsOverlap,
      matches: matchesFlowReceipt,
    },
  });
}
export type FlowCollection = ReturnType<typeof createFlowCollection>;
