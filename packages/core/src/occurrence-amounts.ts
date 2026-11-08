import { z } from "zod";
import {
  minorUnitsSchema,
  nonnegativeMinorUnitsSchema,
  sumMinorUnits,
  uuidSchema,
} from "./primitives.js";

export const transactionSchema = z.strictObject({
  id: uuidSchema,
  amount: minorUnitsSchema,
  balanceState: z.enum(["applied", "deferred"]),
});
export type Transaction = z.infer<typeof transactionSchema>;
export const occurrenceStatusSchema = z.enum([
  "scheduled",
  "pending",
  "resolved",
  "deleted",
]);
export const amountInputSchema = z
  .strictObject({
    amount: nonnegativeMinorUnitsSchema,
    direction: z.enum(["income", "expense", "transfer"]),
    status: occurrenceStatusSchema,
    transactions: z.array(transactionSchema),
    actualAmount: minorUnitsSchema.nullable(),
  })
  .refine(
    (value) => value.status !== "resolved" || value.actualAmount !== null,
  );
export type AmountInput = z.infer<typeof amountInputSchema>;

export function calculateOccurrenceAmounts(input: AmountInput) {
  const value = amountInputSchema.parse(input);
  const sign = value.direction === "income" ? 1 : -1;
  const signed = (magnitude: number) =>
    magnitude === 0 ? 0 : sign * magnitude;
  const transactionTotal = sumMinorUnits(
    value.transactions.map((transaction) => Math.abs(transaction.amount)),
  );
  const plannedAmount = signed(value.amount);
  if (value.status === "deleted")
    return {
      plannedAmount,
      transactionTotal,
      effectiveAmount: 0,
      remainingAmount: 0,
      balanceAmount: 0,
      projectedAmount: 0,
    };
  if (value.status === "resolved")
    return {
      plannedAmount,
      transactionTotal,
      effectiveAmount: value.actualAmount!,
      remainingAmount: 0,
      balanceAmount: value.actualAmount!,
      projectedAmount: 0,
    };
  const applied = sumMinorUnits(
    value.transactions
      .filter((transaction) => transaction.balanceState === "applied")
      .map((transaction) => Math.abs(transaction.amount)),
  );
  const effectiveAmount = signed(Math.max(value.amount, transactionTotal));
  const remainingAmount = signed(Math.max(0, value.amount - transactionTotal));
  return {
    plannedAmount,
    transactionTotal,
    effectiveAmount,
    remainingAmount,
    balanceAmount: remainingAmount,
    projectedAmount: signed(Math.max(value.amount, transactionTotal) - applied),
  };
}
export function getEffectiveAmount(input: AmountInput): number {
  return calculateOccurrenceAmounts(input).effectiveAmount;
}
export function projectedRunningAmount(input: AmountInput): number {
  return calculateOccurrenceAmounts(input).projectedAmount;
}
