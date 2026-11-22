import { z } from "zod";
import { historyEntitySchema } from "./history.js";
import { matchesResolutionReceipt } from "./resolution-receipt.js";
import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
  type ResolutionCommand,
} from "./resolutions.js";
import { transactionEntitySchema } from "./transactions.js";

const openBaseline = z.strictObject({
  history: z.null(),
  transactions: z.array(transactionEntitySchema),
});
const archivedBaseline = openBaseline.extend({ history: historyEntitySchema });

/** Original archival context survives refresh and reload; it never enters the RPC. */
export const resolutionMutationIntentSchema = z
  .discriminatedUnion("command", [
    resolutionCommandSchema.options[0].extend({ baseline: openBaseline }),
    resolutionCommandSchema.options[1].extend({ baseline: openBaseline }),
    resolutionCommandSchema.options[2].extend({ baseline: archivedBaseline }),
  ])
  .refine((intent) => {
    if (intent.expectedFlowVersion === Number.MAX_SAFE_INTEGER) return false;
    const { history, transactions } = intent.baseline;
    const sameTarget = (row: {
      budgetId: string;
      flowId: string | null;
      scheduleId: string;
      position: number;
    }) =>
      row.budgetId === intent.budgetId &&
      row.flowId === intent.flowId &&
      row.scheduleId === intent.scheduleId &&
      row.position === intent.position;
    if (
      intent.command === "occurrence.unresolve" &&
      (intent.expectedVersion === Number.MAX_SAFE_INTEGER ||
        intent.baseline.history.id !== intent.historyId ||
        intent.baseline.history.version !== intent.expectedVersion ||
        !sameTarget(intent.baseline.history))
    )
      return false;
    const ids = transactions.map((row) => row.id);
    return (
      new Set(ids).size === ids.length &&
      (history === null ||
        (history.transactionIds.length === ids.length &&
          history.transactionIds.every((id) => ids.includes(id)))) &&
      transactions.every(
        (row) =>
          sameTarget(row) &&
          row.version < Number.MAX_SAFE_INTEGER &&
          row.historyId === (history?.id ?? null) &&
          row.source === "manual" &&
          row.sourceIdentity === null &&
          row.receiptId === null &&
          row.balanceState === "applied",
      )
    );
  });
export type ResolutionMutationIntent = z.infer<
  typeof resolutionMutationIntentSchema
>;

export function resolutionMutationIntent(
  command: unknown,
  baseline: unknown,
): ResolutionMutationIntent {
  return resolutionMutationIntentSchema.parse({
    ...resolutionCommandSchema.parse(command),
    baseline,
  });
}

export function resolutionIntentCommand(input: unknown): ResolutionCommand {
  const intent = resolutionMutationIntentSchema.parse(input);
  return resolutionCommandSchema.parse(
    Object.fromEntries(
      Object.entries(intent).filter(([key]) => key !== "baseline"),
    ),
  );
}

/** Match complete original payment identities and values, never stale account balances. */
export function matchesResolutionIntent(
  intentInput: unknown,
  resultInput: unknown,
): boolean {
  const parsed = resolutionMutationIntentSchema.safeParse(intentInput);
  if (!parsed.success) return false;
  const intent = parsed.data;
  if (!matchesResolutionReceipt(resolutionIntentCommand(intent), resultInput))
    return false;
  const receipt = resolutionMutationResultSchema.parse(resultInput);
  const payments = receipt.entities
    .filter((row) => row.kind === "transaction")
    .map((row) => row.entity);
  const archived = receipt.entities.find((row) => row.kind === "history");
  if (
    payments.length !== intent.baseline.transactions.length ||
    !intent.baseline.transactions.every((previous) => {
      const saved = payments.find((row) => row.id === previous.id);
      return (
        saved !== undefined &&
        saved.version === previous.version + 1 &&
        saved.historyId === (archived?.entity.id ?? null) &&
        Object.entries(previous).every(
          ([field, value]) =>
            field === "version" ||
            field === "updatedAt" ||
            field === "historyId" ||
            Object.entries(saved).some(
              ([savedField, savedValue]) =>
                savedField === field && savedValue === value,
            ),
        )
      );
    })
  )
    return false;
  if (intent.command !== "occurrence.unresolve") return true;
  const history = intent.baseline.history;
  const accounts = receipt.entities.filter((row) => row.kind === "account");
  if (
    !intent.reverseBalance ||
    history.status === "deleted" ||
    history.amount === 0 ||
    history.transactionIds.length > 0
  )
    return accounts.length === 0;
  const ids = [history.accountId, history.transferToAccountId].filter(
    (id) => id !== null,
  );
  return (
    history.accountId !== null &&
    (history.transferSnapshot === null ||
      history.transferToAccountId !== null) &&
    accounts.length === ids.length &&
    accounts.every((row) => ids.includes(row.entity.id))
  );
}
