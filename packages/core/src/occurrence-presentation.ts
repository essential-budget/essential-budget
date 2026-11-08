import { budgetOccurrenceProjectionInput } from "./budget-occurrences.js";
import {
  initialOccurrenceRecords,
  applyOccurrenceRead,
  applyOccurrenceReceipt,
  optimisticOccurrenceRows,
  type OccurrenceView,
} from "./occurrence-state.js";
import {
  occurrenceChangeSchema,
  type FlowCalculation,
  type OccurrenceChange,
} from "./occurrences.js";
import { projectFlowOccurrences } from "./occurrence-projection.js";

const key = (row: { scheduleId: string; position: number }) =>
  `${row.scheduleId}:${row.position}`;

function replaceNewer<Row extends { id: string; version: number }>(
  rows: Map<string, Row>,
  row: Row,
): void {
  if (row.version > (rows.get(row.id)?.version ?? 0)) rows.set(row.id, row);
}

/** Display actual receipts and calculation-only drafts without creating a new complete read. */
export function presentBudgetOccurrences(
  view: OccurrenceView,
  window: Pick<FlowCalculation, "from" | "until" | "locale">,
) {
  let state = applyOccurrenceRead(
    initialOccurrenceRecords({
      budgetId: view.data.budgetId,
      permission: view.data.permission,
      scopeRevision: view.data.scopeRevision,
    }),
    view.data,
  );
  for (const receipt of view.committed)
    state = applyOccurrenceReceipt(state, receipt);
  const visible = optimisticOccurrenceRows(state, view.pending)[0]!;
  const data = visible.data;
  const accounts = new Map(data.accounts.map((row) => [row.id, row]));
  const flows = new Map(data.flows.map((row) => [row.id, row]));
  const changes = new Map(data.changes.map((row) => [row.id, row]));
  const deleted = new Map<string, number>();
  for (const receipt of visible.committed) {
    for (const row of receipt.entities) {
      if (row.kind === "account") replaceNewer(accounts, row.entity);
      else if (row.kind === "flow") replaceNewer(flows, row.entity);
      else if (row.entity.version > (deleted.get(row.entity.id) ?? 0))
        replaceNewer(changes, row.entity);
    }
    for (const row of receipt.deleted) {
      if (
        row.version >
        Math.max(changes.get(row.id)?.version ?? 0, deleted.get(row.id) ?? 0)
      ) {
        changes.delete(row.id);
        deleted.set(row.id, row.version);
      }
    }
  }
  const presentationAccounts = Object.freeze([...accounts.values()]);
  const presentationFlows = Object.freeze([...flows.values()]);
  const calculation = budgetOccurrenceProjectionInput(
    {
      ...data,
      accounts: [...presentationAccounts],
      flows: [...presentationFlows],
      changes: [...changes.values()],
    },
    window,
  );
  const drafts = new Map(
    calculation.current.changes.map((row) => [key(row), row]),
  );
  for (const { command } of visible.pending) {
    const previous = drafts.get(key(command));
    const paymentContext: OccurrenceChange = {
      flowId: command.flowId,
      scheduleId: command.scheduleId,
      position: command.position,
      transactions: previous?.transactions ?? [],
      actualAmount: null,
    };
    let next = paymentContext;
    if (command.command === "occurrence.update") {
      const fields: Record<string, unknown> = {
        ...paymentContext,
        ...previous,
      };
      for (const [field, action] of Object.entries(command.patch)) {
        if (action === undefined) continue;
        if (action.operation === "inherit") delete fields[field];
        else fields[field] = action.value;
      }
      next = occurrenceChangeSchema.parse(fields);
    }
    drafts.set(key(command), next);
  }
  const projection = projectFlowOccurrences({
    ...calculation,
    current: { ...calculation.current, changes: [...drafts.values()] },
  });
  return {
    readRevision: data.scopeRevision,
    latestRevision: state.scopeRevision,
    accounts: presentationAccounts,
    categories: data.categories,
    flows: presentationFlows,
    ...projection,
  };
}
