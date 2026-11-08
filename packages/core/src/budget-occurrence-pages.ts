import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { budgetPermissionSchema } from "./budgets.js";
import { categoryEntitySchema } from "./categories.js";
import { flowEntitySchema } from "./flows.js";
import { historyEntitySchema } from "./history.js";
import { occurrenceChangeEntitySchema } from "./occurrence-changes.js";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

export const budgetOccurrenceFamilySchema = z.enum([
  "accounts",
  "categories",
  "flows",
  "changes",
  "openTransactions",
  "history",
]);
export const budgetOccurrencePageRequestSchema = z
  .strictObject({
    budgetId: uuidSchema,
    family: budgetOccurrenceFamilySchema,
    afterId: uuidSchema.nullable(),
    expectedScopeRevision: countSchema.nullable(),
  })
  .refine(
    (value) => value.afterId === null || value.expectedScopeRevision !== null,
  );
const metadata = {
  budgetId: uuidSchema,
  permission: budgetPermissionSchema,
  scopeRevision: countSchema,
  afterId: uuidSchema.nullable(),
  nextAfterId: uuidSchema.nullable(),
  totalCount: countSchema,
};
export const budgetOccurrencePageSchema = z
  .discriminatedUnion("family", [
    z.strictObject({
      ...metadata,
      family: z.literal("accounts"),
      items: z.array(accountEntitySchema).max(100),
    }),
    z.strictObject({
      ...metadata,
      family: z.literal("categories"),
      items: z.array(categoryEntitySchema).max(100),
    }),
    z.strictObject({
      ...metadata,
      family: z.literal("flows"),
      items: z.array(flowEntitySchema).max(100),
    }),
    z.strictObject({
      ...metadata,
      family: z.literal("changes"),
      items: z.array(occurrenceChangeEntitySchema).max(100),
    }),
    z.strictObject({
      ...metadata,
      family: z.literal("openTransactions"),
      items: z
        .array(
          transactionEntitySchema.extend({
            flowId: uuidSchema,
            historyId: z.null(),
          }),
        )
        .max(100),
    }),
    z.strictObject({
      ...metadata,
      family: z.literal("history"),
      items: z.array(historyEntitySchema).max(100),
    }),
  ])
  .refine((value) =>
    value.items.every(
      (row, index) =>
        row.budgetId === value.budgetId &&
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
export type BudgetOccurrenceFamily = z.infer<
  typeof budgetOccurrenceFamilySchema
>;
export type BudgetOccurrencePageRequest = z.infer<
  typeof budgetOccurrencePageRequestSchema
>;
export type BudgetOccurrencePage = z.infer<typeof budgetOccurrencePageSchema>;

export function matchesBudgetOccurrencePage(
  request: unknown,
  result: unknown,
): boolean {
  const expected = budgetOccurrencePageRequestSchema.safeParse(request);
  const actual = budgetOccurrencePageSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.family === actual.data.family &&
    expected.data.afterId === actual.data.afterId &&
    (expected.data.expectedScopeRevision === null ||
      expected.data.expectedScopeRevision === actual.data.scopeRevision)
  );
}

const progressSchema = z.strictObject({
  received: countSchema,
  totalCount: countSchema.nullable(),
});
export type BudgetOccurrenceProgress = z.infer<typeof progressSchema>;
/** Exact counts and advancing cursors bound traversal without imposing a total resource quota. */
export function advanceBudgetOccurrencePage(
  request: BudgetOccurrencePageRequest,
  page: BudgetOccurrencePage,
  input: BudgetOccurrenceProgress,
) {
  const progress = progressSchema.parse(input);
  if (!matchesBudgetOccurrencePage(request, page))
    throw new DomainError("invalid_input");
  if (
    request.afterId === null
      ? progress.received !== 0 || progress.totalCount !== null
      : progress.received === 0 || progress.totalCount === null
  )
    throw new DomainError("invalid_input");
  const received = progress.received + page.items.length;
  if (
    (progress.totalCount !== null && progress.totalCount !== page.totalCount) ||
    !Number.isSafeInteger(received) ||
    received > page.totalCount ||
    (page.nextAfterId === null
      ? received !== page.totalCount
      : received >= page.totalCount)
  )
    throw new DomainError("invalid_input");
  return {
    progress: { received, totalCount: page.totalCount },
    next:
      page.nextAfterId === null
        ? null
        : {
            budgetId: page.budgetId,
            family: page.family,
            afterId: page.nextAfterId,
            expectedScopeRevision: page.scopeRevision,
          },
  };
}

/** Only complete families with one current authority/revision become a usable snapshot. */
export function assembleBudgetOccurrencePages(
  budgetInput: string,
  pageInput: readonly BudgetOccurrencePage[],
) {
  const budgetId = uuidSchema.parse(budgetInput);
  const pages = z.array(budgetOccurrencePageSchema).min(1).parse(pageInput);
  const first = pages[0]!;
  if (
    pages.some(
      (page) =>
        page.budgetId !== budgetId ||
        page.permission !== first.permission ||
        page.scopeRevision !== first.scopeRevision,
    )
  )
    throw new DomainError("invalid_input");
  const collections = budgetOccurrenceFamilySchema.options.map((family) => {
    const selected = pages.filter((page) => page.family === family);
    if (selected.length === 0) throw new DomainError("invalid_input");
    let request: BudgetOccurrencePageRequest | null = {
      budgetId,
      family,
      afterId: null,
      expectedScopeRevision: first.scopeRevision,
    };
    let progress: BudgetOccurrenceProgress = { received: 0, totalCount: null };
    for (const page of selected) {
      if (request === null) throw new DomainError("invalid_input");
      const advanced = advanceBudgetOccurrencePage(request, page, progress);
      request = advanced.next;
      progress = advanced.progress;
    }
    if (request !== null) throw new DomainError("invalid_input");
    return [
      family,
      selected.flatMap<BudgetOccurrencePage["items"][number]>(
        (page) => page.items,
      ),
    ] as const;
  });
  return budgetOccurrencesSchema.parse({
    budgetId,
    permission: first.permission,
    scopeRevision: first.scopeRevision,
    ...Object.fromEntries(collections),
  });
}
