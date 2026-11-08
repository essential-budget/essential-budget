import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  countSchema,
  DomainError,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import {
  advanceReadPageProgress,
  type ReadPageProgress,
} from "./read-page-progress.js";
import { transactionEntitySchema } from "./transactions.js";

export const historyTransactionsRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  historyId: uuidSchema,
  expectedVersion: versionSchema,
  expectedScopeRevision: countSchema,
});
export const historyTransactionPageRequestSchema =
  historyTransactionsRequestSchema.extend({
    afterId: uuidSchema.nullable(),
  });
const metadata = {
  budgetId: uuidSchema,
  permission: budgetPermissionSchema,
  scopeRevision: countSchema,
  history: z.strictObject({
    id: uuidSchema,
    version: versionSchema,
    flowId: uuidSchema.nullable(),
    scheduleId: uuidSchema,
    position: positionSchema,
  }),
  totalCount: countSchema,
};
export const historyTransactionPageSchema = z
  .strictObject({
    ...metadata,
    afterId: uuidSchema.nullable(),
    nextAfterId: uuidSchema.nullable(),
    items: z.array(transactionEntitySchema).max(100),
  })
  .refine((value) =>
    value.items.every(
      (row, index) =>
        row.budgetId === value.budgetId &&
        row.historyId === value.history.id &&
        row.flowId === value.history.flowId &&
        row.scheduleId === value.history.scheduleId &&
        row.position === value.history.position &&
        row.id >
          (index === 0 ? (value.afterId ?? "") : value.items[index - 1]!.id),
    ),
  )
  .refine((value) => value.items.length <= value.totalCount)
  .refine(
    (value) =>
      value.nextAfterId === null ||
      (value.items.length > 0 &&
        value.nextAfterId === value.items.at(-1)!.id &&
        value.items.length < value.totalCount),
  );
export type HistoryTransactionsRequest = z.infer<
  typeof historyTransactionsRequestSchema
>;
export type HistoryTransactionPageRequest = z.infer<
  typeof historyTransactionPageRequestSchema
>;
export type HistoryTransactionPage = z.infer<
  typeof historyTransactionPageSchema
>;

export function matchesHistoryTransactionPage(
  request: unknown,
  result: unknown,
): boolean {
  const expected = historyTransactionPageRequestSchema.safeParse(request);
  const actual = historyTransactionPageSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.historyId === actual.data.history.id &&
    expected.data.expectedVersion === actual.data.history.version &&
    expected.data.expectedScopeRevision === actual.data.scopeRevision &&
    expected.data.afterId === actual.data.afterId
  );
}

export function advanceHistoryTransactionPage(
  request: HistoryTransactionPageRequest,
  page: HistoryTransactionPage,
  input: ReadPageProgress,
) {
  if (!matchesHistoryTransactionPage(request, page))
    throw new DomainError("invalid_input");
  return {
    progress: advanceReadPageProgress(page, input),
    next:
      page.nextAfterId === null
        ? null
        : { ...request, afterId: page.nextAfterId },
  };
}

/** A caller's pinned history is never silently rebased or published with partial payments. */
export function assembleHistoryTransactionPages(
  requestInput: HistoryTransactionsRequest,
  pageInput: readonly HistoryTransactionPage[],
) {
  const original = historyTransactionsRequestSchema.parse(requestInput);
  const pages = z.array(historyTransactionPageSchema).min(1).parse(pageInput);
  const first = pages[0]!;
  let request: HistoryTransactionPageRequest | null = {
    ...original,
    afterId: null,
  };
  let progress: ReadPageProgress = { received: 0, totalCount: null };
  for (const page of pages) {
    if (
      request === null ||
      page.permission !== first.permission ||
      page.history.flowId !== first.history.flowId ||
      page.history.scheduleId !== first.history.scheduleId ||
      page.history.position !== first.history.position
    )
      throw new DomainError("invalid_input");
    const advanced = advanceHistoryTransactionPage(request, page, progress);
    request = advanced.next;
    progress = advanced.progress;
  }
  if (request !== null) throw new DomainError("invalid_input");
  return {
    budgetId: first.budgetId,
    permission: first.permission,
    scopeRevision: first.scopeRevision,
    history: first.history,
    totalCount: first.totalCount,
    items: pages.flatMap((page) => page.items),
  };
}
export type HistoryTransactions = ReturnType<
  typeof assembleHistoryTransactionPages
>;
