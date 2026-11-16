import { z } from "zod";
import {
  dataOperationSchema,
  isDataMutation,
  type DataOperation,
} from "@essential-budget/core";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { databaseFailure } from "./database-errors.js";

const configurationSchema = z.strictObject({
  projectReference: z.string().regex(/^[a-z]{20}$/),
  publishableKey: z
    .string()
    .max(512)
    .regex(/^sb_publishable_[A-Za-z0-9_-]{20,}$/),
  userId: uuidSchema,
});
export function hostedDataConfiguration(
  input: unknown,
): z.infer<typeof configurationSchema> {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
const rpcNames = {
  bootstrap: "fn_session_bootstrap",
  "bootstrap.refresh": "fn_session_bootstrap",
  "budget.list": "fn_budgets_read",
  "home-dashboard.read": "fn_home_dashboard_read",
  "budget-members.read": "fn_budget_members_read",
  "notifications.read": "fn_notifications_read",
  "notification-read.mutate": "fn_notifications_mark_read",
  "instance-invitation.mutate": "fn_instance_invitation_mutate",
  "instance-invitations.read": "fn_instance_invitations_read",
  "instance-member.lookup": "fn_instance_member_lookup",
  "instance-member-reset-issue.mutate": "fn_instance_member_reset_issue",
  "instance-member-reset-issue.read": "fn_instance_member_reset_issue_read",
  "pending-budget-invitations.read": "fn_pending_budget_invitations_read",
  "invitation-blocks.read": "fn_invitation_blocks_read",
  "invitation-block.mutate": "fn_invitation_block_mutate",
  "budget-sharing-invitations.read": "fn_budget_sharing_invitations_read",
  "budget-invitation-cancel.mutate": "fn_budget_invitation_cancel",
  "budget-invitation-issue.mutate": "fn_budget_invitation_issue",
  "budget-invitation-role.mutate": "fn_budget_invitation_role_set",
  "budget-invitation-bind.mutate": "fn_budget_invitation_bind",
  "budget-invitation-response.mutate": "fn_budget_invitation_respond",
  "budget-member.mutate": "fn_budget_member_mutate",
  "budget-sharing-mode.mutate": "fn_budget_sharing_mode_set",
  "account.list": "fn_accounts_read",
  "account-deletion.read": "fn_account_deletion_read",
  "category-deletion.read": "fn_category_deletion_read",
  "flow-deletion.read": "fn_flow_deletion_read",
  "schedule-deletion.read": "fn_schedule_deletion_read",
  "schedule-timing.read": "fn_schedule_timing_read",
  "flow-schedule-overview.read": "fn_flow_schedule_overview_read",
  "budget-occurrences.read": "fn_budget_occurrences_read",
  "history-transactions.read": "fn_history_transactions_read",
  "history-search.read": "fn_history_search_read",
  "category.list": "fn_categories_read",
  "flow.list": "fn_flows_read",
  "budget-ownership.read": "fn_budget_ownership_read",
  "budget-deletion.read": "fn_budget_deletion_read",
  "changes.read": "fn_changes_read",
  "budget.mutate": "fn_budget_mutate",
  "onboarding.mutate": "fn_onboarding_complete",
  "timezone.mutate": "fn_timezone_mutate",
  "budget-navigation.read": "fn_budget_navigation_read",
  "budget-navigation.mutate": "fn_budget_navigation_mutate",
  "account.mutate": "fn_account_mutate",
  "category.mutate": "fn_category_mutate",
  "flow.mutate": "fn_flow_mutate",
  "flow-category-replacement.mutate": "fn_flow_category_replace",
  "flow-account-replacement.mutate": "fn_flow_account_replace",
  "transaction.mutate": "fn_transaction_mutate",
  "occurrence.mutate": "fn_occurrence_mutate",
  "occurrence-save.mutate": "fn_occurrence_save",
  "occurrence-move.mutate": "fn_occurrence_move",
  "occurrence-batch.mutate": "fn_occurrence_batch",
  "resolution.mutate": "fn_resolution_mutate",
  "history-deletion.mutate": "fn_history_delete",
  "job.read": "fn_job_read",
  "job.mutate": "fn_job_cancel",
  "search.mutate": "fn_search_reindex",
  "backup.read": "fn_backup_read",
  "backup.mutate": "fn_backup_create",
  "backup.list": "fn_backup_list",
  "backup.retained.list": "fn_retained_budgets_read",
  "backup.jobs": "fn_backup_jobs",
  "backup.download.mutate": "fn_backup_download",
  "backup.export.read": "fn_backup_download_metadata",
  "personal.export.read": "fn_personal_export",
  "personal.export.mutate": "fn_personal_export",
  "restore.stage.mutate": "fn_restore_stage",
  "restore.commit.mutate": "fn_restore_commit",
  "restore.result.read": "fn_restore_result",
  "restore.admission.read": "fn_restore_admission",
  "recovery-key.read": "fn_recovery_key_read",
  "recovery-key.mutate": "fn_recovery_key_enroll",
  "recovery-key.rotate.mutate": "fn_recovery_key_rotate",
} satisfies Record<DataOperation, string>;
export function hostedDataDestination(
  reference: string,
  operation: unknown,
): string {
  const parsed = dataOperationSchema.safeParse(operation);
  if (!parsed.success) throw new DomainError("invalid_input");
  return hostedFileOrigin(reference) + "/rest/v1/rpc/" + rpcNames[parsed.data];
}
const sqlFailureSchema = z.object({
  code: z.string().regex(/^[0-9A-Z]{5}$/),
  message: z.string(),
});
export function dataHttpFailure(
  status: number,
  body: unknown,
  operation: DataOperation,
): PlatformError {
  if (status === 401) return platformError("unauthenticated");
  if (status === 429) return platformError("retry_later");
  if (sqlFailureSchema.safeParse(body).success)
    return databaseFailure(body, {
      authority: "user",
      operation: isDataMutation(operation) ? "mutation" : "read",
    });
  if (status === 403) return platformError("denied");
  return platformError(
    isDataMutation(operation) ? "transport_outcome_unknown" : "retry_later",
  );
}
