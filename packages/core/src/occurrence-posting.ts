import type { AccountEntity } from "./accounts.js";
import type { CategoryEntity } from "./categories.js";
import type { TransactionEntity } from "./transactions.js";

/** Resolve already validated references for a complete original financial context. */
export function occurrencePosting(
  fields: {
    accountId: string;
    categoryId: string;
    transferToAccountId: string | null;
  },
  accounts: readonly AccountEntity[],
  categories: readonly CategoryEntity[],
) {
  const category = categories.find((row) => row.id === fields.categoryId);
  if (!category || !accounts.some((row) => row.id === fields.accountId))
    return null;
  if (category.type === "transfer") {
    if (
      fields.transferToAccountId === null ||
      fields.transferToAccountId === fields.accountId ||
      !accounts.some((row) => row.id === fields.transferToAccountId)
    )
      return null;
  } else if (fields.transferToAccountId !== null) return null;
  return { ...fields, direction: category.type };
}
type Posting = NonNullable<ReturnType<typeof occurrencePosting>>;

/** Moving untouched applied payments does not advance their versions. */
export function movableAppliedPayment(row: TransactionEntity): boolean {
  return (
    row.source === "manual" &&
    row.sourceIdentity === null &&
    row.receiptId === null &&
    row.balanceState === "applied"
  );
}

/** Correlate net account membership without predicting authoritative balances. */
export function netPostingAccountIds(
  contributions: readonly {
    previous: Posting;
    next: Posting;
    original: bigint;
    total: bigint;
  }[],
): Set<string> {
  const deltas = new Map<string, bigint>();
  const add = (id: string, delta: bigint) =>
    deltas.set(id, (deltas.get(id) ?? 0n) + delta);
  for (const { previous, next, original, total } of contributions) {
    add(
      previous.accountId,
      previous.direction === "income" ? -original : original,
    );
    if (previous.transferToAccountId !== null)
      add(previous.transferToAccountId, -original);
    add(next.accountId, next.direction === "income" ? total : -total);
    if (next.transferToAccountId !== null) add(next.transferToAccountId, total);
  }
  return new Set(
    [...deltas].filter(([, delta]) => delta !== 0n).map(([id]) => id),
  );
}
