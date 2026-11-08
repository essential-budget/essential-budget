import { z } from "zod";
import { getDateRange } from "./dates.js";
import { DomainError, sumMinorUnits } from "./primitives.js";
import {
  accountSchema,
  occurrenceSchema,
  type Account,
  type Occurrence,
} from "./occurrences.js";

export function calculateFlowRunningTotals(
  input: readonly Occurrence[],
  initial: readonly Account[],
) {
  const events = z.array(occurrenceSchema).parse(input);
  const accounts = z.array(accountSchema).parse(initial);
  if (new Set(accounts.map((account) => account.id)).size !== accounts.length)
    throw new DomainError("duplicate_identity");
  return events.map((event) => {
    const source = accounts.find((account) => account.id === event.accountId);
    if (!source) throw new DomainError("missing_reference");
    source.balance = sumMinorUnits([source.balance, event.projectedAmount]);
    if (event.direction === "transfer") {
      const destination = accounts.find(
        (account) => account.id === event.transferToAccountId,
      );
      if (!destination || destination.id === source.id)
        throw new DomainError("missing_reference");
      destination.balance = sumMinorUnits([
        destination.balance,
        -event.projectedAmount,
      ]);
    }
    return { ...event, balances: accounts.map((account) => ({ ...account })) };
  });
}
export const plannerGroupingSchema = z.enum([
  "none",
  "week",
  "month",
  "quarter",
  "year",
  "pay-period",
]);
export type PlannerGrouping = z.infer<typeof plannerGroupingSchema>;

/** Header titles are localized by the caller from the stable group and start date. */
export function addFlowPlannerHeaders(
  input: readonly Occurrence[],
  grouping: PlannerGrouping,
) {
  const events = z.array(occurrenceSchema).parse(input);
  plannerGroupingSchema.parse(grouping);
  const result: (
    | { kind: "occurrence"; occurrence: Occurrence }
    | {
        kind: "header";
        start: string;
        grouping: PlannerGrouping;
        income: number;
        expense: number;
        difference: number;
      }
  )[] = [];
  let current: Extract<(typeof result)[number], { kind: "header" }> | undefined;
  const incomeDates = new Set(
    events
      .filter((event) => event.direction === "income")
      .map((event) => event.payOnDate),
  );
  for (const event of events) {
    const start =
      grouping === "none"
        ? null
        : grouping === "pay-period"
          ? incomeDates.has(event.payOnDate)
            ? event.payOnDate
            : null
          : getDateRange(event.payOnDate, grouping).start;
    if (start !== null && current?.start !== start) {
      current = {
        kind: "header",
        start,
        grouping,
        income: 0,
        expense: 0,
        difference: 0,
      };
      result.push(current);
    }
    if (current) {
      if (event.direction === "income")
        current.income = sumMinorUnits([current.income, event.effectiveAmount]);
      if (event.direction === "expense")
        current.expense = sumMinorUnits([
          current.expense,
          event.effectiveAmount,
        ]);
      current.difference = sumMinorUnits([current.income, current.expense]);
    }
    result.push({ kind: "occurrence", occurrence: event });
  }
  return result;
}
