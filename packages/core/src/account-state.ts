import {
  accountMutationResultSchema,
  type AccountCommand,
  type AccountEntity,
} from "./accounts.js";
import { accountListResultSchema } from "./budget-contents.js";
import type { AccountListResult } from "./budget-contents.js";
import { DomainError } from "./primitives.js";
import { compareSortRanks } from "./order.js";

export interface AccountRecords {
  readonly budgetId: string;
  readonly permission: AccountListResult["permission"] | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  readonly rows: readonly Readonly<AccountEntity>[];
  readonly tombstones: Readonly<Record<string, number>>;
}
export type AccountPending = Readonly<{
  command: AccountCommand;
  status: "saving" | "uncertain";
}>;
export type AccountViewRow = Readonly<
  Pick<
    AccountEntity,
    | "budgetId"
    | "name"
    | "description"
    | "iconName"
    | "type"
    | "balance"
    | "bankAccountId"
  > & {
    id: string;
    sortOrder: string | null;
    version: number | null;
    pending: AccountPending["status"] | null;
  }
>;
function freeze(state: AccountRecords): AccountRecords {
  return Object.freeze({
    ...state,
    tombstones: Object.freeze({ ...state.tombstones }),
    rows: Object.freeze(
      state.rows
        .map((row) => Object.freeze({ ...row }))
        .sort(
          (a, b) =>
            compareSortRanks(a.sortOrder, b.sortOrder) ||
            a.id.localeCompare(b.id),
        ),
    ),
  });
}
export function initialAccountRecords(input: unknown): AccountRecords {
  const { items, ...scope } = accountListResultSchema.parse(input);
  return freeze({
    ...scope,
    readRevision: scope.scopeRevision,
    rows: items,
    tombstones: {},
  });
}
export function applyAccountRead(
  state: AccountRecords,
  input: unknown,
): AccountRecords {
  const next = initialAccountRecords(input);
  if (next.budgetId !== state.budgetId) throw new DomainError("invalid_input");
  return next.scopeRevision < state.scopeRevision ? state : next;
}
/** Older replay receipts cannot resurrect accounts absent from a newer full read. */
export function applyAccountReceipt(
  state: AccountRecords,
  input: unknown,
): AccountRecords {
  const result = accountMutationResultSchema.parse(input);
  if (
    result.entities.some(({ entity }) => entity.budgetId !== state.budgetId) ||
    result.deleted.some((entity) => entity.budgetId !== state.budgetId)
  )
    throw new DomainError("invalid_input");
  if (state.permission === null || result.scopeRevision <= state.readRevision)
    return state;
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  let changed = false;
  for (const { entity } of result.entities) {
    if (
      entity.version <=
      Math.max(rows.get(entity.id)?.version ?? 0, tombstones[entity.id] ?? 0)
    )
      continue;
    rows.set(entity.id, entity);
    changed = true;
  }
  for (const removed of result.deleted) {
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
  return freeze({
    ...state,
    scopeRevision: Math.max(state.scopeRevision, result.scopeRevision),
    rows: [...rows.values()],
    tombstones,
  });
}
export function revokeAccountRecords(state: AccountRecords): AccountRecords {
  return freeze({ ...state, permission: null, rows: [], tombstones: {} });
}
export function accountMutationResource(command: AccountCommand): string {
  if (command.command === "account.reorder") return `order:${command.budgetId}`;
  return command.command === "account.create"
    ? `create:${command.requestId}`
    : command.accountId;
}
/** Pending drafts are presentation only; creates have no invented committed version. */
export function optimisticAccountRows(
  state: AccountRecords,
  pending: readonly AccountPending[],
): readonly AccountViewRow[] {
  const rows = new Map<string, AccountViewRow>(
    state.rows.map((row) => [row.id, { ...row, pending: null }]),
  );
  if (state.permission === "owner" || state.permission === "edit") {
    for (const { command, status } of pending) {
      if (command.budgetId !== state.budgetId) continue;
      if (command.command === "account.create") {
        const id = `pending:${command.requestId}`;
        rows.set(id, {
          ...command.input,
          id,
          budgetId: state.budgetId,
          sortOrder: command.input.sortOrder ?? null,
          version: null,
          bankAccountId: null,
          pending: status,
        });
      } else if (command.command === "account.reorder") {
        command.order.forEach((entry, index) => {
          const row = rows.get(entry.accountId);
          if (row)
            rows.set(row.id, {
              ...row,
              sortOrder: String(index + 1),
              pending: status,
            });
        });
      } else if (command.command === "account.delete") {
        rows.delete(command.accountId);
      } else {
        const row = rows.get(command.accountId);
        if (row)
          rows.set(row.id, {
            ...row,
            ...(command.command === "account.update"
              ? Object.fromEntries(
                  Object.entries(command.patch).filter(
                    ([, value]) => value !== undefined,
                  ),
                )
              : command.input),
            pending: status,
          });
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
      .map((row) => Object.freeze(row)),
  );
}

/** Independent resource identities preserve the existing concurrent-write policy. */
export function accountMutationsOverlap(
  first: AccountCommand,
  second: AccountCommand,
): boolean {
  return accountMutationResource(first) === accountMutationResource(second);
}
