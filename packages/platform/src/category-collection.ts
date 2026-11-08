import {
  initialCategoryRecords,
  applyCategoryRead,
  applyCategoryReceipt,
  revokeCategoryRecords,
  optimisticCategoryRows,
  categoryMutationResource,
  categoryMutationsOverlap,
  categoryCommandSchema,
  matchesCategoryReceipt,
  type CategoryListResult,
  type CategoryMutationResult,
  type SessionContext,
  type CategoryEntity,
  type CategoryCommand,
  type CategoryViewRow,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import type { CategoryMutationJournal } from "./category-journal.js";
import { createFinancialCollection } from "./financial-collection.js";

export function createCategoryCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listCategories" | "mutateCategory">;
  initial: CategoryListResult;
  journal: CategoryMutationJournal;
}) {
  return createFinancialCollection<
    Readonly<CategoryEntity>,
    ReturnType<typeof initialCategoryRecords>,
    CategoryCommand,
    CategoryMutationResult,
    CategoryViewRow
  >({
    kind: "category",
    lifetime: input.lifetime,
    initial: input.initial,
    journal: input.journal,
    read: (budgetId, signal) =>
      input.data.listCategories(input.context, { budgetId }, { signal }),
    write: (command, signal) =>
      input.data.mutateCategory(input.context, command, { signal }),
    domain: {
      command: categoryCommandSchema,
      initial: initialCategoryRecords,
      read: applyCategoryRead,
      receipt: applyCategoryReceipt,
      revoke: revokeCategoryRecords,
      optimistic: optimisticCategoryRows,
      resource: categoryMutationResource,
      overlaps: categoryMutationsOverlap,
      matches: matchesCategoryReceipt,
    },
  });
}
export type CategoryCollection = ReturnType<typeof createCategoryCollection>;
