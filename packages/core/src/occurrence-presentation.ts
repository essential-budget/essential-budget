import type { OccurrenceCommand } from "./occurrence-changes.js";
import { dateOnlySchema } from "./primitives.js";
import { dateRangeSchema } from "./dates.js";
import { projectReportOccurrences } from "./report-occurrences.js";
import {
  budgetOccurrenceProjectionInput,
  type BudgetOccurrences,
} from "./budget-occurrences.js";
import type { TransactionEntity } from "./transactions.js";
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

/** Apply planning overrides only to calculation inputs while retaining payment context. */
function patchedDraft(
  target: Pick<OccurrenceChange, "flowId" | "scheduleId" | "position">,
  previous: OccurrenceChange | undefined,
  patch: Extract<OccurrenceCommand, { command: "occurrence.update" }>["patch"],
): OccurrenceChange {
  const fields: Record<string, unknown> = {
    flowId: target.flowId,
    scheduleId: target.scheduleId,
    position: target.position,
    transactions: previous?.transactions ?? [],
    actualAmount: null,
    ...previous,
  };
  for (const [field, action] of Object.entries(patch)) {
    if (action === undefined) continue;
    if (action.operation === "inherit") delete fields[field];
    else fields[field] = action.value;
  }
  return occurrenceChangeSchema.parse(fields);
}

/** One shared receipt/draft assembly for Planner and report calculation. */
function prepareOccurrencePresentation(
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
  const history = new Map(data.history.map((row) => [row.id, row]));
  const transactions = new Map<string, TransactionEntity>(
    data.openTransactions.map((row) => [row.id, row]),
  );
  const deleted = new Map<string, number>();
  const removedHistory = new Set<string>();
  for (const receipt of visible.committed) {
    for (const row of receipt.entities) {
      if (row.kind === "account") replaceNewer(accounts, row.entity);
      else if (row.kind === "flow") replaceNewer(flows, row.entity);
      else if (
        row.entity.version > (deleted.get(`${row.kind}:${row.entity.id}`) ?? 0)
      ) {
        if (row.kind === "transaction") replaceNewer(transactions, row.entity);
        else if (row.kind === "history") replaceNewer(history, row.entity);
        else replaceNewer(changes, row.entity);
      }
    }
    for (const row of receipt.deleted) {
      const rows =
        row.kind === "transaction"
          ? transactions
          : row.kind === "history"
            ? history
            : changes;
      const key = `${row.kind}:${row.id}`;
      if (
        row.version >
        Math.max(rows.get(row.id)?.version ?? 0, deleted.get(key) ?? 0)
      ) {
        if (row.kind === "history" && "budgetId" in row)
          removedHistory.add(row.id);
        else rows.delete(row.id);
        deleted.set(key, row.version);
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
      history: [...history.values()],
      openTransactions: [...transactions.values()].filter(
        (row): row is BudgetOccurrences["openTransactions"][number] =>
          row.historyId === null && row.flowId !== null,
      ),
    },
    window,
  );
  // A tombstone confirms removal but supplies no canonical parent/payment rows.
  // Keep the recorded ordinal closed only in calculation inputs until full reload.
  const removed = calculation.history.filter((row) =>
    removedHistory.has(row.id),
  );
  calculation.history = calculation.history.filter(
    (row) => !removedHistory.has(row.id),
  );
  for (const flow of calculation.current.flows)
    for (const schedule of flow.schedules)
      for (const row of removed)
        if (row.scheduleId === schedule.id) {
          const positions =
            row.status === "resolved"
              ? schedule.resolvedPositions
              : schedule.deletedPositions;
          if (!positions.includes(row.position)) positions.push(row.position);
        }
  const drafts = new Map(
    calculation.current.changes.map((row) => [key(row), row]),
  );
  for (const { command } of visible.pending) {
    if (command.command === "occurrence.batchUpdate") {
      for (const target of command.changes)
        drafts.set(
          key(target),
          patchedDraft(target, drafts.get(key(target)), target.patch),
        );
      continue;
    }
    if (command.command === "occurrence.move") {
      for (const move of command.moves) {
        const previous = drafts.get(key(move));
        drafts.set(
          key(move),
          occurrenceChangeSchema.parse({
            ...previous,
            flowId: move.flowId,
            scheduleId: move.scheduleId,
            position: move.position,
            payOnDate: move.payOnDate,
            sortOrder: move.sortOrder,
            transactions: previous?.transactions ?? [],
            actualAmount: previous?.actualAmount ?? null,
          }),
        );
      }
      continue;
    }
    if (
      command.command !== "occurrence.update" &&
      command.command !== "occurrence.reset"
    )
      continue;
    const previous = drafts.get(key(command));
    const paymentContext: OccurrenceChange = {
      flowId: command.flowId,
      scheduleId: command.scheduleId,
      position: command.position,
      transactions: previous?.transactions ?? [],
      actualAmount: null,
    };
    let next = paymentContext;
    if (command.command === "occurrence.update")
      next = patchedDraft(command, previous, command.patch);
    drafts.set(key(command), next);
  }
  return {
    readRevision: data.scopeRevision,
    latestRevision: state.scopeRevision,
    accounts: presentationAccounts,
    categories: data.categories,
    flows: presentationFlows,
    calculation: {
      ...calculation,
      current: { ...calculation.current, changes: [...drafts.values()] },
    },
  };
}

/** Display actual receipts and calculation-only drafts without creating a new complete read. */
export function presentBudgetOccurrences(
  view: OccurrenceView,
  window: Pick<FlowCalculation, "from" | "until" | "locale">,
) {
  const { calculation, ...presentation } = prepareOccurrencePresentation(
    view,
    window,
  );
  return { ...presentation, ...projectFlowOccurrences(calculation) };
}

/** Reports share receipt ownership and drafts while selecting complete payment-date membership. */
export function presentBudgetReportOccurrences(
  view: OccurrenceView,
  rangeInput: unknown,
  locale: string,
) {
  const range = dateRangeSchema.parse(rangeInput);
  const { calculation, ...presentation } = prepareOccurrencePresentation(view, {
    from: range.start,
    until: range.end,
    locale,
  });
  return { ...presentation, ...projectReportOccurrences(calculation, range) };
}
export type BudgetReportPresentation = ReturnType<
  typeof presentBudgetReportOccurrences
>;

/** Prepare open events through a finite forecast while retaining every recorded archive. */
export function presentBudgetReportForecast(
  view: OccurrenceView,
  untilInput: unknown,
  locale: string,
) {
  const until = dateOnlySchema.parse(untilInput);
  const { calculation, ...presentation } = prepareOccurrencePresentation(view, {
    from: null,
    until,
    locale,
  });
  const { openOccurrences } = projectReportOccurrences(calculation, {
    start: "0001-01-01",
    end: until,
  });
  return {
    ...presentation,
    forecastEnd: until,
    openOccurrences,
    history: calculation.history,
  };
}
