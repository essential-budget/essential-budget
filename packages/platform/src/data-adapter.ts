import {
  budgetSharingModeCommandSchema,
  budgetSharingModeReceiptSchema,
  matchesBudgetSharingModeReceipt,
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
  matchesInstanceMemberResetIssueReceipt,
  instanceMemberLookupRequestSchema,
  instanceMemberLookupResultSchema,
  matchesInstanceMemberLookupResult,
  instanceInvitationsRequestSchema,
  instanceInvitationsPageSchema,
  matchesInstanceInvitationsPage,
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  matchesInstanceInvitationReceipt,
  budgetInvitationIssueCommandSchema,
  budgetInvitationIssueReceiptSchema,
  matchesBudgetInvitationIssueReceipt,
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
  matchesBudgetInvitationRoleReceipt,
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  matchesBudgetInvitationResponseReceipt,
  budgetInvitationBindCommandSchema,
  budgetInvitationBindReceiptSchema,
  matchesBudgetInvitationBindReceipt,
  invitationBlocksRequestSchema,
  invitationBlocksResultSchema,
  matchesInvitationBlocksRequest,
  invitationBlockCommandSchema,
  invitationBlockReceiptSchema,
  matchesInvitationBlockReceipt,
  budgetSharingInvitationsRequestSchema,
  budgetSharingInvitationsResultSchema,
  matchesBudgetSharingInvitationsRequest,
  budgetInvitationCancelCommandSchema,
  budgetInvitationCancelReceiptSchema,
  matchesBudgetInvitationCancelReceipt,
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
  matchesNotificationReadReceipt,
  notificationInboxRequestSchema,
  notificationInboxPageSchema,
  matchesNotificationInboxPage,
  pendingBudgetInvitationsRequestSchema,
  pendingBudgetInvitationsResultSchema,
  matchesPendingBudgetInvitationsRequest,
  budgetMemberCommandSchema,
  budgetMemberReceiptSchema,
  matchesBudgetMemberReceipt,
  budgetMembersRequestSchema,
  budgetMembersResultSchema,
  matchesBudgetMembersRequest,
  homeDashboardRequestSchema,
  homeDashboardResultSchema,
  matchesHomeDashboardRequest,
  retainedBudgetsRequestSchema,
  retainedBudgetsPageSchema,
  matchesRetainedBudgetsPage,
  budgetDeletionRequestSchema,
  budgetDeletionImpactSchema,
  matchesBudgetDeletionImpact,
  flowReferenceRequestSchema,
  flowReferenceListSchema,
  historySearchRequestSchema,
  historySearchPageSchema,
  matchesHistorySearchPage,
  historyTransactionsRequestSchema,
  historyTransactionPageSchema,
  matchesHistoryTransactionPage,
  budgetOccurrencesRequestSchema,
  budgetOccurrencePageSchema,
  matchesBudgetOccurrencePage,
  flowScheduleOverviewRequestSchema,
  flowScheduleOverviewSchema,
  matchesFlowScheduleOverview,
  scheduleTimingRequestSchema,
  scheduleTimingImpactSchema,
  matchesScheduleTimingImpact,
  scheduleDeletionRequestSchema,
  scheduleDeletionImpactSchema,
  matchesScheduleDeletionImpact,
  flowDeletionRequestSchema,
  flowDeletionImpactSchema,
  matchesFlowDeletionImpact,
  categoryDeletionRequestSchema,
  categoryDeletionImpactSchema,
  matchesCategoryDeletionImpact,
  accountDeletionRequestSchema,
  accountDeletionImpactSchema,
  matchesAccountDeletionImpact,
  budgetContentsRequestSchema,
  accountListResultSchema,
  categoryListResultSchema,
  flowListResultSchema,
  matchesBudgetContentsRequest,
} from "@essential-budget/core";
import {
  budgetOwnershipRequestSchema,
  budgetOwnershipSchema,
  matchesBudgetOwnership,
} from "@essential-budget/core/budget-ownership";
import {
  budgetNavigationSchema,
  budgetNavigationCommandSchema,
  budgetNavigationReceiptSchema,
  matchesBudgetNavigationReceipt,
} from "@essential-budget/core/budget-navigation";
import {
  onboardingCommandSchema,
  onboardingReceiptSchema,
  matchesOnboardingReceipt,
} from "@essential-budget/core/onboarding";
import {
  timezoneCommandSchema,
  timezoneReceiptSchema,
  matchesTimezoneReceipt,
} from "@essential-budget/core/timezone";
import {
  personalExportRequestSchema,
  personalExportResultSchema,
  requirePersonalExportResult,
} from "@essential-budget/core/personal-export";
import {
  restoreCommitRequestSchema,
  restoreCommitReceiptSchema,
  restoreJobReadRequestSchema,
  restoreJobResultSchema,
  requireRestoreJobResult,
} from "@essential-budget/core/restore-jobs";
import {
  restoreAdmissionSchema,
  requireRestoreAdmission,
} from "@essential-budget/core/restore-intent";
import {
  restoreStageRequestSchema,
  restoreStageResultSchema,
  requireRestoreStageResult,
} from "@essential-budget/core/restore-staging";
import {
  backupExportRequestSchema,
  backupExportResultSchema,
  requireBackupExportResult,
} from "@essential-budget/core/backup-export-metadata";
import {
  backupDownloadLeaseRequestSchema,
  backupDownloadLeaseResultSchema,
  requireBackupDownloadLease,
} from "@essential-budget/core/backup-download-lease";
import {
  recoveryKeyRotationSchema,
  recoveryKeyRotationReceiptSchema,
  matchesRecoveryKeyRotation,
} from "@essential-budget/core/recovery-rotation";
import {
  recoveryKeyReadRequestSchema,
  recoveryKeyReadResultSchema,
  recoveryKeyEnrollmentSchema,
  recoveryKeyEnrollmentReceiptSchema,
  matchesRecoveryKeyRead,
  matchesRecoveryKeyEnrollment,
} from "@essential-budget/core/recovery-enrollment";
import {
  changeReadRequestSchema,
  changeReadResultSchema,
} from "@essential-budget/core/change-cursor";
import { matchesChangeRead } from "./change-read-policy.js";
import type { z } from "zod";
import {
  backupReadRequestSchema,
  backupGenerationSchema,
  backupCreateRequestSchema,
  backupOperationReceiptSchema,
  backupListRequestSchema,
  backupGenerationPageSchema,
  backupJobPageSchema,
  matchesBackupRead,
  matchesBackupGenerationPage,
  matchesBackupJobPage,
  bootstrapSchema,
  budgetCommandSchema,
  budgetMutationResultSchema,
  budgetListResultSchema,
  jobReadRequestSchema,
  jobStatusSchema,
  jobCancelRequestSchema,
  jobCancellationResultSchema,
  searchReindexRequestSchema,
  searchReindexReceiptSchema,
  isDataMutation,
  matchesBudgetReceipt,
  matchesAccountReceipt,
  matchesCategoryReceipt,
  matchesFlowReceipt,
  accountCommandSchema,
  accountMutationResultSchema,
  categoryCommandSchema,
  categoryMutationResultSchema,
  flowCommandSchema,
  flowMutationResultSchema,
  matchesTransactionReceipt,
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
  matchesOccurrenceMoveReceipt,
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
  matchesOccurrenceBatchReceipt,
  historyDeletionCommandSchema,
  historyDeletionResultSchema,
  matchesHistoryDeletionReceipt,
  flowCategoryReplacementCommandSchema,
  flowCategoryReplacementResultSchema,
  matchesFlowCategoryReplacementReceipt,
  flowAccountReplacementCommandSchema,
  flowAccountReplacementResultSchema,
  matchesFlowAccountReplacementReceipt,
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
  matchesOccurrenceSaveReceipt,
  transactionCommandSchema,
  transactionMutationResultSchema,
  occurrenceCommandSchema,
  occurrenceMutationResultSchema,
  matchesResolutionReceipt,
  resolutionCommandSchema,
  resolutionMutationResultSchema,
  connectionContextSchema,
  sessionContextSchema,
  sameConnection,
  type ConnectionContext,
  type SessionContext,
  type DataOperation,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import { readHistorySearch } from "./history-search-read.js";
import { readHistoryTransactions } from "./history-transaction-read.js";
import { readBudgetOccurrenceSnapshot } from "./budget-occurrence-read.js";
import { transportFailure } from "./database-errors.js";
import {
  dataRequestTimeout,
  dataTimeout,
  matchesDataReceipt,
  matchesJobResponse,
} from "./data-policy.js";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  CapabilityOptions as OperationOptions,
  BackupManagementCapability,
  RestoreStagingCapability,
  RestoreJobsCapability,
  RestoreAdmissionCapability,
  PersonalExportsCapability,
  BackupDownloadLeaseCapability,
  BackupExportMetadataCapability,
  JobCapability,
  RecoveryKeysCapability,
} from "./capability-contracts.js";

export interface DataTransport {
  execute(call: {
    operation: DataOperation;
    context: Readonly<ConnectionContext> | Readonly<SessionContext>;
    request: unknown;
    signal: AbortSignal;
    // Called immediately before the first effect that could commit a write.
    dispatched(): void;
  }): Promise<unknown>;
}

/** Shared validation, session isolation and cleanup for both concrete transports. */
export function createDataAdapter(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  transport: DataTransport;
  timeoutMs?: number;
}) {
  const selected = connectionContextSchema.safeParse(input.connection);
  if (!selected.success) throw platformError("invalid_input");
  const bound = Object.freeze(selected.data);
  const timeoutMs = dataTimeout(input.timeoutMs);
  const { scope, transport } = input;
  scope.captureConnection(bound);

  async function run<Output>(
    expected: ConnectionContext | SessionContext,
    operation: DataOperation,
    request: unknown,
    schema: z.ZodType<Output>,
    options: OperationOptions,
    requestId?: string,
  ): Promise<Output> {
    const mutation = isDataMutation(operation);
    const sessionRequired = operation !== "bootstrap";
    let dispatched = false;
    let timedOut = false;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const signals: AbortSignal[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let admission: { release(): void } | undefined;
    try {
      const parsedContext = sessionRequired
        ? sessionContextSchema.safeParse(expected)
        : connectionContextSchema.safeParse(expected);
      if (!parsedContext.success) throw platformError("invalid_input");
      const context = Object.freeze(parsedContext.data);
      if (!sameConnection(bound, context)) throw platformError("cancelled");
      const lease = sessionRequired
        ? scope.captureSession(sessionContextSchema.parse(context))
        : scope.captureConnection(context);
      signals.push(lease.signal);
      if (options.signal) signals.push(options.signal);
      for (const signal of signals) {
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) controller.abort();
      }
      if (controller.signal.aborted) throw platformError("cancelled");
      if (
        bound.mode !== "hosted" &&
        (operation === "bootstrap.refresh" ||
          operation.startsWith("onboarding.") ||
          operation === "timezone.mutate" ||
          operation.startsWith("budget-navigation.") ||
          operation === "budget-ownership.read" ||
          operation === "home-dashboard.read" ||
          operation === "budget-members.read" ||
          operation === "notifications.read" ||
          operation === "notification-read.mutate" ||
          operation === "instance-invitation.mutate" ||
          operation === "instance-invitations.read" ||
          operation === "instance-member.lookup" ||
          operation.startsWith("instance-member-reset-issue.") ||
          operation === "pending-budget-invitations.read" ||
          operation === "invitation-blocks.read" ||
          operation === "invitation-block.mutate" ||
          operation === "budget-sharing-invitations.read" ||
          operation === "budget-invitation-cancel.mutate" ||
          operation === "budget-invitation-issue.mutate" ||
          operation === "budget-invitation-role.mutate" ||
          operation === "budget-invitation-bind.mutate" ||
          operation === "budget-invitation-response.mutate" ||
          operation === "budget-member.mutate" ||
          operation === "budget-sharing-mode.mutate" ||
          operation === "budget-deletion.read" ||
          operation === "account-deletion.read" ||
          operation === "category-deletion.read" ||
          operation === "flow-deletion.read" ||
          operation === "schedule-deletion.read" ||
          operation === "schedule-timing.read" ||
          operation === "flow-schedule-overview.read" ||
          operation === "history-search.read" ||
          operation === "history-transactions.read" ||
          operation === "budget-occurrences.read" ||
          operation === "account.list" ||
          operation === "category.list" ||
          operation === "flow.list" ||
          operation.startsWith("backup.") ||
          operation.startsWith("restore.") ||
          operation.startsWith("personal.export.") ||
          operation.startsWith("recovery-key."))
      )
        throw platformError("capability_unavailable");
      admission = scope.acquireData(bound);
      const deadline = dataRequestTimeout(bound.mode, operation, timeoutMs);
      if (deadline !== undefined)
        timer = setTimeout(() => {
          if (!controller.signal.aborted) {
            timedOut = true;
            controller.abort();
          }
        }, deadline);
      const raw = await interruptible(
        transport.execute({
          operation,
          context,
          request,
          signal: controller.signal,
          dispatched: () => {
            if (controller.signal.aborted) throw platformError("cancelled");
            dispatched = true;
          },
        }),
        controller.signal,
      );
      if (controller.signal.aborted) throw platformError("cancelled");
      if (sessionRequired)
        scope.captureSession(sessionContextSchema.parse(context));
      else scope.captureConnection(context);
      const result = schema.safeParse(raw);
      if (!result.success)
        throw platformError(
          mutation ? "transport_outcome_unknown" : "retry_later",
        );
      if (
        (operation === "bootstrap" || operation === "bootstrap.refresh") &&
        bootstrapSchema.parse(result.data).mode !== bound.mode
      )
        throw platformError("capability_unavailable");
      if (
        operation === "budget-sharing-invitations.read" &&
        !matchesBudgetSharingInvitationsRequest(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "invitation-blocks.read" &&
        !matchesInvitationBlocksRequest(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("retry_later");
      if (
        (operation === "instance-member-reset-issue.mutate" ||
          operation === "instance-member-reset-issue.read") &&
        result.data !== null &&
        !matchesInstanceMemberResetIssueReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
          sessionContextSchema.parse(context).instanceId,
        )
      )
        throw platformError(
          mutation ? "transport_outcome_unknown" : "retry_later",
        );
      if (
        operation === "instance-member.lookup" &&
        !matchesInstanceMemberLookupResult(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
          sessionContextSchema.parse(context).instanceId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "instance-invitations.read" &&
        !matchesInstanceInvitationsPage(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
          sessionContextSchema.parse(context).instanceId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "notifications.read" &&
        !matchesNotificationInboxPage(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "pending-budget-invitations.read" &&
        !matchesPendingBudgetInvitationsRequest(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "budget-members.read" &&
        !matchesBudgetMembersRequest(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("retry_later");
      if (
        operation === "home-dashboard.read" &&
        !matchesHomeDashboardRequest(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "history-search.read" &&
        !matchesHistorySearchPage(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "history-transactions.read" &&
        !matchesHistoryTransactionPage(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "budget-occurrences.read" &&
        !matchesBudgetOccurrencePage(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "flow-schedule-overview.read" &&
        !matchesFlowScheduleOverview(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "schedule-timing.read" &&
        !matchesScheduleTimingImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "schedule-deletion.read" &&
        !matchesScheduleDeletionImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "flow-deletion.read" &&
        !matchesFlowDeletionImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "category-deletion.read" &&
        !matchesCategoryDeletionImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "account-deletion.read" &&
        !matchesAccountDeletionImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "backup.retained.list" &&
        !matchesRetainedBudgetsPage(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "budget-deletion.read" &&
        !matchesBudgetDeletionImpact(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "budget-ownership.read" &&
        !matchesBudgetOwnership(request, result.data)
      )
        throw platformError("retry_later");
      if (
        (operation === "account.list" ||
          operation === "category.list" ||
          operation === "flow.list") &&
        !matchesBudgetContentsRequest(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "budget-navigation.mutate" &&
        !matchesBudgetNavigationReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "onboarding.mutate" &&
        !matchesOnboardingReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "invitation-block.mutate" &&
        !matchesInvitationBlockReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-invitation-cancel.mutate" &&
        !matchesBudgetInvitationCancelReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-invitation-issue.mutate" &&
        !matchesBudgetInvitationIssueReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-invitation-role.mutate" &&
        !matchesBudgetInvitationRoleReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-invitation-bind.mutate" &&
        !matchesBudgetInvitationBindReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "instance-invitation.mutate" &&
        !matchesInstanceInvitationReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
          sessionContextSchema.parse(context).instanceId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "notification-read.mutate" &&
        !matchesNotificationReadReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-invitation-response.mutate" &&
        !matchesBudgetInvitationResponseReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-member.mutate" &&
        !matchesBudgetMemberReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget-sharing-mode.mutate" &&
        !matchesBudgetSharingModeReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "timezone.mutate" &&
        !matchesTimezoneReceipt(
          request,
          result.data,
          sessionContextSchema.parse(context).userId,
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "account.mutate" &&
        !matchesAccountReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "category.mutate" &&
        !matchesCategoryReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "flow.mutate" &&
        !matchesFlowReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "flow-account-replacement.mutate" &&
        !matchesFlowAccountReplacementReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "flow-category-replacement.mutate" &&
        !matchesFlowCategoryReplacementReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "history-deletion.mutate" &&
        !matchesHistoryDeletionReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "occurrence-batch.mutate" &&
        !matchesOccurrenceBatchReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "occurrence-move.mutate" &&
        !matchesOccurrenceMoveReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "occurrence-save.mutate" &&
        !matchesOccurrenceSaveReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "transaction.mutate" &&
        !matchesTransactionReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "resolution.mutate" &&
        !matchesResolutionReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "budget.mutate" &&
        !matchesBudgetReceipt(request, result.data)
      )
        throw platformError("transport_outcome_unknown");
      if (
        (operation === "job.read" || operation === "job.mutate") &&
        !matchesJobResponse(operation, request, result.data)
      ) {
        throw platformError(
          mutation ? "transport_outcome_unknown" : "retry_later",
        );
      }
      if (
        operation === "changes.read" &&
        !matchesChangeRead(request, result.data)
      )
        throw platformError("retry_later");
      if (
        operation === "recovery-key.read" &&
        !matchesRecoveryKeyRead(
          recoveryKeyReadRequestSchema.parse(request),
          recoveryKeyReadResultSchema.parse(result.data),
        )
      )
        throw platformError("retry_later");
      if (
        operation === "recovery-key.mutate" &&
        !matchesRecoveryKeyEnrollment(
          recoveryKeyEnrollmentSchema.parse(request),
          recoveryKeyEnrollmentReceiptSchema.parse(result.data),
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        operation === "recovery-key.rotate.mutate" &&
        !matchesRecoveryKeyRotation(
          recoveryKeyRotationSchema.parse(request),
          recoveryKeyRotationReceiptSchema.parse(result.data),
        )
      )
        throw platformError("transport_outcome_unknown");
      if (
        (operation === "backup.read" &&
          !matchesBackupRead(request, result.data)) ||
        (operation === "backup.list" &&
          !matchesBackupGenerationPage(request, result.data)) ||
        (operation === "backup.jobs" &&
          !matchesBackupJobPage(request, result.data))
      )
        throw platformError("retry_later");
      if (operation === "backup.export.read") {
        try {
          requireBackupExportResult(request, result.data);
        } catch {
          throw platformError("retry_later");
        }
      }
      if (operation === "restore.admission.read") {
        try {
          requireRestoreAdmission(request, result.data);
        } catch {
          throw platformError("retry_later");
        }
      }
      if (operation === "restore.result.read") {
        try {
          requireRestoreJobResult(
            request,
            result.data,
            sessionContextSchema.parse(context).userId,
          );
        } catch {
          throw platformError("retry_later");
        }
      }
      if (
        operation === "personal.export.read" ||
        operation === "personal.export.mutate"
      ) {
        try {
          requirePersonalExportResult(
            request,
            result.data,
            sessionContextSchema.parse(context).userId,
          );
        } catch {
          throw platformError(
            mutation ? "transport_outcome_unknown" : "retry_later",
          );
        }
      } else if (operation === "restore.stage.mutate") {
        try {
          requireRestoreStageResult(request, result.data);
        } catch {
          throw platformError("transport_outcome_unknown");
        }
      } else if (operation === "backup.download.mutate") {
        try {
          requireBackupDownloadLease(request, result.data);
        } catch {
          throw platformError("transport_outcome_unknown");
        }
      } else if (requestId !== undefined) {
        if (!matchesDataReceipt(result.data, requestId))
          throw platformError("transport_outcome_unknown");
      }
      return result.data;
    } catch (error) {
      const failure = platformErrorSchema.safeParse(error);
      if (
        controller.signal.aborted ||
        (failure.success && failure.data.code === "cancelled")
      )
        throw transportFailure({
          operation: mutation ? "mutation" : "read",
          dispatched,
          cancelled: !timedOut,
          ...(requestId === undefined ? {} : { requestId }),
        });
      if (failure.success) throw platformError(failure.data.code, requestId);
      throw transportFailure({
        operation: mutation ? "mutation" : "read",
        dispatched,
        cancelled: false,
        ...(requestId === undefined ? {} : { requestId }),
      });
    } finally {
      clearTimeout(timer);
      for (const signal of signals) signal.removeEventListener("abort", abort);
      controller.abort();
      admission?.release();
    }
  }

  function mutation<
    Input extends { requestId: string },
    Output extends { requestId: string },
  >(
    operation: Extract<DataOperation, `${string}.mutate`>,
    requestSchema: z.ZodType<Input>,
    resultSchema: z.ZodType<Output>,
  ) {
    return (
      context: SessionContext,
      request: Input,
      options: OperationOptions = {},
    ): Promise<Output> => {
      const parsed = requestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        operation,
        parsed.data,
        resultSchema,
        options,
        parsed.data.requestId,
      );
    };
  }
  const jobs: JobCapability = {
    read(context, request, options = {}) {
      const parsed = jobReadRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(context, "job.read", parsed.data, jobStatusSchema, options);
    },
    cancel: mutation(
      "job.mutate",
      jobCancelRequestSchema,
      jobCancellationResultSchema,
    ),
  };
  const personalExports: PersonalExportsCapability = {
    execute(context, request, options = {}) {
      const parsed = personalExportRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        parsed.data.operation === "read" || parsed.data.operation === "context"
          ? "personal.export.read"
          : "personal.export.mutate",
        parsed.data,
        personalExportResultSchema,
        options,
        parsed.data.operation === "begin" ? parsed.data.requestId : undefined,
      );
    },
  };
  const restoreAdmission: RestoreAdmissionCapability = {
    resolve(context, request, options = {}) {
      const parsed = restoreCommitRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "restore.admission.read",
        parsed.data,
        restoreAdmissionSchema,
        options,
      );
    },
  };
  const restoreJobs: RestoreJobsCapability = {
    commit: mutation(
      "restore.commit.mutate",
      restoreCommitRequestSchema,
      restoreCommitReceiptSchema,
    ),
    read(context, request, options = {}) {
      const parsed = restoreJobReadRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "restore.result.read",
        parsed.data,
        restoreJobResultSchema,
        options,
      );
    },
  };
  const restoreStaging: RestoreStagingCapability = {
    stage(context, request, options = {}) {
      const parsed = restoreStageRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "restore.stage.mutate",
        parsed.data,
        restoreStageResultSchema,
        options,
        parsed.data.operation === "begin" ? parsed.data.requestId : undefined,
      );
    },
  };
  const backupExports: BackupExportMetadataCapability = {
    read(context, request, options = {}) {
      const parsed = backupExportRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.export.read",
        parsed.data,
        backupExportResultSchema,
        options,
      );
    },
  };
  const backupDownloads: BackupDownloadLeaseCapability = {
    lease(context, request, options = {}) {
      const parsed = backupDownloadLeaseRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.download.mutate",
        parsed.data,
        backupDownloadLeaseResultSchema,
        options,
        parsed.data.operation === "begin" ? parsed.data.requestId : undefined,
      );
    },
  };
  const backups: BackupManagementCapability = {
    read(context, request, options = {}) {
      const parsed = backupReadRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.read",
        parsed.data,
        backupGenerationSchema,
        options,
      );
    },
    create: mutation(
      "backup.mutate",
      backupCreateRequestSchema,
      backupOperationReceiptSchema,
    ),
    list(context, request, options = {}) {
      const parsed = backupListRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.list",
        parsed.data,
        backupGenerationPageSchema,
        options,
      );
    },
    jobs(context, request, options = {}) {
      const parsed = backupListRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.jobs",
        parsed.data,
        backupJobPageSchema,
        options,
      );
    },
  };
  const recoveryKeys: RecoveryKeysCapability = {
    read(context, request, options = {}) {
      const parsed = recoveryKeyReadRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "recovery-key.read",
        parsed.data,
        recoveryKeyReadResultSchema,
        options,
      );
    },
    enroll: mutation(
      "recovery-key.mutate",
      recoveryKeyEnrollmentSchema,
      recoveryKeyEnrollmentReceiptSchema,
    ),
    rotate: mutation(
      "recovery-key.rotate.mutate",
      recoveryKeyRotationSchema,
      recoveryKeyRotationReceiptSchema,
    ),
  };
  return {
    backupDownloads,
    backupExports,
    restoreStaging,
    restoreJobs,
    restoreAdmission,
    personalExports,
    backups,
    recoveryKeys,
    jobs,
    requestReindex: mutation(
      "search.mutate",
      searchReindexRequestSchema,
      searchReindexReceiptSchema,
    ),
    bootstrap: (context: ConnectionContext, options: OperationOptions = {}) =>
      run(context, "bootstrap", undefined, bootstrapSchema, options),
    refreshBootstrap: (
      context: SessionContext,
      options: OperationOptions = {},
    ) => run(context, "bootstrap.refresh", undefined, bootstrapSchema, options),
    readChanges(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = changeReadRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "changes.read",
        parsed.data,
        changeReadResultSchema,
        options,
      );
    },
    listBudgets: (context: SessionContext, options: OperationOptions = {}) =>
      run(context, "budget.list", {}, budgetListResultSchema, options),
    listAccounts(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetContentsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "account.list",
        parsed.data,
        accountListResultSchema,
        options,
      );
    },
    listCategories(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetContentsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "category.list",
        parsed.data,
        categoryListResultSchema,
        options,
      );
    },
    listFlows(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetContentsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "flow.list",
        parsed.data,
        flowListResultSchema,
        options,
      );
    },
    listFlowReferences(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = flowReferenceRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "flow.list",
        { budgetId: parsed.data.budgetId },
        flowReferenceListSchema(parsed.data),
        options,
      );
    },
    async readHistorySearch(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = historySearchRequestSchema.safeParse(request);
      if (!parsed.success) throw platformError("invalid_input");
      const result = await readHistorySearch(
        parsed.data,
        (request, signal) =>
          run(
            context,
            "history-search.read",
            request,
            historySearchPageSchema,
            { ...options, signal },
          ),
        options.signal,
      );
      scope.captureSession(sessionContextSchema.parse(context));
      return result;
    },
    async readHistoryTransactions(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = historyTransactionsRequestSchema.safeParse(request);
      if (!parsed.success) throw platformError("invalid_input");
      const result = await readHistoryTransactions(
        parsed.data,
        (request, signal) =>
          run(
            context,
            "history-transactions.read",
            request,
            historyTransactionPageSchema,
            { ...options, signal },
          ),
        options.signal,
      );
      scope.captureSession(sessionContextSchema.parse(context));
      return result;
    },
    async readBudgetOccurrences(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetOccurrencesRequestSchema.safeParse(request);
      if (!parsed.success) throw platformError("invalid_input");
      const result = await readBudgetOccurrenceSnapshot(
        parsed.data.budgetId,
        (request, signal) =>
          run(
            context,
            "budget-occurrences.read",
            request,
            budgetOccurrencePageSchema,
            { ...options, signal },
          ),
        options.signal,
      );
      scope.captureSession(sessionContextSchema.parse(context));
      return result;
    },
    readFlowScheduleOverview(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = flowScheduleOverviewRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "flow-schedule-overview.read",
        parsed.data,
        flowScheduleOverviewSchema,
        options,
      );
    },
    readScheduleTimingImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = scheduleTimingRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "schedule-timing.read",
        parsed.data,
        scheduleTimingImpactSchema,
        options,
      );
    },
    readScheduleDeletionImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = scheduleDeletionRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "schedule-deletion.read",
        parsed.data,
        scheduleDeletionImpactSchema,
        options,
      );
    },
    readFlowDeletionImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = flowDeletionRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "flow-deletion.read",
        parsed.data,
        flowDeletionImpactSchema,
        options,
      );
    },
    readCategoryDeletionImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = categoryDeletionRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "category-deletion.read",
        parsed.data,
        categoryDeletionImpactSchema,
        options,
      );
    },
    readAccountDeletionImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = accountDeletionRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "account-deletion.read",
        parsed.data,
        accountDeletionImpactSchema,
        options,
      );
    },
    listRetainedBudgets(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = retainedBudgetsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "backup.retained.list",
        parsed.data,
        retainedBudgetsPageSchema,
        options,
      );
    },
    readBudgetSharingInvitations(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetSharingInvitationsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "budget-sharing-invitations.read",
        parsed.data,
        budgetSharingInvitationsResultSchema,
        options,
      );
    },
    readInvitationBlocks(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = invitationBlocksRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "invitation-blocks.read",
        parsed.data,
        invitationBlocksResultSchema,
        options,
      );
    },
    readInstanceMemberResetIssue(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = instanceMemberResetIssueSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "instance-member-reset-issue.read",
        parsed.data,
        instanceMemberResetIssueReceiptSchema.nullable(),
        options,
      );
    },
    lookupInstanceMember(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = instanceMemberLookupRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "instance-member.lookup",
        parsed.data,
        instanceMemberLookupResultSchema,
        options,
      );
    },
    readInstanceInvitations(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = instanceInvitationsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "instance-invitations.read",
        parsed.data,
        instanceInvitationsPageSchema,
        options,
      );
    },
    readNotificationInbox(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = notificationInboxRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "notifications.read",
        parsed.data,
        notificationInboxPageSchema,
        options,
      );
    },
    readPendingBudgetInvitations(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = pendingBudgetInvitationsRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "pending-budget-invitations.read",
        parsed.data,
        pendingBudgetInvitationsResultSchema,
        options,
      );
    },
    readBudgetMembers(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetMembersRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "budget-members.read",
        parsed.data,
        budgetMembersResultSchema,
        options,
      );
    },
    readHomeDashboard(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = homeDashboardRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "home-dashboard.read",
        parsed.data,
        homeDashboardResultSchema,
        options,
      );
    },
    readBudgetDeletionImpact(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetDeletionRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "budget-deletion.read",
        parsed.data,
        budgetDeletionImpactSchema,
        options,
      );
    },
    readBudgetOwnership(
      context: SessionContext,
      request: unknown,
      options: OperationOptions = {},
    ) {
      const parsed = budgetOwnershipRequestSchema.safeParse(request);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return run(
        context,
        "budget-ownership.read",
        parsed.data,
        budgetOwnershipSchema,
        options,
      );
    },
    readBudgetNavigation: (
      context: SessionContext,
      options: OperationOptions = {},
    ) =>
      run(
        context,
        "budget-navigation.read",
        {},
        budgetNavigationSchema,
        options,
      ),
    mutateBudgetNavigation: mutation(
      "budget-navigation.mutate",
      budgetNavigationCommandSchema,
      budgetNavigationReceiptSchema,
    ),
    completeOnboarding: mutation(
      "onboarding.mutate",
      onboardingCommandSchema,
      onboardingReceiptSchema,
    ),
    mutateInvitationBlock: mutation(
      "invitation-block.mutate",
      invitationBlockCommandSchema,
      invitationBlockReceiptSchema,
    ),
    cancelBudgetInvitation: mutation(
      "budget-invitation-cancel.mutate",
      budgetInvitationCancelCommandSchema,
      budgetInvitationCancelReceiptSchema,
    ),
    issueBudgetInvitation: mutation(
      "budget-invitation-issue.mutate",
      budgetInvitationIssueCommandSchema,
      budgetInvitationIssueReceiptSchema,
    ),
    setBudgetInvitationRole: mutation(
      "budget-invitation-role.mutate",
      budgetInvitationRoleCommandSchema,
      budgetInvitationRoleReceiptSchema,
    ),
    bindBudgetInvitation: mutation(
      "budget-invitation-bind.mutate",
      budgetInvitationBindCommandSchema,
      budgetInvitationBindReceiptSchema,
    ),
    mutateInstanceInvitation: mutation(
      "instance-invitation.mutate",
      instanceInvitationCommandSchema,
      instanceInvitationReceiptSchema,
    ),
    issueInstanceMemberReset: mutation(
      "instance-member-reset-issue.mutate",
      instanceMemberResetIssueSchema,
      instanceMemberResetIssueReceiptSchema,
    ),
    markNotificationsRead: mutation(
      "notification-read.mutate",
      notificationReadCommandSchema,
      notificationReadReceiptSchema,
    ),
    respondBudgetInvitation: mutation(
      "budget-invitation-response.mutate",
      budgetInvitationResponseCommandSchema,
      budgetInvitationResponseReceiptSchema,
    ),
    mutateBudgetMember: mutation(
      "budget-member.mutate",
      budgetMemberCommandSchema,
      budgetMemberReceiptSchema,
    ),
    setBudgetSharingMode: mutation(
      "budget-sharing-mode.mutate",
      budgetSharingModeCommandSchema,
      budgetSharingModeReceiptSchema,
    ),
    setTimezone: mutation(
      "timezone.mutate",
      timezoneCommandSchema,
      timezoneReceiptSchema,
    ),
    mutateBudget: mutation(
      "budget.mutate",
      budgetCommandSchema,
      budgetMutationResultSchema,
    ),
    mutateAccount: mutation(
      "account.mutate",
      accountCommandSchema,
      accountMutationResultSchema,
    ),
    mutateCategory: mutation(
      "category.mutate",
      categoryCommandSchema,
      categoryMutationResultSchema,
    ),
    mutateFlow: mutation(
      "flow.mutate",
      flowCommandSchema,
      flowMutationResultSchema,
    ),
    mutateTransaction: mutation(
      "transaction.mutate",
      transactionCommandSchema,
      transactionMutationResultSchema,
    ),
    mutateHistoryDeletion: mutation(
      "history-deletion.mutate",
      historyDeletionCommandSchema,
      historyDeletionResultSchema,
    ),
    mutateFlowAccountReplacement: mutation(
      "flow-account-replacement.mutate",
      flowAccountReplacementCommandSchema,
      flowAccountReplacementResultSchema,
    ),
    mutateFlowCategoryReplacement: mutation(
      "flow-category-replacement.mutate",
      flowCategoryReplacementCommandSchema,
      flowCategoryReplacementResultSchema,
    ),
    mutateOccurrenceBatch: mutation(
      "occurrence-batch.mutate",
      occurrenceBatchCommandSchema,
      occurrenceBatchResultSchema,
    ),
    mutateOccurrenceMove: mutation(
      "occurrence-move.mutate",
      occurrenceMoveCommandSchema,
      occurrenceMoveResultSchema,
    ),
    mutateOccurrenceSave: mutation(
      "occurrence-save.mutate",
      occurrenceSaveCommandSchema,
      occurrenceSaveResultSchema,
    ),
    mutateOccurrence: mutation(
      "occurrence.mutate",
      occurrenceCommandSchema,
      occurrenceMutationResultSchema,
    ),
    mutateResolution: mutation(
      "resolution.mutate",
      resolutionCommandSchema,
      resolutionMutationResultSchema,
    ),
  };
}
export type DataAdapter = ReturnType<typeof createDataAdapter>;
