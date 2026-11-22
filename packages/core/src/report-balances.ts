import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { dateRangeSchema } from "./dates.js";
import { formatLocaleSchema } from "./localization.js";
import { occurrenceProjectionSchema } from "./occurrence-projection.js";
import type { Account, Occurrence } from "./occurrences.js";
import { calculateFlowRunningTotals } from "./planner.js";
import { DomainError, sumMinorUnits, uuidSchema } from "./primitives.js";
import { savedViewAccountReferencesSchema } from "./view-account-reference.js";

const balanceInputSchema = z.strictObject({
  budgetId: uuidSchema,
  accounts: z.array(accountEntitySchema),
  openOccurrences: occurrenceProjectionSchema.shape.openOccurrences,
});
function balanceRows(accounts: readonly Account[]) {
  return Object.freeze(
    accounts.map(({ id, balance }) =>
      Object.freeze({ accountId: id, balance }),
    ),
  );
}
function entryFor(
  occurrence: Occurrence,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
) {
  const ids =
    occurrence.direction === "transfer"
      ? [occurrence.accountId, occurrence.transferToAccountId!]
      : [occurrence.accountId];
  return Object.freeze({
    occurrence,
    changes: Object.freeze(
      ids.map((accountId) =>
        Object.freeze({
          accountId,
          amount: sumMinorUnits([
            after.get(accountId)!,
            -before.get(accountId)!,
          ]),
        }),
      ),
    ),
  });
}

/** Prepare one coherent complete open forecast; period selection never recalculates its balances. */
export function prepareReportBalances(input: unknown) {
  const data = parseFrozenOccurrenceValue(balanceInputSchema, input);
  if (
    new Set(data.accounts.map((row) => row.id)).size !== data.accounts.length ||
    new Set(
      data.openOccurrences.map((row) => `${row.scheduleId}:${row.position}`),
    ).size !== data.openOccurrences.length
  )
    throw new DomainError("duplicate_identity");
  if (
    data.accounts.some((row) => row.budgetId !== data.budgetId) ||
    data.openOccurrences.some(
      (row, index) =>
        index > 0 && row.payOnDate < data.openOccurrences[index - 1]!.payOnDate,
    )
  )
    throw new DomainError("invalid_input");
  const initial = data.accounts.map(({ id, name, balance }) => ({
    id,
    name,
    balance,
  }));
  const initialBalances = balanceRows(initial);
  let before = new Map(initial.map((row) => [row.id, row.balance]));
  const days: {
    date: string;
    balances: ReturnType<typeof balanceRows>;
    entries: ReturnType<typeof entryFor>[];
  }[] = [];
  const calculated = calculateFlowRunningTotals(data.openOccurrences, initial);
  for (const [index, row] of calculated.entries()) {
    const occurrence = data.openOccurrences[index]!;
    const after = new Map(
      row.balances.map((account) => [account.id, account.balance]),
    );
    const entry = entryFor(occurrence, before, after);
    const balances = balanceRows(row.balances);
    const day = days.at(-1);
    if (day?.date === occurrence.payOnDate) {
      day.balances = balances;
      day.entries.push(entry);
    } else {
      days.push({ date: occurrence.payOnDate, balances, entries: [entry] });
    }
    before = after;
  }
  return Object.freeze({
    budgetId: data.budgetId,
    accounts: Object.freeze(data.accounts),
    initialBalances,
    days: Object.freeze(
      days.map((day) =>
        Object.freeze({ ...day, entries: Object.freeze(day.entries) }),
      ),
    ),
  });
}
export type ReportBalances = ReturnType<typeof prepareReportBalances>;
const periodInputSchema = z.strictObject({
  range: dateRangeSchema,
  locale: formatLocaleSchema,
  hiddenAccounts: savedViewAccountReferencesSchema.default([]),
});
function dayIndex(days: ReportBalances["days"], date: string, after: boolean) {
  let low = 0,
    high = days.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const current = days[middle]!.date;
    if (current < date || (after && current === date)) low = middle + 1;
    else high = middle;
  }
  return low;
}
function point(
  date: string,
  balances: ReportBalances["initialBalances"],
  accountIds: readonly string[],
) {
  const lookup = new Map(balances.map((row) => [row.accountId, row.balance]));
  const visible = accountIds.map((accountId) =>
    Object.freeze({ accountId, balance: lookup.get(accountId)! }),
  );
  return Object.freeze({
    date,
    balances: Object.freeze(visible),
    total: sumMinorUnits(visible.map((row) => row.balance)),
  });
}

/** Select inclusive periods with carried balances and active scoped account visibility. */
export function reportBalancePeriod(
  prepared: ReportBalances,
  options: unknown,
) {
  const { range, locale, hiddenAccounts } = periodInputSchema.parse(options);
  const hidden = new Set(
    hiddenAccounts
      .filter(
        (row) => row.kind === "account" && row.budgetId === prepared.budgetId,
      )
      .map((row) => row.accountId),
  );
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const visible = prepared.accounts
    .filter((row) => !hidden.has(row.id))
    .toSorted(
      (a, b) =>
        collator.compare(a.name, b.name) || a.id.localeCompare(b.id, "en"),
    );
  const accountIds = visible.map((row) => row.id);
  const first = dayIndex(prepared.days, range.start, false);
  const last = dayIndex(prepared.days, range.end, true);
  const before =
    first > 0 ? prepared.days[first - 1]!.balances : prepared.initialBalances;
  const selected = prepared.days.slice(first, last);
  const points = selected.map((day) =>
    point(day.date, day.balances, accountIds),
  );
  if (points[0]?.date !== range.start)
    points.unshift(point(range.start, before, accountIds));
  const finalPoint = points.at(-1)!;
  if (finalPoint.date !== range.end)
    points.push(Object.freeze({ ...finalPoint, date: range.end }));
  const starting = point(range.start, before, accountIds);
  const startById = new Map(
    starting.balances.map((row) => [row.accountId, row.balance]),
  );
  const endById = new Map(
    finalPoint.balances.map((row) => [row.accountId, row.balance]),
  );
  const entries = selected.flatMap((day) => day.entries);
  const accounts = visible.map((account) => {
    const startingBalance = startById.get(account.id)!;
    const endingBalance = endById.get(account.id)!;
    return Object.freeze({
      account,
      startingBalance,
      endingBalance,
      netChange: sumMinorUnits([endingBalance, -startingBalance]),
      events: Object.freeze(
        entries.flatMap((entry) => {
          const change = entry.changes.find(
            (row) => row.accountId === account.id,
          );
          return change
            ? [
                Object.freeze({
                  occurrence: entry.occurrence,
                  amount: change.amount,
                }),
              ]
            : [];
        }),
      ),
    });
  });
  return Object.freeze({
    budgetId: prepared.budgetId,
    range: Object.freeze(range),
    accounts: Object.freeze(accounts),
    points: Object.freeze(points),
    startingTotal: starting.total,
    endingTotal: finalPoint.total,
    netChange: sumMinorUnits([finalPoint.total, -starting.total]),
  });
}
export type ReportBalancePeriod = ReturnType<typeof reportBalancePeriod>;
