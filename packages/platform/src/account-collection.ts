import {
  initialAccountRecords,
  applyAccountRead,
  applyAccountReceipt,
  revokeAccountRecords,
  optimisticAccountRows,
  accountMutationResource,
  accountMutationsOverlap,
  accountCommandSchema,
  matchesAccountReceipt,
  type AccountListResult,
  type AccountMutationResult,
  type SessionContext,
  type AccountEntity,
  type AccountCommand,
  type AccountViewRow,
} from "@essential-budget/core";
import type { DataAdapter } from "./data-adapter.js";
import type { AccountMutationJournal } from "./account-journal.js";
import { createFinancialCollection } from "./financial-collection.js";

export function createAccountCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listAccounts" | "mutateAccount">;
  initial: AccountListResult;
  journal: AccountMutationJournal;
}) {
  return createFinancialCollection<
    Readonly<AccountEntity>,
    ReturnType<typeof initialAccountRecords>,
    AccountCommand,
    AccountMutationResult,
    AccountViewRow
  >({
    kind: "account",
    lifetime: input.lifetime,
    initial: input.initial,
    journal: input.journal,
    read: (budgetId, signal) =>
      input.data.listAccounts(input.context, { budgetId }, { signal }),
    write: (command, signal) =>
      input.data.mutateAccount(input.context, command, { signal }),
    domain: {
      command: accountCommandSchema,
      initial: initialAccountRecords,
      read: applyAccountRead,
      receipt: applyAccountReceipt,
      revoke: revokeAccountRecords,
      optimistic: optimisticAccountRows,
      resource: accountMutationResource,
      overlaps: accountMutationsOverlap,
      matches: matchesAccountReceipt,
    },
  });
}
export type AccountCollection = ReturnType<typeof createAccountCollection>;
