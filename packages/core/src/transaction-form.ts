import { z } from "zod";
import { budgetOccurrencesSchema } from "./budget-occurrences.js";
import { occurrenceFormBaseline } from "./occurrence-form.js";
import { currencyToMinorUnits, formatCurrency } from "./money.js";
import { DomainError } from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

const valueSchema = transactionEntitySchema.pick({
  date: true,
  amount: true,
  description: true,
});
const prefillSchema = z.union([valueSchema, transactionEntitySchema]);
export const transactionFormDraftSchema = z.strictObject({
  date: z.string(),
  amountText: z.string(),
  description: z.string(),
});
export type TransactionFormDraft = z.infer<typeof transactionFormDraftSchema>;
export type TransactionFormInput = z.infer<typeof valueSchema>;

/** Actual payment rows and effective posting context belong to one original complete read. */
export function transactionFormBaseline(
  snapshotInput: unknown,
  targetInput: unknown,
) {
  const data = budgetOccurrencesSchema.parse(snapshotInput);
  const occurrence = occurrenceFormBaseline(data, targetInput);
  const { flow, change } = occurrence;
  const posting = {
    accountId: change?.accountId ?? flow.accountId,
    transferToAccountId:
      change?.transferToAccountId === undefined
        ? flow.transferToAccountId
        : change.transferToAccountId,
  };
  const category = data.categories.find(
    (row) => row.id === (change?.categoryId ?? flow.categoryId),
  );
  const hasAccount = (id: string) => data.accounts.some((row) => row.id === id);
  if (!category || !hasAccount(posting.accountId))
    throw new DomainError("missing_reference");
  if (category.type === "transfer") {
    if (
      posting.transferToAccountId === null ||
      posting.transferToAccountId === posting.accountId ||
      !hasAccount(posting.transferToAccountId)
    )
      throw new DomainError("invalid_input");
  } else if (posting.transferToAccountId !== null)
    throw new DomainError("invalid_input");
  return Object.freeze({
    occurrence,
    category: Object.freeze(category),
    posting: Object.freeze(posting),
    transactions: Object.freeze(
      data.openTransactions
        .filter(
          (row) =>
            row.flowId === occurrence.flowId &&
            row.scheduleId === occurrence.scheduleId &&
            row.position === occurrence.position,
        )
        .map((row) => Object.freeze(row)),
    ),
  });
}
export type TransactionFormBaseline = ReturnType<
  typeof transactionFormBaseline
>;

/** Inspection includes protected rows; only open applied manual rows can enter an editable draft. */
export function transactionFormEditable(input: unknown): boolean {
  const parsed = transactionEntitySchema.safeParse(input);
  if (!parsed.success) return false;
  const row = parsed.data;
  return (
    row.flowId !== null &&
    row.historyId === null &&
    row.source === "manual" &&
    row.sourceIdentity === null &&
    row.receiptId === null &&
    row.balanceState === "applied" &&
    row.version < Number.MAX_SAFE_INTEGER
  );
}

/** A null value opens a blank draft; prefill values are explicit, never read from the clock. */
export function initialTransactionForm(
  input: unknown,
  currency: string,
  locale: string,
): TransactionFormDraft {
  if (input === null) return { date: "", amountText: "", description: "" };
  const value = prefillSchema.parse(input);
  return {
    date: value.date,
    amountText: formatCurrency(value.amount, currency, locale),
    description: value.description ?? "",
  };
}

export function transactionFormInput(
  input: unknown,
  currency: string,
  locale: string,
): TransactionFormInput | null {
  const parsed = transactionFormDraftSchema.safeParse(input);
  if (!parsed.success) return null;
  let amount: number;
  try {
    amount = currencyToMinorUnits(parsed.data.amountText, currency, locale);
  } catch {
    return null;
  }
  const value = valueSchema.safeParse({
    date: parsed.data.date,
    amount,
    description: parsed.data.description.trim() || null,
  });
  return value.success && value.data.amount > 0 ? value.data : null;
}

export function transactionFormDirty(
  initial: TransactionFormDraft,
  current: TransactionFormDraft,
): boolean {
  return (
    JSON.stringify(transactionFormDraftSchema.parse(initial)) !==
    JSON.stringify(transactionFormDraftSchema.parse(current))
  );
}

/** Header Save ignores only a blank new draft; an open existing draft must remain valid. */
export function pendingTransactionForm(
  input: unknown,
  creating: boolean,
  currency: string,
  locale: string,
):
  | { status: "blank" }
  | { status: "invalid" }
  | { status: "valid"; value: TransactionFormInput } {
  const draft = transactionFormDraftSchema.safeParse(input);
  if (!draft.success) return { status: "invalid" };
  if (
    creating &&
    !draft.data.amountText.trim() &&
    !draft.data.description.trim()
  )
    return { status: "blank" };
  const value = transactionFormInput(draft.data, currency, locale);
  return value === null ? { status: "invalid" } : { status: "valid", value };
}
