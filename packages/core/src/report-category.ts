import { z } from "zod";
import { dateRangeSchema } from "./dates.js";
import { formatLocaleSchema } from "./localization.js";
import { sumMinorUnits } from "./primitives.js";
import type { ReportForecast } from "./report-forecast.js";
import type { ReportViewRow } from "./report-view.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

const categoryReportOptionsSchema = z.strictObject({
  range: dateRangeSchema,
  locale: formatLocaleSchema,
  hiddenAccounts: savedViewAccountReferencesSchema.default([]),
});
type Label = Pick<ReportViewRow["account"], "id" | "name" | "iconName">;
type Part = Label & {
  kind: "account" | "category" | "subcategory" | "flow" | "event";
  liveId: string | null;
};
export type CategoryReportNode = Readonly<
  Part & {
    key: string;
    amount: number;
    events: readonly ReportViewRow[];
    children: readonly CategoryReportNode[];
  }
>;
type MutableNode = Part & {
  key: string;
  events: ReportViewRow[];
  children: Map<string, MutableNode>;
};

function parts(
  row: ReportViewRow,
  flows: ReadonlyMap<string, ReportForecast["flows"][number]>,
  categories: ReadonlyMap<string, ReportForecast["categories"][number]>,
): Part[] {
  const archived = row.kind === "history";
  const accountId = archived ? row.history.accountId : row.occurrence.accountId;
  const categoryId = archived
    ? row.history.categoryId
    : row.occurrence.categoryId;
  const flowId = archived ? row.history.flowId : row.occurrence.flowId;
  const path: Part[] = [{ ...row.account, kind: "account", liveId: accountId }];
  if (row.category.parent) {
    path.push({
      ...row.category.parent,
      kind: "category",
      liveId:
        categoryId !== null &&
        categories.get(categoryId)?.parentId === row.category.parent.id
          ? row.category.parent.id
          : null,
    });
  }
  path.push(
    {
      id: row.category.id,
      name: row.category.name,
      iconName: row.category.iconName,
      kind: row.category.parent ? "subcategory" : "category",
      liveId: categoryId,
    },
    {
      id: archived
        ? row.history.scheduleSnapshot.flowId
        : row.occurrence.flowId,
      name: archived ? row.name : flows.get(row.occurrence.flowId)!.name,
      iconName: null,
      kind: "flow",
      liveId: flowId,
    },
    {
      id: row.key,
      name: row.name,
      iconName: null,
      kind: "event",
      liveId: archived ? null : row.key,
    },
  );
  return path;
}

function freezeNodes(
  nodes: ReadonlyMap<string, MutableNode>,
  collator: Intl.Collator,
): readonly CategoryReportNode[] {
  const result = [...nodes.values()].map((node) =>
    Object.freeze({
      kind: node.kind,
      id: node.id,
      name: node.name,
      iconName: node.iconName,
      liveId: node.liveId,
      key: node.key,
      amount: sumMinorUnits(node.events.map((row) => Math.abs(row.amount))),
      events: Object.freeze(node.events),
      children: freezeNodes(node.children, collator),
    }),
  );
  result.sort((a, b) => {
    if (a.kind === "account" && b.kind === "account")
      return (
        collator.compare(a.name, b.name) || a.key.localeCompare(b.key, "en")
      );
    if (a.kind === "event" && b.kind === "event")
      return (
        a.events[0]!.payOnDate.localeCompare(b.events[0]!.payOnDate, "en") ||
        a.key.localeCompare(b.key, "en")
      );
    // Retain subcategory groups before direct category flows.
    if (a.kind !== b.kind) return a.kind === "subcategory" ? -1 : 1;
    return (
      b.amount - a.amount ||
      collator.compare(a.name, b.name) ||
      a.key.localeCompare(b.key, "en")
    );
  });
  return Object.freeze(result);
}

/** Group an already coherent forecast without regenerating schedules or replacing archived labels. */
export function prepareCategoryReport(
  forecast: ReportForecast,
  optionsInput: unknown,
) {
  const { range, locale, hiddenAccounts } =
    categoryReportOptionsSchema.parse(optionsInput);
  const accounts = new Set(forecast.accounts.map((account) => account.id));
  const hidden = new Set(
    hiddenAccounts
      .filter(
        (reference) =>
          reference.kind === "account" &&
          reference.budgetId === forecast.budgetId &&
          accounts.has(reference.accountId),
      )
      .map((reference) => reference.accountId),
  );
  const events = forecast.rows.filter((row) => {
    const liveAccountId =
      row.kind === "history" ? row.history.accountId : row.occurrence.accountId;
    return (
      row.direction === "expense" &&
      row.status !== "deleted" &&
      row.payOnDate >= range.start &&
      row.payOnDate <= range.end &&
      (liveAccountId === null || !hidden.has(liveAccountId))
    );
  });
  const flows = new Map(forecast.flows.map((flow) => [flow.id, flow]));
  const categories = new Map(
    forecast.categories.map((category) => [category.id, category]),
  );
  const roots = new Map<string, MutableNode>();
  for (const row of events) {
    let children = roots;
    const path: string[] = [];
    for (const part of parts(row, flows, categories)) {
      // Identity and recorded label are both required; names never establish a join.
      const identity = JSON.stringify([
        part.kind,
        part.id,
        part.name,
        part.iconName,
        part.liveId,
      ]);
      path.push(identity);
      let node = children.get(identity);
      if (!node) {
        node = {
          ...part,
          key: JSON.stringify(path),
          events: [],
          children: new Map(),
        };
        children.set(identity, node);
      }
      node.events.push(row);
      children = node.children;
    }
  }
  return Object.freeze({
    range: Object.freeze(range),
    totalAmount: sumMinorUnits(events.map((row) => Math.abs(row.amount))),
    events: Object.freeze(events),
    nodes: freezeNodes(
      roots,
      new Intl.Collator(locale, { sensitivity: "base" }),
    ),
  });
}
export type CategoryReport = ReturnType<typeof prepareCategoryReport>;
