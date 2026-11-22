import {
  flowEntitySchema,
  flowMutationResultSchema,
  scheduleEntityToProjection,
  type FlowCommand,
  type FlowEntity,
} from "./flows.js";
import {
  flowListResultSchema,
  type FlowListResult,
} from "./budget-contents.js";
import { DomainError } from "./primitives.js";
import { compareSortRanks } from "./order.js";
import type { ScheduleTiming } from "./schedules.js";

export interface FlowRecords {
  readonly budgetId: string;
  readonly permission: FlowListResult["permission"] | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  readonly rows: readonly Readonly<FlowEntity>[];
  readonly tombstones: Readonly<Record<string, number>>;
}
export type FlowPending = Readonly<{
  command: FlowCommand;
  status: "saving" | "uncertain";
}>;
export type FlowViewSchedule = Readonly<{
  id: string | null;
  amount: number;
  timing: ScheduleTiming;
}>;
export type FlowViewRow = Readonly<
  Pick<
    FlowEntity,
    | "budgetId"
    | "name"
    | "description"
    | "accountId"
    | "categoryId"
    | "transferToAccountId"
    | "autoPay"
    | "showProgress"
    | "spansPeriod"
    | "bankDescription"
  > & {
    id: string;
    sortOrder: string | null;
    version: number | null;
    schedules: readonly FlowViewSchedule[];
    pending: FlowPending["status"] | null;
  }
>;
export function freezeFlowEntity(input: unknown): Readonly<FlowEntity> {
  const entity = flowEntitySchema.parse(input);
  for (const schedule of entity.schedules) {
    Object.freeze(schedule.weekdays);
    Object.freeze(schedule.monthDays);
    Object.freeze(schedule.resolvedPositions);
    Object.freeze(schedule.deletedPositions);
    if (schedule.removedHistoryPositions !== undefined)
      Object.freeze(schedule.removedHistoryPositions);
    Object.freeze(schedule);
  }
  Object.freeze(entity.schedules);
  return Object.freeze(entity);
}
function freeze(state: FlowRecords): FlowRecords {
  return Object.freeze({
    ...state,
    tombstones: Object.freeze({ ...state.tombstones }),
    rows: Object.freeze(
      state.rows
        .map(freezeFlowEntity)
        .sort(
          (a, b) =>
            compareSortRanks(a.sortOrder, b.sortOrder) ||
            a.id.localeCompare(b.id),
        ),
    ),
  });
}
export function initialFlowRecords(input: unknown): FlowRecords {
  const { items, ...scope } = flowListResultSchema.parse(input);
  const schedules = items.flatMap((row) =>
    row.schedules.map((schedule) => schedule.id),
  );
  if (new Set(schedules).size !== schedules.length)
    throw new DomainError("invalid_input");
  return freeze({
    ...scope,
    readRevision: scope.scopeRevision,
    rows: items,
    tombstones: {},
  });
}
export function applyFlowRead(state: FlowRecords, input: unknown): FlowRecords {
  const next = initialFlowRecords(input);
  if (next.budgetId !== state.budgetId) throw new DomainError("invalid_input");
  return next.scopeRevision < state.scopeRevision ? state : next;
}
/** An older replay cannot resurrect a flow absent from a later complete read. */
export function applyFlowReceipt(
  state: FlowRecords,
  input: unknown,
): FlowRecords {
  const receipt = flowMutationResultSchema.parse(input);
  if (
    receipt.entities.some(({ entity }) => entity.budgetId !== state.budgetId) ||
    receipt.deleted.some((entity) => entity.budgetId !== state.budgetId)
  )
    throw new DomainError("invalid_input");
  if (state.permission === null || receipt.scopeRevision <= state.readRevision)
    return state;
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  let changed = false;
  for (const { entity } of receipt.entities) {
    if (
      entity.version <=
      Math.max(rows.get(entity.id)?.version ?? 0, tombstones[entity.id] ?? 0)
    )
      continue;
    rows.set(entity.id, entity);
    changed = true;
  }
  for (const removed of receipt.deleted) {
    if (
      removed.version <=
      Math.max(rows.get(removed.id)?.version ?? 0, tombstones[removed.id] ?? 0)
    )
      continue;
    rows.delete(removed.id);
    tombstones[removed.id] = removed.version;
    changed = true;
  }
  if (!changed) return state;
  const schedules = [...rows.values()].flatMap((row) =>
    row.schedules.map((schedule) => schedule.id),
  );
  if (new Set(schedules).size !== schedules.length)
    throw new DomainError("invalid_input");
  return freeze({
    ...state,
    scopeRevision: Math.max(state.scopeRevision, receipt.scopeRevision),
    rows: [...rows.values()],
    tombstones,
  });
}
export function revokeFlowRecords(state: FlowRecords): FlowRecords {
  return freeze({ ...state, permission: null, rows: [], tombstones: {} });
}
export function flowMutationResource(command: FlowCommand): string {
  if (command.command === "flow.reorder") return `order:${command.budgetId}`;
  return command.command === "flow.create"
    ? `create:${command.requestId}`
    : command.flowId;
}
function freezeScheduleView(schedule: FlowViewSchedule): FlowViewSchedule {
  const timing = { ...schedule.timing };
  if (timing.kind === "weekly") {
    timing.weekdays = [...timing.weekdays];
    Object.freeze(timing.weekdays);
  }
  if (timing.kind === "monthly") {
    timing.monthDays = [...timing.monthDays];
    Object.freeze(timing.monthDays);
  }
  return Object.freeze({ ...schedule, timing: Object.freeze(timing) });
}
/** Optimistic schedule drafts preserve existing identity without inventing committed children. */
export function optimisticFlowRows(
  state: FlowRecords,
  pending: readonly FlowPending[],
): readonly FlowViewRow[] {
  const rows = new Map<string, FlowViewRow>(
    state.rows.map((row) => [
      row.id,
      {
        ...row,
        schedules: row.schedules.map((schedule) => {
          const { timing } = scheduleEntityToProjection(schedule);
          return { id: schedule.id, amount: schedule.amount, timing };
        }),
        pending: null,
      },
    ]),
  );
  if (state.permission === "owner" || state.permission === "edit") {
    for (const { command, status } of pending) {
      if (command.budgetId !== state.budgetId) continue;
      if (command.command === "flow.create") {
        const id = `pending:${command.requestId}`;
        rows.set(id, {
          ...command.input,
          id,
          budgetId: state.budgetId,
          sortOrder: command.input.sortOrder ?? null,
          version: null,
          pending: status,
          schedules: command.input.schedules.map((schedule) => ({
            ...schedule,
            id: null,
          })),
        });
      } else if (command.command === "flow.reorder") {
        command.order.forEach((entry, index) => {
          const row = rows.get(entry.flowId);
          if (row)
            rows.set(row.id, {
              ...row,
              sortOrder: String(index + 1),
              pending: status,
            });
        });
      } else if (command.command === "flow.delete") {
        rows.delete(command.flowId);
      } else {
        const row = rows.get(command.flowId);
        if (row) {
          const { schedules, ...patch } = command.patch;
          rows.set(row.id, {
            ...row,
            ...Object.fromEntries(
              Object.entries(patch).filter(([, value]) => value !== undefined),
            ),
            schedules:
              schedules === undefined
                ? row.schedules
                : schedules.map((schedule) => ({
                    ...schedule,
                    id: schedule.id ?? null,
                  })),
            pending: status,
          });
        }
      }
    }
  }
  return Object.freeze(
    [...rows.values()]
      .sort((a, b) =>
        a.sortOrder === null
          ? b.sortOrder === null
            ? a.id.localeCompare(b.id)
            : 1
          : b.sortOrder === null
            ? -1
            : compareSortRanks(a.sortOrder, b.sortOrder) ||
              a.id.localeCompare(b.id),
      )
      .map((row) =>
        Object.freeze({
          ...row,
          schedules: Object.freeze(row.schedules.map(freezeScheduleView)),
        }),
      ),
  );
}

/** A complete order owns this collection until its exact outcome is known. */
export function flowMutationsOverlap(
  first: FlowCommand,
  second: FlowCommand,
): boolean {
  return (
    first.command === "flow.delete" ||
    second.command === "flow.delete" ||
    first.command === "flow.reorder" ||
    second.command === "flow.reorder" ||
    flowMutationResource(first) === flowMutationResource(second)
  );
}
