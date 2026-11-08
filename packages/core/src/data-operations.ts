import { z } from "zod";

/** Native and hosted transports implement only these named data operations. */
export const dataOperationSchema = z.enum([
  "bootstrap",
  "bootstrap.refresh",
  "budget.list",
  "account.list",
  "account-deletion.read",
  "category.list",
  "category-deletion.read",
  "flow.list",
  "flow-deletion.read",
  "schedule-deletion.read",
  "schedule-timing.read",
  "flow-schedule-overview.read",
  "budget-occurrences.read",
  "history-transactions.read",
  "budget-ownership.read",
  "changes.read",
  "budget.mutate",
  "onboarding.mutate",
  "budget-navigation.read",
  "budget-navigation.mutate",
  "account.mutate",
  "category.mutate",
  "flow.mutate",
  "transaction.mutate",
  "occurrence.mutate",
  "resolution.mutate",
  "job.read",
  "job.mutate",
  "search.mutate",
  "backup.read",
  "backup.mutate",
  "backup.list",
  "backup.jobs",
  "backup.download.mutate",
  "backup.export.read",
  "personal.export.read",
  "personal.export.mutate",
  "restore.stage.mutate",
  "restore.commit.mutate",
  "restore.result.read",
  "restore.admission.read",
  "recovery-key.read",
  "recovery-key.mutate",
  "recovery-key.rotate.mutate",
]);
export type DataOperation = z.infer<typeof dataOperationSchema>;

export function isDataMutation(operation: DataOperation): boolean {
  return operation.endsWith(".mutate");
}
