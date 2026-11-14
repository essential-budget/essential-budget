import { matchesFlowAccountReplacementOriginal } from "./flow-account-replacement-intent.js";
import {
  applyBudgetOccurrenceRead,
  initialBudgetOccurrenceRecords,
  parseFrozenOccurrenceValue,
} from "./budget-occurrence-state.js";
import type { BudgetOccurrences } from "./budget-occurrences.js";
import {
  occurrenceWriteIntentSchema,
  occurrenceWriteResultSchema,
  type OccurrenceWriteIntent,
  type OccurrenceWriteResult,
} from "./occurrence-write.js";
import { DomainError } from "./primitives.js";
import type { PlatformError } from "./errors.js";
import { matchesOccurrenceMoveOriginal } from "./occurrence-move-intent.js";
import { matchesOccurrenceBatchOriginal } from "./occurrence-batch-intent.js";
import { matchesFlowCategoryReplacementOriginal } from "./flow-category-replacement.js";

export interface OccurrenceRecords {
  readonly budgetId: string;
  readonly permission: BudgetOccurrences["permission"] | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  // A singleton complete read fits the shared financial collection boundary.
  readonly rows: readonly Readonly<BudgetOccurrences>[];
  readonly committed: readonly Readonly<OccurrenceWriteResult>[];
}
export type OccurrencePending = Readonly<{
  command: OccurrenceWriteIntent;
  status: "saving" | "uncertain";
}>;
export type OccurrenceView = Readonly<{
  data: Readonly<BudgetOccurrences>;
  committed: OccurrenceRecords["committed"];
  pending: readonly OccurrencePending[];
}>;

export function occurrenceCollectionStatus(input: {
  closed: boolean;
  permission: OccurrenceRecords["permission"];
  data: Readonly<BudgetOccurrences> | null;
  error: PlatformError | null;
}) {
  return input.closed
    ? "closed"
    : input.permission === null
      ? "denied"
      : input.error
        ? "error"
        : input.data
          ? "ready"
          : "loading";
}

/** Lifecycle notifications alone must not replace the Planner's calculation inputs. */
export function retainOccurrenceView(
  previous: OccurrenceView | null,
  next: OccurrenceView | null,
): OccurrenceView | null {
  if (previous === null || next === null) return next;
  return previous.data === next.data &&
    previous.committed === next.committed &&
    JSON.stringify(previous.pending) === JSON.stringify(next.pending)
    ? previous
    : next;
}

export function initialOccurrenceRecords(input: unknown): OccurrenceRecords {
  const scope = initialBudgetOccurrenceRecords(input);
  return Object.freeze({
    budgetId: scope.budgetId,
    permission: scope.permission,
    scopeRevision: scope.scopeRevision,
    readRevision: scope.scopeRevision,
    rows: Object.freeze([]),
    committed: Object.freeze([]),
  });
}

/** Only a complete read may replace the baseline or acknowledge receipt revisions. */
export function applyOccurrenceRead(
  state: OccurrenceRecords,
  input: unknown,
): OccurrenceRecords {
  const next = applyBudgetOccurrenceRead(
    { ...state, data: state.rows[0] ?? null },
    input,
  );
  return Object.freeze({
    budgetId: next.budgetId,
    permission: next.permission,
    scopeRevision: next.scopeRevision,
    readRevision: next.scopeRevision,
    rows: Object.freeze([next.data!]),
    committed: Object.freeze([]),
  });
}

function receiptContent(receipt: Readonly<OccurrenceWriteResult>): string {
  return JSON.stringify({
    ...receipt,
    deleted: receipt.deleted.toSorted(
      (first, second) =>
        first.kind.localeCompare(second.kind, "en") ||
        first.id.localeCompare(second.id, "en"),
    ),
    ...("created" in receipt
      ? {
          created: receipt.created.toSorted((first, second) =>
            first.operationId.localeCompare(second.operationId, "en"),
          ),
        }
      : {}),
    entities: receipt.entities
      .map((row) =>
        row.kind === "history"
          ? {
              ...row,
              entity: {
                ...row.entity,
                transactionIds: row.entity.transactionIds.toSorted(),
              },
            }
          : row,
      )
      .toSorted(
        (first, second) =>
          first.kind.localeCompare(second.kind, "en") ||
          first.entity.id.localeCompare(second.entity.id, "en"),
      ),
  });
}

/** Retain actual replies separately; never manufacture a coherent financial read. */
export function applyOccurrenceReceipt(
  state: OccurrenceRecords,
  input: unknown,
): OccurrenceRecords {
  const receipt = parseFrozenOccurrenceValue(
    occurrenceWriteResultSchema,
    input,
  );
  if (
    receipt.entities.some(({ entity }) => entity.budgetId !== state.budgetId) ||
    receipt.deleted.some(
      (row) => "budgetId" in row && row.budgetId !== state.budgetId,
    )
  )
    throw new DomainError("invalid_input");
  if (state.permission === null || receipt.scopeRevision <= state.readRevision)
    return state;
  const known = state.committed.find(
    (entry) => entry.requestId === receipt.requestId,
  );
  if (known) {
    if (receiptContent(known) !== receiptContent(receipt))
      throw new DomainError("invalid_input");
    return state;
  }
  return Object.freeze({
    ...state,
    scopeRevision: Math.max(state.scopeRevision, receipt.scopeRevision),
    committed: Object.freeze(
      [...state.committed, receipt].toSorted(
        (first, second) => first.scopeRevision - second.scopeRevision,
      ),
    ),
  });
}

export function revokeOccurrenceRecords(
  state: OccurrenceRecords,
): OccurrenceRecords {
  return Object.freeze({
    ...state,
    permission: null,
    rows: Object.freeze([]),
    committed: Object.freeze([]),
  });
}

/** Pending intent is presentation context, never a persisted change or account balance. */
export function optimisticOccurrenceRows(
  state: OccurrenceRecords,
  pending: readonly OccurrencePending[],
): readonly OccurrenceView[] {
  const data = state.rows[0];
  if (!data || state.permission === null) return Object.freeze([]);
  const visible: OccurrencePending[] = [];
  if (state.permission === "owner" || state.permission === "edit") {
    for (const entry of pending) {
      const command = parseFrozenOccurrenceValue(
        occurrenceWriteIntentSchema,
        entry.command,
      );
      if (command.budgetId !== state.budgetId) continue;
      if (command.command === "flow.replaceAccount") {
        if (
          state.scopeRevision === command.expectedScopeRevision &&
          matchesFlowAccountReplacementOriginal(command, data)
        )
          visible.push(Object.freeze({ command, status: entry.status }));
        continue;
      }
      if (command.command === "flow.replaceCategory") {
        if (
          state.scopeRevision === command.expectedScopeRevision &&
          matchesFlowCategoryReplacementOriginal(command, data)
        )
          visible.push(Object.freeze({ command, status: entry.status }));
        continue;
      }
      if (command.command === "history.delete") {
        if (
          state.scopeRevision === command.expectedScopeRevision &&
          JSON.stringify(
            data.history.find((row) => row.id === command.historyId),
          ) === JSON.stringify(command.baseline.history)
        )
          visible.push(Object.freeze({ command, status: entry.status }));
        continue;
      }
      if (command.command === "occurrence.batchUpdate") {
        if (
          state.scopeRevision === command.expectedScopeRevision &&
          matchesOccurrenceBatchOriginal(command, data)
        )
          visible.push(Object.freeze({ command, status: entry.status }));
        continue;
      }
      if (command.command === "occurrence.move") {
        if (
          state.scopeRevision === command.expectedScopeRevision &&
          matchesOccurrenceMoveOriginal(command, data)
        )
          visible.push(Object.freeze({ command, status: entry.status }));
        continue;
      }
      // A later read/commit must not be overlaid with an older pinned draft.
      const flow = data.flows.find((row) => row.id === command.flowId);
      if (
        flow?.version !== command.expectedFlowVersion ||
        state.committed.some((receipt) =>
          receipt.entities.some(
            (row) => row.kind === "flow" && row.entity.id === command.flowId,
          ),
        )
      )
        continue;
      const schedule = flow.schedules.find(
        (row) => row.id === command.scheduleId,
      );
      if (!schedule) continue;
      const sameTarget = (row: { scheduleId: string; position: number }) =>
        row.scheduleId === command.scheduleId &&
        row.position === command.position;
      const archived = data.history.find(sameTarget);
      if (command.command === "occurrence.unresolve") {
        if (
          JSON.stringify(archived) !== JSON.stringify(command.baseline.history)
        )
          continue;
      } else {
        if (
          schedule.resolvedPositions.includes(command.position) ||
          schedule.deletedPositions.includes(command.position) ||
          archived !== undefined
        )
          continue;
        if (
          command.command === "occurrence.update" ||
          command.command === "occurrence.reset"
        ) {
          const previous = data.changes.find(sameTarget) ?? null;
          if (JSON.stringify(previous) !== JSON.stringify(command.baseline))
            continue;
        } else if (
          command.command === "transaction.create" ||
          command.command === "transaction.update" ||
          command.command === "transaction.delete"
        ) {
          const change = data.changes.find(sameTarget);
          const accountId = change?.accountId ?? flow.accountId;
          const transferToAccountId =
            change?.transferToAccountId === undefined
              ? flow.transferToAccountId
              : change.transferToAccountId;
          if (
            command.baseline.posting.accountId !== accountId ||
            command.baseline.posting.transferToAccountId !== transferToAccountId
          )
            continue;
          if (
            command.command !== "transaction.create" &&
            JSON.stringify(
              data.openTransactions.find(
                (row) => row.id === command.transactionId,
              ) ?? null,
            ) !== JSON.stringify(command.baseline.transaction)
          )
            continue;
        } else {
          if (command.command === "occurrence.save") {
            if (
              JSON.stringify(flow) !== JSON.stringify(command.baseline.flow) ||
              JSON.stringify(data.changes.find(sameTarget) ?? null) !==
                JSON.stringify(command.baseline.change) ||
              !command.baseline.accounts.every((original) =>
                data.accounts.some((row) => row.id === original.id),
              ) ||
              !command.baseline.categories.every((original) =>
                data.categories.some(
                  (row) => row.id === original.id && row.type === original.type,
                ),
              )
            )
              continue;
          }
          const ordered = (rows: readonly { id: string }[]) =>
            rows.toSorted((a, b) => a.id.localeCompare(b.id, "en"));
          if (
            JSON.stringify(
              ordered(data.openTransactions.filter(sameTarget)),
            ) !== JSON.stringify(ordered(command.baseline.transactions))
          )
            continue;
        }
      }
      visible.push(
        Object.freeze({
          command,
          status: entry.status,
        }),
      );
    }
  }
  return Object.freeze([
    Object.freeze({
      data,
      committed: state.committed,
      pending: Object.freeze(visible),
    }),
  ]);
}
