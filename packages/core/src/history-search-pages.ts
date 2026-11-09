import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import { historyEntitySchema } from "./history.js";
import { historySearchQuerySchema } from "./history-search-query.js";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import {
  advanceReadPageProgress,
  type ReadPageProgress,
} from "./read-page-progress.js";

export const historySearchRevisionSchema = z
  .strictObject({
    generation: countSchema,
    afterId: uuidSchema.nullable(),
    completed: z.boolean(),
  })
  .refine(
    (value) =>
      value.generation !== 0 || (value.afterId === null && value.completed),
  );
export const historySearchCursorSchema = z.strictObject({
  createdAt: instantSchema,
  id: uuidSchema,
});
export const historySearchStatusesSchema = z
  .array(historyEntitySchema.shape.status)
  .max(2)
  .refine((values) => new Set(values).size === values.length)
  .transform((values) =>
    (["resolved", "deleted"] as const).filter((value) =>
      values.includes(value),
    ),
  );
export const historySearchRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  query: historySearchQuerySchema,
  statuses: historySearchStatusesSchema,
  expectedScopeRevision: countSchema.nullable(),
  expectedSearchRevision: historySearchRevisionSchema.nullable(),
});
export const historySearchPageRequestSchema = historySearchRequestSchema
  .extend({ after: historySearchCursorSchema.nullable() })
  .refine(
    (value) =>
      value.after === null ||
      (value.expectedScopeRevision !== null &&
        value.expectedSearchRevision !== null),
  );
type Cursor = z.infer<typeof historySearchCursorSchema>;
function cursorKey(value: Cursor): string {
  return value.createdAt + ":" + value.id;
}
function sameCursor(left: Cursor | null, right: Cursor | null): boolean {
  return left === null
    ? right === null
    : right !== null && cursorKey(left) === cursorKey(right);
}
export const historySearchPageSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: budgetPermissionSchema,
    scopeRevision: countSchema,
    searchRevision: historySearchRevisionSchema,
    query: historySearchQuerySchema,
    statuses: historySearchStatusesSchema,
    after: historySearchCursorSchema.nullable(),
    nextAfter: historySearchCursorSchema.nullable(),
    totalCount: countSchema,
    items: z.array(historyEntitySchema).max(100),
  })
  .refine((value) => {
    const ids = new Set(value.items.map((row) => row.id));
    return (
      ids.size === value.items.length &&
      value.items.every((row, index) => {
        const previous = index === 0 ? value.after : value.items[index - 1]!;
        return (
          row.budgetId === value.budgetId &&
          value.statuses.includes(row.status) &&
          (previous === null || cursorKey(row) < cursorKey(previous))
        );
      })
    );
  })
  .refine((value) => value.items.length <= value.totalCount)
  .refine(
    (value) =>
      value.nextAfter === null ||
      (value.items.length > 0 &&
        value.items.length < value.totalCount &&
        sameCursor(value.nextAfter, value.items.at(-1)!)),
  );
export type HistorySearchRequest = z.infer<typeof historySearchRequestSchema>;
export type HistorySearchPageRequest = z.infer<
  typeof historySearchPageRequestSchema
>;
export type HistorySearchPage = z.infer<typeof historySearchPageSchema>;

export function matchesHistorySearchPage(
  requestInput: unknown,
  pageInput: unknown,
): boolean {
  const request = historySearchPageRequestSchema.safeParse(requestInput);
  const page = historySearchPageSchema.safeParse(pageInput);
  return (
    request.success &&
    page.success &&
    request.data.budgetId === page.data.budgetId &&
    JSON.stringify(request.data.query) === JSON.stringify(page.data.query) &&
    JSON.stringify(request.data.statuses) ===
      JSON.stringify(page.data.statuses) &&
    sameCursor(request.data.after, page.data.after) &&
    (request.data.expectedScopeRevision === null ||
      request.data.expectedScopeRevision === page.data.scopeRevision) &&
    (request.data.expectedSearchRevision === null ||
      JSON.stringify(request.data.expectedSearchRevision) ===
        JSON.stringify(page.data.searchRevision))
  );
}

export function advanceHistorySearchPage(
  requestInput: HistorySearchPageRequest,
  pageInput: HistorySearchPage,
  input: ReadPageProgress,
) {
  if (!matchesHistorySearchPage(requestInput, pageInput))
    throw new DomainError("invalid_input");
  const request = historySearchPageRequestSchema.parse(requestInput);
  const page = historySearchPageSchema.parse(pageInput);
  return {
    progress: advanceReadPageProgress(
      {
        ...page,
        afterId: page.after?.id ?? null,
        nextAfterId: page.nextAfter?.id ?? null,
      },
      input,
    ),
    next:
      page.nextAfter === null
        ? null
        : {
            ...request,
            after: page.nextAfter,
            expectedScopeRevision: page.scopeRevision,
            expectedSearchRevision: page.searchRevision,
          },
  };
}

export function assembleHistorySearchPages(
  requestInput: HistorySearchRequest,
  pageInput: readonly HistorySearchPage[],
) {
  const original = historySearchRequestSchema.parse(requestInput);
  const pages = z.array(historySearchPageSchema).min(1).parse(pageInput);
  const first = pages[0]!;
  let request: HistorySearchPageRequest | null = { ...original, after: null };
  let progress: ReadPageProgress = { received: 0, totalCount: null };
  const ids = new Set<string>();
  for (const page of pages) {
    if (request === null || page.permission !== first.permission)
      throw new DomainError("invalid_input");
    for (const row of page.items) {
      if (ids.has(row.id)) throw new DomainError("invalid_input");
      ids.add(row.id);
    }
    const advanced = advanceHistorySearchPage(request, page, progress);
    request = advanced.next;
    progress = advanced.progress;
  }
  if (request !== null) throw new DomainError("invalid_input");
  return {
    budgetId: first.budgetId,
    permission: first.permission,
    scopeRevision: first.scopeRevision,
    searchRevision: first.searchRevision,
    query: first.query,
    statuses: first.statuses,
    totalCount: first.totalCount,
    items: pages.flatMap((page) => page.items),
  };
}
export type HistorySearchResults = ReturnType<
  typeof assembleHistorySearchPages
>;
