import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import {
  backupOperationReceiptSchema,
  backupListRequestSchema,
  type BackupListRequest,
} from "./backups.js";
import {
  jobStatusSchema,
  jobCancellationResultSchema,
  jobCancelRequestSchema,
} from "./jobs.js";
import {
  recoveryKeyReadResultSchema,
  matchesRecoveryKeyRead,
} from "./recovery-enrollment.js";

/** Nonsecret creation intent; no financial contents or recovery material. */
export const budgetBackupIntentSchema = z.strictObject({
  requestId: uuidSchema,
  budgetId: uuidSchema,
});
export type BudgetBackupIntent = z.infer<typeof budgetBackupIntentSchema>;
export function requireBudgetBackupReceipt(
  intent: BudgetBackupIntent,
  value: unknown,
) {
  const request = budgetBackupIntentSchema.parse(intent),
    receipt = backupOperationReceiptSchema.parse(value);
  if (receipt.requestId !== request.requestId)
    throw new DomainError("invalid_input");
  return receipt;
}
export function requireBudgetBackupJob(
  value: unknown,
  budgetId: string,
  jobId: string,
) {
  uuidSchema.parse(budgetId);
  uuidSchema.parse(jobId);
  const job = jobStatusSchema.parse(value);
  if (
    job.id !== jobId ||
    job.kind !== "backup.generate" ||
    job.scope.kind !== "budget" ||
    job.scope.id !== budgetId
  )
    throw new DomainError("invalid_input");
  return job;
}
export function requireBudgetBackupCancellation(
  value: unknown,
  budgetId: string,
  request: z.infer<typeof jobCancelRequestSchema>,
) {
  const bound = jobCancelRequestSchema.parse(request),
    reply = jobCancellationResultSchema.parse(value);
  if (reply.requestId !== bound.requestId)
    throw new DomainError("invalid_input");
  return requireBudgetBackupJob(reply.job, budgetId, bound.jobId);
}
export function budgetBackupKeyState(value: unknown, budgetId: string) {
  uuidSchema.parse(budgetId);
  const result = recoveryKeyReadResultSchema.parse(value);
  if (!matchesRecoveryKeyRead({ budgetId }, result))
    throw new DomainError("invalid_input");
  return result.state;
}

/** One bounded UI page; more history remains available through the returned cursor. */
export function budgetBackupPageRequest(
  budgetId: string,
  cursor: BackupListRequest["cursor"] = null,
) {
  return backupListRequestSchema.parse({ budgetId, limit: 50, cursor });
}
