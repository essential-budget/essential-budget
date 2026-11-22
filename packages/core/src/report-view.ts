import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { occurrenceSchema } from "./occurrences.js";
import {
  initialCategoryRecords,
  optimisticCategoryRows,
} from "./category-state.js";
import type { AccountEntity } from "./accounts.js";
import {
  createDefaultCategoryColor,
  defaultHistoryCategoryColor,
} from "./category-color.js";
import { freezeHistoryEntity } from "./history-view.js";
import {
  presentBudgetReportOccurrences,
  type BudgetReportPresentation,
} from "./occurrence-presentation.js";
import type { OccurrenceView } from "./occurrence-state.js";
import { reportEvents } from "./report-data.js";

function label(row: Pick<AccountEntity, "id" | "name" | "iconName">) {
  return Object.freeze({ id: row.id, name: row.name, iconName: row.iconName });
}
function accountLabel(
  row: Pick<AccountEntity, "id" | "name" | "iconName" | "type">,
) {
  return Object.freeze({ ...label(row), type: row.type });
}

/** Report labels retain recorded history independently of current entity definitions. */
export function createReportView(
  view: OccurrenceView,
  range: unknown,
  locale: string,
  dark: boolean,
) {
  const presentation = presentBudgetReportOccurrences(view, range, locale);
  return {
    ...presentation,
    rows: reportPresentationRows(view, presentation, dark),
  };
}

/** Internal display adapter shared by bounded reports and complete forecast preparation. */
export function reportPresentationRows(
  view: Pick<OccurrenceView, "data">,
  presentation: Omit<BudgetReportPresentation, "range">,
  dark: boolean,
) {
  const accounts = new Map(presentation.accounts.map((row) => [row.id, row]));
  const categoryRows = optimisticCategoryRows(
    initialCategoryRecords({
      budgetId: view.data.budgetId,
      permission: view.data.permission,
      scopeRevision: presentation.latestRevision,
      items: presentation.categories,
    }),
    [],
  );
  const categories = new Map(categoryRows.map((row) => [row.id, row]));
  const color = createDefaultCategoryColor(categoryRows, dark);
  const rows = reportEvents({
    openOccurrences: presentation.openOccurrences,
    history: presentation.history,
  }).map((event) => {
    if (event.kind === "history") {
      const history = freezeHistoryEntity(event.history);
      return Object.freeze({
        ...event,
        history,
        name: history.name,
        description: history.description,
        account: history.accountSnapshot,
        category: history.categorySnapshot,
        transfer: history.transferSnapshot,
        color: defaultHistoryCategoryColor(history.categorySnapshot, dark),
      });
    }
    const occurrence = parseFrozenOccurrenceValue(
      occurrenceSchema,
      event.occurrence,
    );
    // Shared complete snapshot and projection establish all same-budget references.
    const category = categories.get(occurrence.categoryId)!;
    return Object.freeze({
      ...event,
      occurrence,
      name: occurrence.name,
      description: occurrence.description,
      account: accountLabel(accounts.get(occurrence.accountId)!),
      category: Object.freeze({
        ...label(category),
        type: category.type,
        parent:
          category.parentId === null
            ? null
            : label(categories.get(category.parentId)!),
      }),
      transfer:
        occurrence.transferToAccountId === null
          ? null
          : accountLabel(accounts.get(occurrence.transferToAccountId)!),
      color: color(category),
    });
  });
  return Object.freeze(rows);
}
export type ReportView = ReturnType<typeof createReportView>;
export type ReportViewRow = ReportView["rows"][number];
