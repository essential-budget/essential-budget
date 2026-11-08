import {
  applyBudgetOccurrenceRead,
  initialBudgetOccurrenceRecords,
} from "./budget-occurrence-state.js";
import type { BudgetOccurrences } from "./budget-occurrences.js";
import { freezeFlowEntity } from "./flow-state.js";
import {
  occurrenceMutationResultSchema,
  type OccurrenceMutationResult,
} from "./occurrence-changes.js";
import {
  occurrenceMutationIntentSchema,
  type OccurrenceMutationIntent,
} from "./occurrence-intent.js";
import { DomainError } from "./primitives.js";
import type { PlatformError } from "./errors.js";

export interface OccurrenceRecords {
  readonly budgetId: string;
  readonly permission: BudgetOccurrences["permission"] | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  // A singleton complete read fits the shared financial collection boundary.
  readonly rows: readonly Readonly<BudgetOccurrences>[];
  readonly committed: readonly Readonly<OccurrenceMutationResult>[];
}
export type OccurrencePending = Readonly<{
  command: OccurrenceMutationIntent;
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

function freezeReceipt(input: unknown): Readonly<OccurrenceMutationResult> {
  const receipt = occurrenceMutationResultSchema.parse(input);
  for (const entry of receipt.entities) {
    if (entry.kind === "flow") entry.entity = freezeFlowEntity(entry.entity);
    else Object.freeze(entry.entity);
    Object.freeze(entry);
  }
  for (const entry of receipt.deleted) Object.freeze(entry);
  Object.freeze(receipt.entities);
  Object.freeze(receipt.deleted);
  return Object.freeze(receipt);
}

function receiptContent(receipt: Readonly<OccurrenceMutationResult>): string {
  return JSON.stringify({
    ...receipt,
    entities: receipt.entities.toSorted(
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
  const receipt = freezeReceipt(input);
  if (receipt.entities.some(({ entity }) => entity.budgetId !== state.budgetId))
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
      const command = occurrenceMutationIntentSchema.parse(entry.command);
      if (command.budgetId !== state.budgetId) continue;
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
      if (
        !schedule ||
        schedule.resolvedPositions.includes(command.position) ||
        schedule.deletedPositions.includes(command.position) ||
        data.history.some(
          (row) =>
            row.scheduleId === command.scheduleId &&
            row.position === command.position,
        )
      )
        continue;
      const previous =
        data.changes.find(
          (row) =>
            row.scheduleId === command.scheduleId &&
            row.position === command.position,
        ) ?? null;
      if (JSON.stringify(previous) !== JSON.stringify(command.baseline))
        continue;
      if (command.baseline !== null) Object.freeze(command.baseline);
      if (command.command === "occurrence.update") {
        for (const action of Object.values(command.patch))
          Object.freeze(action);
        Object.freeze(command.patch);
      }
      visible.push(
        Object.freeze({
          command: Object.freeze(command),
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
