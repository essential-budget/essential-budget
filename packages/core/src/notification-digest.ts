import { z } from "zod";
import { retainedLabelSchema } from "./entity-fields.js";
import {
  countSchema,
  currencySchema,
  dateOnlySchema,
  DomainError,
  nonnegativeMinorUnitsSchema,
  sumMinorUnits,
  uuidSchema,
} from "./primitives.js";

const digestBudgetSchema = z.strictObject({
  kind: z.enum(["budget", "historical-budget"]),
  id: uuidSchema,
  name: retainedLabelSchema,
});
const digestFlowSchema = z.strictObject({
  kind: z.enum(["flow", "historical-flow"]),
  id: uuidSchema,
  name: retainedLabelSchema,
});
export const notificationDigestBillSchema = z.strictObject({
  budget: digestBudgetSchema,
  flow: digestFlowSchema,
  currency: currencySchema,
  amount: nonnegativeMinorUnitsSchema,
  dueDate: dateOnlySchema,
});
export type NotificationDigestBill = z.infer<
  typeof notificationDigestBillSchema
>;
export const notificationDigestTotalSchema = z.strictObject({
  currency: currencySchema,
  amount: nonnegativeMinorUnitsSchema,
});
export type NotificationDigestTotal = z.infer<
  typeof notificationDigestTotalSchema
>;
export const notificationDigestSchema = z.strictObject({
  version: z.literal(1),
  digestDate: dateOnlySchema,
  leadDays: countSchema,
  bills: z.array(notificationDigestBillSchema),
  totals: z.array(notificationDigestTotalSchema),
});
export type NotificationDigest = z.infer<typeof notificationDigestSchema>;

/** A multi-budget digest never adds amounts across currencies or uses exchange rates. */
export function notificationDigestTotals(
  input: unknown,
): NotificationDigestTotal[] {
  const parsed = z.array(notificationDigestBillSchema).safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const amounts = new Map<string, number>();
  for (const bill of parsed.data)
    amounts.set(
      bill.currency,
      sumMinorUnits([amounts.get(bill.currency) ?? 0, bill.amount]),
    );
  return [...amounts]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([currency, amount]) => ({ currency, amount }));
}

/** Retained snapshots are facts; callers must recheck current access before navigation. */
export function requireNotificationDigest(input: unknown): NotificationDigest {
  const parsed = notificationDigestSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const digest = parsed.data;
  for (const bill of digest.bills)
    if (
      bill.budget.kind === "historical-budget" &&
      bill.flow.kind !== "historical-flow"
    )
      throw new DomainError("invalid_input");
  const expected = notificationDigestTotals(digest.bills);
  if (
    digest.totals.length !== expected.length ||
    new Set(digest.totals.map((total) => total.currency)).size !==
      expected.length
  )
    throw new DomainError("invalid_input");
  for (const total of expected)
    if (
      !digest.totals.some(
        (stored) =>
          stored.currency === total.currency && stored.amount === total.amount,
      )
    )
      throw new DomainError("invalid_input");
  return digest;
}
