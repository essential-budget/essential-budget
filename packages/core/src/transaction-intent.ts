import { z } from "zod";
import { uuidSchema } from "./primitives.js";
import { matchesTransactionReceipt } from "./transaction-receipt.js";
import {
  transactionCommandSchema,
  transactionEntitySchema,
  transactionMutationResultSchema,
  type TransactionCommand,
  type TransactionEntity,
} from "./transactions.js";

const postingSchema = z
  .strictObject({
    accountId: uuidSchema,
    transferToAccountId: uuidSchema.nullable(),
  })
  .refine((value) => value.accountId !== value.transferToAccountId);
const createBaseline = z.strictObject({
  transaction: z.null(),
  posting: postingSchema,
});
const existingBaseline = createBaseline.extend({
  transaction: transactionEntitySchema,
});

/** Original payment and effective occurrence accounts survive exact retry and never enter the RPC. */
export const transactionMutationIntentSchema = z
  .discriminatedUnion("command", [
    transactionCommandSchema.options[0].extend({ baseline: createBaseline }),
    transactionCommandSchema.options[1].extend({ baseline: existingBaseline }),
    transactionCommandSchema.options[2].extend({ baseline: existingBaseline }),
  ])
  .refine((intent) => {
    if (intent.expectedFlowVersion === Number.MAX_SAFE_INTEGER) return false;
    if (intent.command === "transaction.create") return true;
    const original = intent.baseline.transaction;
    return (
      intent.expectedVersion < Number.MAX_SAFE_INTEGER &&
      original.id === intent.transactionId &&
      original.version === intent.expectedVersion &&
      original.budgetId === intent.budgetId &&
      original.flowId === intent.flowId &&
      original.scheduleId === intent.scheduleId &&
      original.position === intent.position &&
      original.source === "manual" &&
      original.sourceIdentity === null &&
      original.receiptId === null &&
      original.historyId === null &&
      original.balanceState === "applied"
    );
  });
export type TransactionMutationIntent = z.infer<
  typeof transactionMutationIntentSchema
>;

export function transactionMutationIntent(
  command: unknown,
  baseline: unknown,
): TransactionMutationIntent {
  return transactionMutationIntentSchema.parse({
    ...transactionCommandSchema.parse(command),
    baseline,
  });
}

export function transactionIntentCommand(input: unknown): TransactionCommand {
  const intent = transactionMutationIntentSchema.parse(input);
  return transactionCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(([key]) => key !== "baseline"),
    ),
  );
}

/** Match original unchanged fields and posting membership, never stale balances or account versions. */
export function matchesTransactionIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const parsed = transactionMutationIntentSchema.safeParse(intentInput);
  if (!parsed.success) return false;
  const intent = parsed.data;
  if (!matchesTransactionReceipt(transactionIntentCommand(intent), resultInput))
    return false;
  const receipt = transactionMutationResultSchema.parse(resultInput);
  if (intent.command === "transaction.update") {
    const previous = intent.baseline.transaction;
    const payment = receipt.entities.find(
      (entry) => entry.kind === "transaction",
    )!.entity;
    // Identity, next version, protected links and applied state already match both contracts.
    if (!matchesTransactionOriginal(previous, intent.patch, payment))
      return false;
  }
  const changed =
    intent.command === "transaction.create"
      ? intent.input.amount !== 0
      : intent.command === "transaction.delete"
        ? intent.baseline.transaction.amount !== 0
        : (intent.patch.amount ?? intent.baseline.transaction.amount) !==
          intent.baseline.transaction.amount;
  const accounts = receipt.entities.filter((entry) => entry.kind === "account");
  if (!changed) return accounts.length === 0;
  const { accountId, transferToAccountId } = intent.baseline.posting;
  return (
    accounts.length === (transferToAccountId === null ? 1 : 2) &&
    accounts.every(
      ({ entity }) =>
        entity.id === accountId || entity.id === transferToAccountId,
    )
  );
}

/** Original unchanged values are shared by individual and combined payment updates. */
export function matchesTransactionOriginal(
  previous: TransactionEntity,
  patch: Extract<
    TransactionCommand,
    { command: "transaction.update" }
  >["patch"],
  payment: TransactionEntity,
): boolean {
  return (
    payment.createdAt === previous.createdAt &&
    payment.date === (patch.date ?? previous.date) &&
    payment.amount === (patch.amount ?? previous.amount) &&
    payment.description ===
      (patch.description === undefined
        ? previous.description
        : patch.description)
  );
}
