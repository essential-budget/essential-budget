import { createPersonalSharingSession } from "../../packages/platform/src/personal-sharing-session.js";
import { createReadBatches } from "../../packages/platform/src/read-batches.js";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  type BudgetInvitationResponseCommand,
} from "../../packages/core/src/budget-invitation-response.js";
import { budgetInvitationIssueReceiptSchema } from "../../packages/core/src/budget-invitation-issue.js";
import { createBudgetInvitationResponseSession } from "../../packages/platform/src/budget-invitation-response-session.js";
import { createBrowserBudgetInvitationResponseJournal } from "../../packages/platform/src/budget-invitation-response-journal.js";
import { createBudgetInvitationWriteSession } from "../../packages/platform/src/budget-invitation-write-session.js";
import { budgetInvitationIssueCommandSchema } from "../../packages/core/src/budget-invitation-issue.js";
import { budgetInvitationRoleCommandSchema } from "../../packages/core/src/budget-invitation-role.js";
import { budgetInvitationBindCommandSchema } from "../../packages/core/src/budget-invitation-bind.js";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
  createBrowserBudgetInvitationBindJournal,
} from "../../packages/platform/src/budget-invitation-write-journals.js";
import { createInvitationBlockMutationSession } from "../../packages/platform/src/invitation-block-mutation-session.js";
import { invitationBlockCommandSchema } from "../../packages/core/src/invitation-blocks.js";
import { createBrowserInvitationBlockJournal } from "../../packages/platform/src/invitation-block-journal.js";
import {
  flowAccountReplacementIntent,
  flowAccountReplacementIntentCommand,
  matchesFlowAccountReplacementIntent,
} from "../../packages/core/src/flow-account-replacement-intent.js";
import { flowAccountReplacementResultSchema } from "../../packages/core/src/flow-account-replacement.js";
import {
  seed as accountReplacementSeed,
  account as accountReplacementSource,
  destination as accountReplacementDestination,
  otherAccount as accountReplacementOther,
  unchangedSnapshot as accountReplacementStableSnapshot,
  snapshot as accountReplacementSnapshot,
  flow as accountReplacementFlow,
  secondFlow as accountReplacementSecondFlow,
  unrelatedFlow as accountReplacementUnrelatedFlow,
  transferFlow as accountReplacementTransferFlow,
} from "./flow-account-replacement-fixture.js";
import {
  flowCategoryReplacementIntent,
  flowCategoryReplacementIntentCommand,
  flowCategoryReplacementResultSchema,
  matchesFlowCategoryReplacementIntent,
} from "../../packages/core/src/flow-category-replacement.js";
import {
  seed as replacementSeed,
  sourceCategory as replacementSource,
  destination as replacementDestination,
  financialSnapshot as replacementFinancialSnapshot,
} from "./flow-category-replacement-fixture.js";
import {
  historyDeletionContext,
  historyDeletionIntent,
} from "../../packages/core/src/history-deletion-context.js";
import {
  historyDeletionIntentCommand,
  historyDeletionResultSchema,
} from "../../packages/core/src/history-deletion.js";
import {
  seed as deletionSeed,
  history as deletionHistory,
  transaction as deletionTransaction,
  schedule as deletionSchedule,
} from "./history-deletion-fixture.js";
import {
  occurrenceMoveIntent,
  matchesOccurrenceMoveIntent,
  occurrenceMoveIntentCommand,
} from "../../packages/core/src/occurrence-move-intent.js";
import { preparePlannerMove } from "../../packages/core/src/planner-move-preparation.js";
import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "../../packages/core/src/occurrence-move.js";
import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
} from "../../packages/core/src/occurrence-save.js";
import { createBudgetOccurrenceCollection } from "../../packages/platform/src/budget-occurrence-collection.js";
import { createBrowserOccurrenceJournal } from "../../packages/platform/src/occurrence-journal.js";
import {
  occurrenceSaveIntent,
  matchesOccurrenceSaveIntent,
} from "../../packages/core/src/occurrence-save-intent.js";
import {
  initialFlowForm,
  flowFormBaseline,
  flowFormInput,
  flowFormCommand,
} from "../../packages/core/src/flow-form.js";
import { createFlowCollection } from "../../packages/platform/src/flow-collection.js";
import { createBrowserFlowJournal } from "../../packages/platform/src/flow-journal.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { createCategoryCollection } from "../../packages/platform/src/category-collection.js";
import { createBrowserCategoryJournal } from "../../packages/platform/src/category-journal.js";
import { categoryCommandSchema } from "../../packages/core/src/categories.js";
import { createAccountCollection } from "../../packages/platform/src/account-collection.js";
import { createBrowserAccountJournal } from "../../packages/platform/src/account-journal.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { platformError } from "../../packages/core/src/errors.js";
import { createBudgetCollection } from "../../packages/platform/src/budget-collection.js";
import { createBrowserBudgetMemberJournal } from "../../packages/platform/src/budget-member-journal.js";
import { createBudgetInvitationCancelSession } from "../../packages/platform/src/budget-invitation-cancel-session.js";
import { createBrowserBudgetInvitationCancelJournal } from "../../packages/platform/src/budget-invitation-cancel-journal.js";
import { createBudgetMemberMutationSession } from "../../packages/platform/src/budget-member-mutation-session.js";
import { accountCommandSchema } from "../../packages/core/src/accounts.js";
import { restoreCommitRequestSchema } from "../../packages/core/src/restore-jobs.js";
import {
  personalExportContextSchema,
  decodePersonalExportPart,
  type PersonalExportReadContext,
} from "../../packages/core/src/personal-export.js";
import { personalExportSeed } from "./personal-export-fixture.js";
import { setup as restoreJobSetup } from "./restore-publication-fixture.js";
import { auth } from "./portable-restore-fixture.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { isDataMutation } from "../../packages/core/src/data-operations.js";
import { restoreStageRequestSchema } from "../../packages/core/src/restore-staging.js";
import {
  manifest as restoreManifest,
  budgetRow,
  encodedRow,
} from "./portable-restore-fixture.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createPersonalExportSession } from "../../packages/platform/src/personal-export-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { dataConformance } from "../../packages/platform/probes/data-conformance.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json, budget } from "./mutation-fixture.js";
import {
  seed as batchSeed,
  request as batchRequest,
  financial as batchFinancial,
} from "./occurrence-group-fixture.js";
import {
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
} from "../../packages/core/src/occurrence-batch.js";
import {
  occurrenceBatchIntent,
  occurrenceBatchIntentCommand,
  matchesOccurrenceBatchIntent,
} from "../../packages/core/src/occurrence-batch-intent.js";

let database: DisposableDatabase;
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(fixture);
  await database.sql(
    readFileSync("scripts/tests/hosted-dispatch-fixture.sql", "utf8") +
      readFileSync("supabase/hosted-dispatch-setup.sql", "utf8"),
  );
});
afterAll(async () => {
  if (database) await database.dispose();
});

it("runs every shared data method against actual committed SQL and independent financial readback", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(900), mode: "hosted" });
  // Test-only SQL transport. This is shared orchestration/SQL conformance,
  // not native IPC or real hosted HTTP evidence.
  const lostBlockReplies = new Set<string>();
  const lostInvitationReplies = new Set<string>();
  const adapter = createDataAdapter({
    connection,
    scope,
    timeoutMs: 30000,
    transport: {
      async execute(call) {
        const names = {
          bootstrap: "fn_session_bootstrap",
          "bootstrap.refresh": "fn_session_bootstrap",
          "budget.mutate": "fn_budget_mutate",
          "onboarding.mutate": "fn_onboarding_complete",
          "timezone.mutate": "fn_timezone_mutate",
          "budget-navigation.read": "fn_budget_navigation_read",
          "budget-navigation.mutate": "fn_budget_navigation_mutate",
          "budget.list": "fn_budgets_read",
          "home-dashboard.read": "fn_home_dashboard_read",
          "budget-members.read": "fn_budget_members_read",
          "notifications.read": "fn_notifications_read",
          "notification-read.mutate": "fn_notifications_mark_read",
          "instance-invitation.mutate": "fn_instance_invitation_mutate",
          "instance-invitations.read": "fn_instance_invitations_read",
          "instance-member.lookup": "fn_instance_member_lookup",
          "instance-member-reset-issue.mutate":
            "fn_instance_member_reset_issue",
          "instance-member-reset-issue.read":
            "fn_instance_member_reset_issue_read",
          "pending-budget-invitations.read":
            "fn_pending_budget_invitations_read",
          "budget-sharing-invitations.read":
            "fn_budget_sharing_invitations_read",
          "budget-invitation-cancel.mutate": "fn_budget_invitation_cancel",
          "budget-invitation-issue.mutate": "fn_budget_invitation_issue",
          "budget-invitation-role.mutate": "fn_budget_invitation_role_set",
          "budget-invitation-bind.mutate": "fn_budget_invitation_bind",
          "budget-invitation-response.mutate": "fn_budget_invitation_respond",
          "invitation-blocks.read": "fn_invitation_blocks_read",
          "invitation-block.mutate": "fn_invitation_block_mutate",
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
        };
        call.dispatched();
        const output = await database.sql(`\\set QUIET on
        BEGIN; ${claims()}
        DO $capture$ DECLARE result jsonb; state text; message text;
        BEGIN
          BEGIN
            result := public.${names[call.operation]}(${call.operation === "bootstrap" || call.operation === "bootstrap.refresh" ? "" : json(call.request)});
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',true,'value',result)::text,true);
          EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE, message=MESSAGE_TEXT;
            PERFORM set_config('synthetic.adapter',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
          END;
        END $capture$;
        SELECT current_setting('synthetic.adapter'); COMMIT;`);
        const reply = z
          .discriminatedUnion("ok", [
            z.object({ ok: z.literal(true), value: z.unknown() }),
            z.object({ ok: z.literal(false), error: z.unknown() }),
          ])
          .parse(JSON.parse(output.split("\n").at(-1) ?? ""));
        if (!reply.ok)
          throw databaseFailure(reply.error, {
            authority: "user",
            operation: isDataMutation(call.operation) ? "mutation" : "read",
          });
        if (
          call.operation === "invitation-block.mutate" &&
          lostBlockReplies.delete(
            invitationBlockCommandSchema.parse(call.request).requestId,
          )
        )
          throw new Error("Synthetic committed block reply lost");
        if (
          (call.operation === "budget-invitation-issue.mutate" ||
            call.operation === "budget-invitation-role.mutate" ||
            call.operation === "budget-invitation-bind.mutate" ||
            call.operation === "budget-invitation-response.mutate") &&
          lostInvitationReplies.delete(
            (call.operation === "budget-invitation-issue.mutate"
              ? budgetInvitationIssueCommandSchema.parse(call.request)
              : call.operation === "budget-invitation-role.mutate"
                ? budgetInvitationRoleCommandSchema.parse(call.request)
                : call.operation === "budget-invitation-bind.mutate"
                  ? budgetInvitationBindCommandSchema.parse(call.request)
                  : budgetInvitationResponseCommandSchema.parse(call.request)
            ).requestId,
          )
        )
          throw new Error("Synthetic committed invitation reply lost");
        return reply.value;
      },
    },
  });
  const session = scope.bind(connection, await adapter.bootstrap(connection));
  await expect(
    adapter.readNotificationInbox(session, {
      after: null,
      expectedScopeRevision: null,
    }),
  ).resolves.toMatchObject({
    actorId: session.userId,
    after: null,
    nextAfter: null,
    items: [],
    totalCount: 0,
    unreadCount: 0,
  });
  await expect(
    adapter.readPendingBudgetInvitations(session, {}),
  ).resolves.toMatchObject({
    actorId: session.userId,
    invitations: [],
  });
  await expect(adapter.refreshBootstrap(session)).resolves.toMatchObject({
    state: "ready",
    instanceId: session.instanceId,
    user: { id: session.userId },
  });
  await expect(
    adapter.readBudgetOwnership(session, { budgetId: budget }),
  ).resolves.toMatchObject({ budgetId: budget, version: 1, ownerCount: 2 });
  await expect(
    adapter.listRetainedBudgets(session, { limit: 5, cursor: null }),
  ).resolves.toEqual({ budgets: [], nextCursor: null });
  const members = await adapter.readBudgetMembers(session, {
    budgetId: budget,
  });
  expect(members).toMatchObject({
    budgetId: budget,
    actorId: session.userId,
    shareDetailsVisibleToAll: false,
  });
  expect(
    members.members.map(({ userId, role, active }) => ({
      userId,
      role,
      active,
    })),
  ).toEqual([
    { userId: id(1), role: "owner", active: true },
    { userId: id(2), role: "edit", active: true },
    { userId: id(4), role: "owner", active: true },
    { userId: id(6), role: "view", active: true },
  ]);
  const review = await adapter.readBudgetDeletionImpact(session, {
    budgetId: budget,
  });
  expect(review).toMatchObject({
    budgetId: budget,
    permission: "owner",
    version: 1,
    scopeRevision: 0,
    ownerCount: 2,
  });
  expect(Object.values(review.affected)).toEqual(Array(12).fill(0));
  expect(Object.values(review.resources)).toEqual(Array(7).fill(0));
  const result = await dataConformance(adapter, session);
  expect(result.mutationFamilies).toBe(7);
  const [accounts, categories, flows] = await Promise.all([
    adapter.listAccounts(session, { budgetId: result.budgetId }),
    adapter.listCategories(session, { budgetId: result.budgetId }),
    adapter.listFlows(session, { budgetId: result.budgetId }),
  ]);
  for (const collection of [accounts, categories, flows]) {
    expect(collection.budgetId).toBe(result.budgetId);
    expect(collection.permission).toBe("owner");
    expect(collection.scopeRevision).toBeGreaterThan(0);
  }
  expect(
    accounts.items.find((row) => row.id === result.accountId)?.balance,
  ).toBe(1000);
  expect(categories.items.length).toBeGreaterThan(0);
  expect(flows.items.find((row) => row.id === result.flowId)?.version).toBe(6);
  expect(
    new Set([
      accounts.scopeRevision,
      categories.scopeRevision,
      flows.scopeRevision,
    ]).size,
  ).toBe(1);

  const impact = await adapter.readAccountDeletionImpact(session, {
    budgetId: result.budgetId,
    accountId: result.accountId,
  });
  expect(impact).toMatchObject({
    budgetId: result.budgetId,
    permission: "owner",
    scopeRevision: accounts.scopeRevision,
    account: { id: result.accountId, balance: 1000 },
    affected: {
      flows: 1,
      schedules: 1,
      occurrenceChanges: 1,
      transactions: 0,
      history: 0,
    },
    replacements: [],
  });

  const flowImpact = await adapter.readFlowDeletionImpact(session, {
    budgetId: result.budgetId,
    flowId: result.flowId,
  });
  expect(flowImpact.flow).toEqual(
    flows.items.find((row) => row.id === result.flowId),
  );
  expect(flowImpact).toMatchObject({
    permission: "owner",
    scopeRevision: flows.scopeRevision,
    affected: {
      schedules: 1,
      occurrenceChanges: 1,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
      mappedProducts: 0,
      receiptSyncRules: 0,
    },
    replacements: [],
  });

  expect(
    await adapter.readFlowScheduleOverview(session, {
      budgetId: result.budgetId,
      flowId: result.flowId,
    }),
  ).toEqual({
    budgetId: result.budgetId,
    permission: "owner",
    scopeRevision: flows.scopeRevision,
    flow: flowImpact.flow,
    customizationCounts: [
      { scheduleId: flowImpact.flow.schedules[0]!.id, count: 1 },
    ],
  });

  const scheduleImpact = await adapter.readScheduleDeletionImpact(session, {
    budgetId: result.budgetId,
    flowId: result.flowId,
    scheduleId: flowImpact.flow.schedules[0]!.id,
  });
  expect(scheduleImpact).toEqual({
    budgetId: result.budgetId,
    permission: "owner",
    scopeRevision: flows.scopeRevision,
    flow: flowImpact.flow,
    scheduleId: flowImpact.flow.schedules[0]!.id,
    affected: {
      occurrenceChanges: 1,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
    },
  });

  const timing = {
    kind: "one-time",
    oneTimeDate: "2026-12-31",
    endDate: null,
    startingPosition: 1,
  } as const;
  expect(
    await adapter.readScheduleTimingImpact(session, {
      budgetId: result.budgetId,
      flowId: result.flowId,
      scheduleId: scheduleImpact.scheduleId,
      timing,
    }),
  ).toEqual({ ...scheduleImpact, timing, change: { kind: "reset" } });

  const flowCategory = flows.items.find(
    (row) => row.id === result.flowId,
  )!.categoryId;
  const categoryImpact = await adapter.readCategoryDeletionImpact(session, {
    budgetId: result.budgetId,
    categoryId: flowCategory,
  });
  expect(categoryImpact).toEqual({
    budgetId: result.budgetId,
    permission: "owner",
    scopeRevision: categories.scopeRevision,
    category: categories.items.find((row) => row.id === flowCategory),
    affected: { subcategories: 0, flows: 1, occurrenceChanges: 0, history: 0 },
    replacements: [],
  });

  const queued = await adapter.requestReindex(session, {
    requestId: id(9901),
    scope: { kind: "personal" },
    resource: "user_themes",
    language: "es",
  });
  const job = await adapter.jobs.read(session, { jobId: queued.jobId });
  expect(job).toMatchObject({ state: "queued", version: 1 });
  const cancellation = {
    jobId: job.id,
    requestId: id(9902),
    expectedVersion: job.version,
  };
  const cancelled = await adapter.jobs.cancel(session, cancellation);
  expect(cancelled.job).toMatchObject({ state: "cancelled", version: 2 });
  await expect(adapter.jobs.cancel(session, cancellation)).resolves.toEqual(
    cancelled,
  );
  await expect(adapter.jobs.read(session, { jobId: job.id })).resolves.toEqual(
    cancelled.job,
  );

  const cursor = await adapter.readChanges(session, {
    scope: { kind: "personal", id: session.userId },
    afterRevision: 0,
  });
  expect(cursor.state).toBe("changes");
  if (cursor.state !== "changes")
    throw new Error("Expected a complete synthetic cursor");
  expect(
    cursor.changes.some(
      (change) => change.entityKind === "job" && change.entityId === job.id,
    ),
  ).toBe(true);
  expect(
    await adapter.readChanges(session, {
      scope: cursor.scope,
      afterRevision: cursor.scopeRevision,
    }),
  ).toMatchObject({
    state: "changes",
    changes: [],
    scopeRevision: cursor.scopeRevision,
  });

  const readback = await database.sql(`\\set QUIET on
    SELECT jsonb_build_object(
      'balance',(SELECT balance FROM public.accounts WHERE id=(${json(result.accountId)}#>>'{}')::uuid),
      'flowVersion',(SELECT version FROM public.flows WHERE id=(${json(result.flowId)}#>>'{}')::uuid),
      'occurrenceChanges',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=(${json(result.budgetId)}#>>'{}')::uuid),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=(${json(result.budgetId)}#>>'{}')::uuid),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=(${json(result.budgetId)}#>>'{}')::uuid));`);
  expect(JSON.parse(readback)).toEqual({
    balance: 1000,
    flowVersion: 6,
    occurrenceChanges: 1,
    history: 0,
    transactions: 0,
  });
  for (const action of ["account.adjustBalance", "account.edit"] as const) {
    const currentAccounts = await adapter.listAccounts(session, {
      budgetId: result.budgetId,
    });
    const accountJournal = createBrowserAccountJournal(
      memoryStorage(),
      { instance: session.instanceId, user: session.userId },
      result.budgetId,
    );
    const accountLifetime = new AbortController();
    const accountCollection = createAccountCollection({
      context: session,
      lifetime: accountLifetime.signal,
      initial: currentAccounts,
      journal: accountJournal,
      data: {
        listAccounts: adapter.listAccounts,
        async mutateAccount(context, command, options) {
          await adapter.mutateAccount(context, command, options);
          // The real transaction commits, but the first response is lost in transit.
          throw platformError("transport_outcome_unknown");
        },
      },
    });
    const adjusted = accountCommandSchema.parse({
      command: action,
      requestId: id(action === "account.edit" ? 9940 : 9939),
      budgetId: result.budgetId,
      accountId: result.accountId,
      expectedVersion: currentAccounts.items.find(
        (row) => row.id === result.accountId,
      )!.version,
      input:
        action === "account.edit"
          ? {
              name: "Synthetic edited savings",
              description: "Synthetic editor detail",
              iconName: null,
              type: "savings",
              balance: 1750,
            }
          : { balance: 1500 },
    });
    if (
      adjusted.command !== "account.adjustBalance" &&
      adjusted.command !== "account.edit"
    )
      throw new Error("Invalid synthetic account adjustment");
    await expect(accountCollection.mutate(adjusted)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(accountJournal.read()).toEqual([adjusted]);
    accountCollection.dispose();
    const reloadedAccounts = await adapter.listAccounts(session, {
      budgetId: result.budgetId,
    });
    const recoveredAccounts = createAccountCollection({
      context: session,
      lifetime: accountLifetime.signal,
      initial: reloadedAccounts,
      journal: accountJournal,
      data: adapter,
    });
    expect(recoveredAccounts.getSnapshot().pending).toHaveLength(1);
    await recoveredAccounts.retry(adjusted.requestId);
    expect(recoveredAccounts.getSnapshot().pending).toEqual([]);
    expect(accountJournal.read()).toEqual([]);
    const independentlyReadAccount = JSON.parse(
      await database.sql(`\\set QUIET on
    SELECT jsonb_build_object('balance',balance,'version',version,'name',name,'type',type,'description',description,'iconName',icon_name,'sortOrder',trim_scale(sort_order)::text,'bankAccountId',bank_account_id) FROM public.accounts WHERE id='${result.accountId}';`),
    );
    expect(independentlyReadAccount).toEqual({
      name: currentAccounts.items.find((row) => row.id === result.accountId)!
        .name,
      type: currentAccounts.items.find((row) => row.id === result.accountId)!
        .type,
      description: currentAccounts.items.find(
        (row) => row.id === result.accountId,
      )!.description,
      iconName: currentAccounts.items.find(
        (row) => row.id === result.accountId,
      )!.iconName,
      sortOrder: currentAccounts.items.find(
        (row) => row.id === result.accountId,
      )!.sortOrder,
      bankAccountId: currentAccounts.items.find(
        (row) => row.id === result.accountId,
      )!.bankAccountId,
      ...adjusted.input,
      version: adjusted.expectedVersion + 1,
    });
    expect(
      recoveredAccounts
        .getSnapshot()
        .rows.find((row) => row.id === result.accountId),
    ).toMatchObject(independentlyReadAccount);
    accountLifetime.abort();
  }
  let parentCategoryId: string | undefined;
  let childCategoryId: string | undefined;
  for (const step of [
    "parent",
    "child",
    "edit",
    "detach",
    "reorder",
    "delete-child",
    "delete-parent",
  ] as const) {
    const currentCategories = await adapter.listCategories(session, {
      budgetId: result.budgetId,
    });
    const categoryJournal = createBrowserCategoryJournal(
      memoryStorage(),
      { instance: session.instanceId, user: session.userId },
      result.budgetId,
    );
    const categoryLifetime = new AbortController();
    const categoryCollection = createCategoryCollection({
      context: session,
      lifetime: categoryLifetime.signal,
      initial: currentCategories,
      journal: categoryJournal,
      data: {
        listCategories: adapter.listCategories,
        async mutateCategory(context, command, options) {
          await adapter.mutateCategory(context, command, options);
          throw platformError("transport_outcome_unknown");
        },
      },
    });
    const command = categoryCommandSchema.parse(
      step === "delete-child" || step === "delete-parent"
        ? {
            command: "category.delete",
            requestId: id(step === "delete-child" ? 9955 : 9956),
            budgetId: result.budgetId,
            categoryId:
              step === "delete-child" ? childCategoryId : parentCategoryId,
            expectedVersion: currentCategories.items.find(
              (row) =>
                row.id ===
                (step === "delete-child" ? childCategoryId : parentCategoryId),
            )!.version,
            expectedScopeRevision: currentCategories.scopeRevision,
            replacement: null,
          }
        : step === "reorder"
          ? {
              command: "category.reorder",
              requestId: id(9954),
              budgetId: result.budgetId,
              categoryId: childCategoryId,
              type: "income",
              order: currentCategories.items
                .filter((row) => row.type === "income")
                .reverse()
                .map((row) => ({
                  categoryId: row.id,
                  expectedVersion: row.version,
                  parentId:
                    row.id === childCategoryId
                      ? parentCategoryId
                      : row.parentId,
                })),
            }
          : step === "edit"
            ? {
                command: "category.edit",
                requestId: id(9953),
                budgetId: result.budgetId,
                categoryId: parentCategoryId,
                expectedVersion: currentCategories.items.find(
                  (row) => row.id === parentCategoryId,
                )!.version,
                input: {
                  name: "Synthetic edited subtree",
                  description: "Atomic recovery",
                  iconName: "FolderKanban",
                  type: "income",
                  parentId: null,
                },
                children: [
                  {
                    categoryId: childCategoryId,
                    expectedVersion: currentCategories.items.find(
                      (row) => row.id === childCategoryId,
                    )!.version,
                  },
                ],
              }
            : step === "detach"
              ? {
                  command: "category.update",
                  requestId: id(9952),
                  budgetId: result.budgetId,
                  categoryId: childCategoryId,
                  expectedVersion: currentCategories.items.find(
                    (row) => row.id === childCategoryId,
                  )!.version,
                  patch: {
                    name: "Synthetic independent income",
                    description: "Synthetic category editor detail",
                    iconName: "FolderKanban",
                    type: "income",
                    parentId: null,
                  },
                }
              : {
                  command: "category.create",
                  requestId: id(step === "parent" ? 9950 : 9951),
                  budgetId: result.budgetId,
                  input: {
                    name: `Synthetic recovery ${step}`,
                    type: "expense",
                    parentId: step === "parent" ? null : parentCategoryId,
                  },
                },
    );
    await expect(categoryCollection.mutate(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(categoryJournal.read()).toEqual([command]);
    categoryCollection.dispose();
    const reloadedCategories = await adapter.listCategories(session, {
      budgetId: result.budgetId,
    });
    expect(reloadedCategories.scopeRevision).toBe(
      currentCategories.scopeRevision + 1,
    );
    const recoveredCategories = createCategoryCollection({
      context: session,
      lifetime: categoryLifetime.signal,
      initial: reloadedCategories,
      journal: categoryJournal,
      data: adapter,
    });
    expect(recoveredCategories.getSnapshot().pending).toHaveLength(1);
    const replay = await recoveredCategories.retry(command.requestId);
    if (command.command === "category.delete") {
      expect(replay).toEqual({
        requestId: command.requestId,
        scopeRevision: currentCategories.scopeRevision + 1,
        entities: [],
        deleted: [
          {
            kind: "category",
            id: command.categoryId,
            budgetId: result.budgetId,
            version: command.expectedVersion + 1,
          },
        ],
      });
      expect(
        reloadedCategories.items.some((row) => row.id === command.categoryId),
      ).toBe(false);
      expect(recoveredCategories.getSnapshot().confirmed).toEqual(
        reloadedCategories.items,
      );
      expect(recoveredCategories.getSnapshot().pending).toEqual([]);
      expect(categoryJournal.read()).toEqual([]);
      expect(
        await database.sql(
          `SELECT count(*) FROM public.categories WHERE id='${command.categoryId}'`,
        ),
      ).toBe("0");
      expect(
        await database.sql(
          `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${command.requestId}'`,
        ),
      ).toBe("1");
      categoryLifetime.abort();
      continue;
    }
    const saved = replay.entities[0]!.entity;
    expect(replay.scopeRevision).toBe(reloadedCategories.scopeRevision);
    expect(recoveredCategories.getSnapshot().pending).toEqual([]);
    expect(categoryJournal.read()).toEqual([]);
    expect(recoveredCategories.getSnapshot().confirmed).toEqual(
      reloadedCategories.items,
    );
    const independentCategory = JSON.parse(
      await database.sql(`\\set QUIET on
    SELECT jsonb_build_object('id',id,'budgetId',budget_id,'version',version,'name',name,'type',type,'description',description,'iconName',icon_name,'parentId',parent_id,'sortOrder',trim_scale(sort_order)::text) FROM public.categories WHERE id='${saved.id}';`),
    );
    expect(saved).toMatchObject(independentCategory);
    expect(independentCategory).toMatchObject(
      command.command === "category.reorder"
        ? {
            parentId: command.order[0]!.parentId,
            sortOrder: "1",
            version: command.order[0]!.expectedVersion + 1,
          }
        : command.command === "category.create"
          ? { ...command.input, version: 1 }
          : {
              ...(command.command === "category.edit"
                ? command.input
                : command.patch),
              version: command.expectedVersion + 1,
            },
    );
    expect(
      (await adapter.listCategories(session, { budgetId: result.budgetId }))
        .scopeRevision,
    ).toBe(reloadedCategories.scopeRevision);
    if (command.command === "category.reorder") {
      expect(replay.entities).toHaveLength(command.order.length);
      for (const [index, entry] of command.order.entries()) {
        const before = currentCategories.items.find(
          (row) => row.id === entry.categoryId,
        )!;
        const after = reloadedCategories.items.find(
          (row) => row.id === entry.categoryId,
        )!;
        expect(after).toEqual({
          ...before,
          parentId: entry.parentId,
          sortOrder: String(index + 1),
          version: entry.expectedVersion + 1,
          updatedAt: saved.updatedAt,
        });
        expect(replay.entities[index]!.entity).toEqual(after);
      }
    }
    if (step === "edit") {
      expect(replay.entities).toHaveLength(2);
      const savedChild = replay.entities.find(
        (row) => row.entity.id === childCategoryId,
      )!.entity;
      expect(savedChild).toMatchObject({
        type: "income",
        parentId: parentCategoryId,
        version: 2,
      });
      expect(
        reloadedCategories.items.find((row) => row.id === childCategoryId),
      ).toEqual(savedChild);
      expect(
        await database.sql(
          `SELECT type||':'||version::text FROM public.categories WHERE id='${savedChild.id}'`,
        ),
      ).toBe("income:2");
    }
    if (step === "parent") parentCategoryId = saved.id;
    if (step === "child") childCategoryId = saved.id;
    categoryLifetime.abort();
  }
  const expectedFlowCreate = flowCommandSchema.parse({
    command: "flow.create",
    requestId: id(9970),
    budgetId: result.budgetId,
    input: {
      name: " Synthetic aggregate receipt ",
      accountId: result.accountId,
      categoryId: flowCategory,
      schedules: [
        {
          amount: 123,
          timing: {
            kind: "one-time",
            oneTimeDate: "2024-02-29",
            endDate: null,
            startingPosition: 1,
          },
        },
        {
          amount: 456,
          timing: {
            kind: "weekly",
            startDate: "2024-03-10",
            endDate: null,
            startingPosition: 1,
            intervalEvery: 2,
            weekdays: [7, 1],
          },
        },
        {
          amount: 789,
          timing: {
            kind: "monthly",
            startDate: "2024-01-31",
            endDate: null,
            startingPosition: 1,
            intervalEvery: 1,
            monthDays: [32, 1],
          },
        },
      ],
    },
  });
  const [formAccounts, formCategories] = await Promise.all([
    adapter.listAccounts(session, { budgetId: result.budgetId }),
    adapter.listCategories(session, { budgetId: result.budgetId }),
  ]);
  const createDraft = initialFlowForm(
    null,
    "2024-02-29",
    "USD",
    "en-US",
    "first",
  );
  createDraft.name = " Synthetic aggregate receipt ";
  createDraft.accountId = result.accountId;
  createDraft.categoryId = flowCategory;
  const firstDraft = createDraft.schedules[0]!;
  createDraft.schedules = [
    { ...firstDraft, amountText: "1.23" },
    {
      ...firstDraft,
      key: "weekly",
      amountText: "4.56",
      kind: "weekly",
      startDate: "2024-03-10",
      intervalText: "2",
      weekdays: [7, 1],
    },
    {
      ...firstDraft,
      key: "monthly",
      amountText: "7.89",
      kind: "monthly",
      startDate: "2024-01-31",
      intervalText: "1",
      monthDays: [32, 1],
    },
  ];
  const createFields = flowFormInput(
    createDraft,
    result.budgetId,
    formAccounts.items,
    formCategories.items,
    "USD",
    "en-US",
  );
  expect(createFields).not.toBeNull();
  const flowCreate = flowFormCommand(
    id(9970),
    result.budgetId,
    null,
    createFields!,
  );
  expect(flowCreate).toEqual(expectedFlowCreate);
  const createdFlow = await adapter.mutateFlow(session, flowCreate);
  await expect(adapter.mutateFlow(session, flowCreate)).resolves.toEqual(
    createdFlow,
  );
  const aggregate = createdFlow.entities[0]!.entity;
  expect(aggregate).toMatchObject({
    name: "Synthetic aggregate receipt",
    version: 1,
  });
  const retained = aggregate.schedules.find(
    (schedule) => schedule.kind === "weekly",
  )!;
  const expectedFlowUpdate = flowCommandSchema.parse({
    command: "flow.update",
    requestId: id(9971),
    budgetId: result.budgetId,
    flowId: aggregate.id,
    expectedVersion: 1,
    patch: {
      name: "Synthetic complete schedule save",
      schedules: [
        {
          amount: 456,
          timing: {
            kind: "weekly",
            startDate: "2024-03-10",
            endDate: null,
            startingPosition: 1,
            intervalEvery: 2,
            weekdays: [1, 7],
          },
        },
        {
          id: retained.id,
          amount: 456,
          timing: {
            kind: "weekly",
            startDate: "2024-03-10",
            endDate: null,
            startingPosition: 1,
            intervalEvery: 2,
            weekdays: [7, 1],
          },
        },
      ],
    },
  });
  const reviewedFlow = flowFormBaseline(aggregate, [aggregate]);
  const editDraft = initialFlowForm(
    reviewedFlow,
    "2024-03-10",
    "USD",
    "en-US",
    "unused",
  );
  const retainedDraft = editDraft.schedules.find(
    (schedule) => schedule.id === retained.id,
  )!;
  editDraft.name = "Synthetic complete schedule save";
  editDraft.schedules = [
    { ...retainedDraft, id: null, key: "new-identical", weekdays: [1, 7] },
    { ...retainedDraft, weekdays: [7, 1] },
  ];
  const updateFields = flowFormInput(
    editDraft,
    result.budgetId,
    formAccounts.items,
    formCategories.items,
    "USD",
    "en-US",
  );
  expect(updateFields).not.toBeNull();
  const flowUpdate = flowFormCommand(
    id(9971),
    result.budgetId,
    reviewedFlow,
    updateFields!,
  );
  expect(flowUpdate).toMatchObject(expectedFlowUpdate);
  const flowJournal = createBrowserFlowJournal(
    memoryStorage(),
    { instance: session.instanceId, user: session.userId },
    result.budgetId,
  );
  const flowLifetime = new AbortController();
  const beforeFlowUpdate = await adapter.listFlows(session, {
    budgetId: result.budgetId,
  });
  const pendingFlows = createFlowCollection({
    context: session,
    lifetime: flowLifetime.signal,
    initial: beforeFlowUpdate,
    journal: flowJournal,
    data: {
      listFlows: adapter.listFlows,
      async mutateFlow(context, command, options) {
        await adapter.mutateFlow(context, command, options);
        throw platformError("transport_outcome_unknown");
      },
    },
  });
  await expect(pendingFlows.mutate(flowUpdate)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(flowJournal.read()).toEqual([flowUpdate]);
  pendingFlows.dispose();
  const reloadedFlowState = await adapter.listFlows(session, {
    budgetId: result.budgetId,
  });
  const recoveredFlows = createFlowCollection({
    context: session,
    lifetime: flowLifetime.signal,
    initial: reloadedFlowState,
    journal: flowJournal,
    data: adapter,
  });
  expect(recoveredFlows.getSnapshot().pending).toHaveLength(1);
  const updatedFlow = await recoveredFlows.retry(flowUpdate.requestId);
  expect(recoveredFlows.getSnapshot().pending).toEqual([]);
  expect(flowJournal.read()).toEqual([]);
  expect(recoveredFlows.getSnapshot().confirmed).toEqual(
    reloadedFlowState.items,
  );
  await expect(adapter.mutateFlow(session, flowUpdate)).resolves.toEqual(
    updatedFlow,
  );
  flowLifetime.abort();
  const savedFlow = updatedFlow.entities[0]!.entity;
  expect(savedFlow).toMatchObject({
    id: aggregate.id,
    version: 2,
    name: "Synthetic complete schedule save",
  });
  expect(savedFlow.schedules).toHaveLength(2);
  expect(
    savedFlow.schedules.find((schedule) => schedule.id === retained.id),
  ).toEqual(retained);
  const added = savedFlow.schedules.find(
    (schedule) => schedule.id !== retained.id,
  )!;
  expect(added).toMatchObject({
    amount: 456,
    version: 1,
    weekdays: [1, 7],
    resolvedPositions: [],
    deletedPositions: [],
  });
  expect(
    (
      await adapter.listFlows(session, { budgetId: result.budgetId })
    ).items.find((flow) => flow.id === aggregate.id),
  ).toEqual(savedFlow);
  expect(
    JSON.parse(
      await database.sql(`SELECT jsonb_build_object(
    'rootVersion',(SELECT version FROM public.flows WHERE id='${aggregate.id}'),
    'children',(SELECT count(*) FROM public.schedules WHERE flow_id='${aggregate.id}'),
    'amounts',(SELECT sum(amount) FROM public.schedules WHERE flow_id='${aggregate.id}'),
    'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id IN ('${id(9970)}','${id(9971)}')),
    'balance',(SELECT balance FROM public.accounts WHERE id='${result.accountId}'));`),
    ),
  ).toEqual({
    rootVersion: 2,
    children: 2,
    amounts: 912,
    receipts: 2,
    balance: 1750,
  });
  const beforeOrder = await adapter.listFlows(session, {
    budgetId: result.budgetId,
  });
  const flowOrder = flowCommandSchema.parse({
    command: "flow.reorder",
    requestId: id(9972),
    budgetId: result.budgetId,
    order: [...beforeOrder.items]
      .reverse()
      .map((row) => ({ flowId: row.id, expectedVersion: row.version })),
  });
  const orderLifetime = new AbortController();
  const orderJournal = createBrowserFlowJournal(
    memoryStorage(),
    { instance: session.instanceId, user: session.userId },
    result.budgetId,
  );
  const pendingOrder = createFlowCollection({
    context: session,
    lifetime: orderLifetime.signal,
    initial: beforeOrder,
    journal: orderJournal,
    data: {
      listFlows: adapter.listFlows,
      mutateFlow: async (...args) => {
        await adapter.mutateFlow(...args);
        throw platformError("transport_outcome_unknown");
      },
    },
  });
  await expect(pendingOrder.mutate(flowOrder)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(orderJournal.read()).toEqual([flowOrder]);
  pendingOrder.dispose();
  const afterOrder = await adapter.listFlows(session, {
    budgetId: result.budgetId,
  });
  const recoveredOrder = createFlowCollection({
    context: session,
    lifetime: orderLifetime.signal,
    initial: afterOrder,
    journal: orderJournal,
    data: adapter,
  });
  const orderReceipt = await recoveredOrder.retry(flowOrder.requestId);
  expect(orderReceipt.entities.map(({ entity }) => entity.id)).toEqual(
    [...beforeOrder.items].reverse().map((row) => row.id),
  );
  expect(recoveredOrder.getSnapshot().confirmed).toEqual(afterOrder.items);
  expect(orderJournal.read()).toEqual([]);
  for (const { entity } of orderReceipt.entities) {
    const before = beforeOrder.items.find((row) => row.id === entity.id)!;
    expect(entity.version).toBe(before.version + 1);
    expect(entity.schedules).toEqual(before.schedules);
  }
  await expect(adapter.mutateFlow(session, flowOrder)).resolves.toEqual(
    orderReceipt,
  );
  expect(
    await database.sql(
      `SELECT balance FROM public.accounts WHERE id='${result.accountId}'`,
    ),
  ).toBe("1750");
  orderLifetime.abort();
  const deletionImpact = await adapter.readFlowDeletionImpact(session, {
    budgetId: result.budgetId,
    flowId: aggregate.id,
  });
  const removeFlow = flowCommandSchema.parse({
    command: "flow.delete",
    requestId: id(9973),
    budgetId: result.budgetId,
    flowId: aggregate.id,
    expectedVersion: deletionImpact.flow.version,
    expectedScopeRevision: deletionImpact.scopeRevision,
    replacement: null,
  });
  const deleteLifetime = new AbortController();
  const deleteJournal = createBrowserFlowJournal(
    memoryStorage(),
    { instance: session.instanceId, user: session.userId },
    result.budgetId,
  );
  const pendingDelete = createFlowCollection({
    context: session,
    lifetime: deleteLifetime.signal,
    initial: afterOrder,
    journal: deleteJournal,
    data: {
      listFlows: adapter.listFlows,
      mutateFlow: async (...args) => {
        await adapter.mutateFlow(...args);
        throw platformError("transport_outcome_unknown");
      },
    },
  });
  await expect(pendingDelete.mutate(removeFlow)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(deleteJournal.read()).toEqual([removeFlow]);
  pendingDelete.dispose();
  const afterDelete = await adapter.listFlows(session, {
    budgetId: result.budgetId,
  });
  expect(afterDelete.items.some((flow) => flow.id === aggregate.id)).toBe(
    false,
  );
  const recoveredDelete = createFlowCollection({
    context: session,
    lifetime: deleteLifetime.signal,
    initial: afterDelete,
    journal: deleteJournal,
    data: adapter,
  });
  const deleteReceipt = await recoveredDelete.retry(removeFlow.requestId);
  expect(deleteReceipt).toEqual({
    requestId: removeFlow.requestId,
    scopeRevision: deletionImpact.scopeRevision + 1,
    entities: [],
    deleted: [
      {
        kind: "flow",
        budgetId: result.budgetId,
        id: aggregate.id,
        version: deletionImpact.flow.version + 1,
      },
    ],
  });
  expect(recoveredDelete.getSnapshot().confirmed).toEqual(afterDelete.items);
  expect(recoveredDelete.getSnapshot().pending).toEqual([]);
  expect(deleteJournal.read()).toEqual([]);
  await expect(adapter.mutateFlow(session, removeFlow)).resolves.toEqual(
    deleteReceipt,
  );
  expect(
    JSON.parse(
      await database.sql(`SELECT jsonb_build_object(
    'flows',(SELECT count(*) FROM public.flows WHERE id='${aggregate.id}'),
    'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${aggregate.id}'),
    'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${id(9973)}'),
    'balance',(SELECT balance FROM public.accounts WHERE id='${result.accountId}'));`),
    ),
  ).toEqual({ flows: 0, schedules: 0, receipts: 1, balance: 1750 });
  const deletionChanges = await adapter.readChanges(session, {
    scope: { kind: "budget", id: result.budgetId },
    afterRevision: deletionImpact.scopeRevision,
  });
  expect(deletionChanges).toMatchObject({
    state: "changes",
    scopeRevision: deletionImpact.scopeRevision + 1,
  });
  if (deletionChanges.state !== "changes")
    throw new Error("Expected committed flow deletion hints");
  expect(deletionChanges.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        entityKind: "flow",
        entityId: aggregate.id,
        operation: "delete",
      }),
      expect.objectContaining({
        entityKind: "budget",
        entityId: result.budgetId,
        operation: "invalidate",
      }),
    ]),
  );
  deleteLifetime.abort();
  await database.sql(personalExportSeed);
  const personalRequest = {
    operation: "begin" as const,
    requestId: id(9920),
    devicePreferences: {
      language: "es" as const,
      formatLocale: "es-ES",
      theme: "dark" as const,
    },
  };
  const personal = await adapter.personalExports.execute(
    session,
    personalRequest,
  );
  expect(
    await adapter.personalExports.execute(session, personalRequest),
  ).toEqual(personal);
  const metadata = await adapter.personalExports.execute(session, {
    operation: "context",
    exportId: personal.exportId,
  });
  if (metadata.operation !== "context")
    throw new Error("Expected personal capture context");
  const { operation: contextOperation, ...personalContext } = metadata;
  expect(contextOperation).toBe("context");
  const captured = personalExportContextSchema.parse(personalContext);
  await database.sql(
    `UPDATE public.product_records SET name='Synthetic edited after capture' WHERE id='${id(50007)}';`,
  );
  let position: PersonalExportReadContext = {
    context: captured,
    cursor: { row: 1, byte: 0 },
    limitBytes: 137,
    offsets: {},
  };
  const source: Uint8Array[] = [];
  let sourceRows = 0;
  for (let steps = 0; steps < 1000; steps++) {
    const reply = await adapter.personalExports.execute(session, {
      operation: "read",
      exportId: personal.exportId,
      cursor: position.cursor,
      limitBytes: position.limitBytes,
    });
    const decoded = await decodePersonalExportPart(reply, position);
    source.push(decoded.bytes);
    sourceRows += decoded.part.rows;
    if (decoded.part.next === null) break;
    position = {
      ...position,
      cursor: decoded.part.next,
      offsets: {
        ...position.offsets,
        [decoded.part.entity]: decoded.part.offset + decoded.part.byteCount,
      },
    };
  }
  expect(sourceRows).toBe(captured.rowCount);
  const plaintext = Buffer.concat(source).toString();
  expect(plaintext).toContain("Synthetic á🌲");
  expect(plaintext).not.toContain("Synthetic edited after capture");
  expect(plaintext).toContain('"interface_language": "es"');
  expect(
    await adapter.personalExports.execute(session, {
      operation: "renew",
      exportId: personal.exportId,
    }),
  ).toMatchObject({ operation: "renew", rowCount: captured.rowCount });
  expect(
    await adapter.personalExports.execute(session, {
      operation: "discard",
      exportId: personal.exportId,
    }),
  ).toMatchObject({ operation: "discard", state: "absent" });
  expect(
    await adapter.personalExports.execute(session, personalRequest),
  ).toEqual(personal);
  expect(
    await database.sql(
      "SELECT count(*) FROM eb_private.personal_export_sessions",
    ),
  ).toBe("0");
  const exportSession = createPersonalExportSession({
    connection,
    scope,
    exports: adapter.personalExports,
  });
  const heldExport = await exportSession.run(
    session,
    { ...personalRequest, requestId: id(9921) },
    async (held) => {
      held.assertActive();
      expect(held.capture.sourceId).toBe(session.userId);
      expect(held.capture.rowCount).toBe(captured.rowCount);
      expect(
        await adapter.personalExports.execute(session, {
          operation: "context",
          exportId: held.capture.exportId,
        }),
      ).toMatchObject({ ...held.capture, operation: "context" });
      return held.capture.exportId;
    },
  );
  expect(heldExport.release).toBe("confirmed");
  expect(
    await database.sql(
      "SELECT (SELECT count(*) FROM eb_private.personal_export_sessions),(SELECT count(*) FROM public.object_pins),(SELECT count(*) FROM eb_private.personal_export_receipts)",
    ),
  ).toBe("0|0|2");
  const restore = restoreStageRequestSchema.parse({
    operation: "begin",
    requestId: id(9903),
    manifest: restoreManifest(),
  });
  const opened = await adapter.restoreStaging.stage(session, restore);
  expect(opened.operation).toBe("begin");
  expect(await adapter.restoreStaging.stage(session, restore)).toEqual(opened);
  const stageId = opened.stageId;
  for (const [entity, row] of [
    ["budget", budgetRow],
    ["budget-guard", { budget_id: budgetRow.id, currency_locked: false }],
  ] as const) {
    const chunk = restoreStageRequestSchema.parse({
      operation: "append",
      stageId,
      entity,
      offset: 0,
      payload: encodedRow(row).toString("base64"),
    });
    const accepted = await adapter.restoreStaging.stage(session, chunk);
    expect(await adapter.restoreStaging.stage(session, chunk)).toEqual(
      accepted,
    );
  }
  await adapter.restoreStaging.stage(session, { operation: "finish", stageId });
  await adapter.restoreStaging.stage(session, {
    operation: "select",
    stageId,
    selectedStageIds: [stageId],
  });
  expect(
    await adapter.restoreStaging.stage(session, {
      operation: "project",
      stageId,
      offset: 0,
    }),
  ).toMatchObject({ state: "projected", rows: 2 });
  expect(
    await adapter.restoreStaging.stage(session, {
      operation: "review",
      stageId,
    }),
  ).toMatchObject({
    state: "reviewed",
    validation: { budgets: 1 },
    images: { images: 0 },
  });
  expect(
    await adapter.restoreStaging.stage(session, {
      operation: "renew",
      stageId,
    }),
  ).toMatchObject({ state: "rows-ready", projectionOffset: 2 });
  expect(
    await adapter.restoreStaging.stage(session, {
      operation: "status",
      stageId,
    }),
  ).toMatchObject({ selectedStageIds: [stageId] });
  expect(
    await adapter.restoreStaging.stage(session, {
      operation: "discard",
      stageId,
    }),
  ).toMatchObject({ state: "absent" });
  expect(
    await database.sql(
      "SELECT count(*) FROM eb_private.portable_restore_publications;",
    ),
  ).toBe("0");
  const staged = await database.sql(`BEGIN;${auth()}
    SELECT eb_private.fn_hosted_dispatch_configure('abcdefghijklmnopqrst','sb_publishable_${"p".repeat(32)}','sb_secret_${"s".repeat(32)}');
    SELECT eb_private.fn_hosted_dispatch_schedule(true);
    ${restoreJobSetup({ budgetOnly: true, requestOffset: 100000 })}
    SELECT current_setting('synthetic.publish_request');COMMIT;`);
  const commitRequest = restoreCommitRequestSchema.parse(
    JSON.parse(staged.split("\n").at(-2) ?? "null"),
  );
  const admitted = await adapter.restoreJobs.commit(session, commitRequest);
  expect(await adapter.restoreJobs.commit(session, commitRequest)).toEqual(
    admitted,
  );
  expect(
    await adapter.restoreJobs.read(session, { jobId: admitted.jobId }),
  ).toMatchObject({
    requestId: commitRequest.requestId,
    stageId: commitRequest.stageId,
    job: { state: "queued" },
    publication: null,
  });
  await database.sql("SELECT eb_private.fn_hosted_dispatch_tick()");
  expect(
    await adapter.restoreJobs.read(session, { jobId: admitted.jobId }),
  ).toMatchObject({ job: { state: "running" }, publication: null });
  await database.sql("SELECT eb_private.fn_hosted_dispatch_tick()");
  const restored = await adapter.restoreJobs.read(session, {
    jobId: admitted.jobId,
  });
  expect(restored).toMatchObject({
    job: { state: "succeeded", progressDone: 1 },
    publication: { state: "published", sourceRows: 2, selectedStages: 1 },
  });
  expect(
    await database.sql(
      `SELECT count(*) FROM public.budget_access WHERE budget_id=(${json(restored.publication!.budgets[0])}#>>'{}')::uuid AND user_id='${id(1)}' AND role='owner'`,
    ),
  ).toBe("1");
  const completion = {
    command: "onboarding.complete",
    requestId: id(9930),
  } as const;
  const beforeWelcome = await adapter.listBudgets(session);
  const completed = await adapter.completeOnboarding(session, completion);
  expect(completed).toMatchObject({
    requestId: completion.requestId,
    welcomeComplete: true,
  });
  await expect(
    adapter.completeOnboarding(session, completion),
  ).resolves.toEqual(completed);
  expect((await adapter.listBudgets(session)).budgets).toEqual(
    beforeWelcome.budgets,
  );
  await expect(adapter.bootstrap(connection)).resolves.toMatchObject({
    welcomeComplete: true,
  });
  const navigation = await adapter.readBudgetNavigation(session);
  const orderedBudgetIds = [...navigation.orderedBudgetIds].reverse();
  const reordered = await adapter.mutateBudgetNavigation(session, {
    command: "budget.reorder",
    requestId: id(9931),
    expectedVersion: navigation.version,
    orderedBudgetIds,
  });
  expect(reordered.orderedBudgetIds).toEqual(orderedBudgetIds);
  expect(
    (await adapter.listBudgets(session)).budgets.map((budget) => budget.id),
  ).toEqual(orderedBudgetIds);
  const selection = {
    command: "budget.select",
    requestId: id(9932),
    expectedVersion: reordered.version,
    budgetId: orderedBudgetIds[0] ?? null,
  } as const;
  const selected = await adapter.mutateBudgetNavigation(session, selection);
  await expect(
    adapter.mutateBudgetNavigation(session, selection),
  ).resolves.toEqual(selected);
  await expect(adapter.bootstrap(connection)).resolves.toMatchObject({
    selectedBudgetId: selection.budgetId,
  });
  // Independent atomic-Save state does not alter earlier family assertions.
  const saveBudget = id(9970),
    saveAccount = id(9971),
    saveCategory = id(9972),
    saveFlow = id(9973),
    saveSchedule = id(9974),
    oldPayment = id(9975);
  await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${saveBudget}','Synthetic combined Save','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${saveBudget}','${id(1)}','owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${saveBudget}');
    INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES('${saveAccount}','${saveBudget}','Synthetic account','checking',1000);
    INSERT INTO public.categories(id,budget_id,name,type) VALUES('${saveCategory}','${saveBudget}','Synthetic category','expense');
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${saveFlow}','${saveBudget}','${saveAccount}','${saveCategory}','Synthetic flow');
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${saveSchedule}','${saveBudget}','${saveFlow}',100,'one-time','2026-01-01');
    INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES('${oldPayment}','${saveBudget}','${saveFlow}','${saveSchedule}','${saveSchedule}',1,'2026-01-01',25,'Original','manual','applied');`);
  const saveCommand = occurrenceSaveCommandSchema.parse({
    command: "occurrence.save",
    requestId: id(9976),
    budgetId: saveBudget,
    flowId: saveFlow,
    scheduleId: saveSchedule,
    position: 1,
    expectedFlowVersion: 1,
    change: {
      operation: "update",
      expectedVersion: null,
      patch: { name: { operation: "set", value: "Synthetic saved" } },
    },
    transactions: [
      {
        operation: "create",
        operationId: id(9977),
        input: { date: "2026-01-03", amount: 40, description: null },
      },
      {
        operation: "update",
        operationId: id(9978),
        transactionId: oldPayment,
        expectedVersion: 1,
        patch: { amount: 30 },
      },
    ],
  });
  const originalSaveRead = await adapter.readBudgetOccurrences(session, {
    budgetId: saveBudget,
  });
  const saveIntent = occurrenceSaveIntent(saveCommand, {
    flow: originalSaveRead.flows[0],
    change: null,
    transactions: originalSaveRead.openTransactions,
    accounts: originalSaveRead.accounts,
    categories: originalSaveRead.categories,
  });
  const saveLifetime = new AbortController();
  const saveJournal = createBrowserOccurrenceJournal(
    memoryStorage(),
    {
      instance: session.instanceId,
      user: session.userId,
    },
    saveBudget,
  );
  let loseSaveReply = false;
  const saveOwner = createBudgetOccurrenceCollection({
    context: session,
    lifetime: saveLifetime.signal,
    journal: saveJournal,
    initial: {
      budgetId: saveBudget,
      permission: "owner",
      scopeRevision: originalSaveRead.scopeRevision,
    },
    data: {
      ...adapter,
      async mutateOccurrenceSave(context, command, options) {
        expect(command).not.toHaveProperty("baseline");
        expect(saveJournal.read()).toHaveLength(1);
        const actual = await adapter.mutateOccurrenceSave(
          context,
          command,
          options,
        );
        if (loseSaveReply) throw platformError("transport_outcome_unknown");
        return actual;
      },
    },
  });
  let recoveredSave:
    ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
  try {
    await saveOwner.refresh();
    const saved = occurrenceSaveResultSchema.parse(
      await saveOwner.mutate(saveIntent),
    );
    expect(matchesOccurrenceSaveIntent(saveIntent, saved)).toBe(true);
    expect(saveOwner.getSnapshot().data).toEqual(originalSaveRead);
    expect(saveOwner.getSnapshot().presentation?.committed).toEqual([saved]);
    expect(saveJournal.read()).toEqual([]);
    await expect(
      adapter.mutateOccurrenceSave(session, saveCommand),
    ).resolves.toEqual(saved);
    expect(saved.created).toHaveLength(1);
    expect(saved.created[0]!.operationId).toBe(id(9977));
    expect(
      saved.entities
        .filter((row) => row.kind === "transaction")
        .map((row) => ({
          id: row.entity.id,
          amount: row.entity.amount,
          version: row.entity.version,
        }))
        .toSorted((a, b) => a.amount - b.amount),
    ).toEqual([
      { id: oldPayment, amount: 30, version: 2 },
      { id: saved.created[0]!.transactionId, amount: 40, version: 1 },
    ]);
    const cancelCreated = occurrenceSaveCommandSchema.parse({
      ...saveCommand,
      requestId: id(9979),
      expectedFlowVersion: 2,
      change: { operation: "reset", expectedVersion: 1 },
      transactions: [
        {
          operation: "delete",
          operationId: id(9980),
          transactionId: saved.created[0]!.transactionId,
          expectedVersion: 1,
        },
      ],
    });
    const savedRead = await adapter.readBudgetOccurrences(session, {
      budgetId: saveBudget,
    });
    const cancelIntent = occurrenceSaveIntent(cancelCreated, {
      flow: savedRead.flows[0],
      change: savedRead.changes[0],
      transactions: savedRead.openTransactions,
      accounts: savedRead.accounts,
      categories: savedRead.categories,
    });
    await saveOwner.refresh();
    expect(saveOwner.getSnapshot().data).toEqual(savedRead);
    loseSaveReply = true;
    await expect(saveOwner.mutate(cancelIntent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(saveJournal.read()).toEqual([cancelIntent]);
    saveOwner.dispose();
    const deletedCreated = await adapter.mutateOccurrenceSave(
      session,
      cancelCreated,
    );
    expect(matchesOccurrenceSaveIntent(cancelIntent, deletedCreated)).toBe(
      true,
    );
    expect(deletedCreated.deleted.map((row) => row.kind).toSorted()).toEqual([
      "occurrence-change",
      "transaction",
    ]);
    const newerSaveRead = await adapter.readBudgetOccurrences(session, {
      budgetId: saveBudget,
    });
    expect(newerSaveRead.changes).toEqual([]);
    expect(newerSaveRead.openTransactions.map((row) => row.id)).toEqual([
      oldPayment,
    ]);
    recoveredSave = createBudgetOccurrenceCollection({
      context: session,
      lifetime: saveLifetime.signal,
      journal: saveJournal,
      data: adapter,
      initial: {
        budgetId: saveBudget,
        permission: "owner",
        scopeRevision: newerSaveRead.scopeRevision,
      },
    });
    await recoveredSave.refresh();
    expect(recoveredSave.getSnapshot().pending).toMatchObject([
      { requestId: cancelIntent.requestId, status: "uncertain" },
    ]);
    expect(recoveredSave.getSnapshot().presentation?.pending).toEqual([]);
    await expect(recoveredSave.retry(cancelIntent.requestId)).resolves.toEqual(
      deletedCreated,
    );
    expect(recoveredSave.getSnapshot().data).toEqual(newerSaveRead);
    expect(recoveredSave.getSnapshot().presentation?.committed).toEqual([]);
    expect(saveJournal.read()).toEqual([]);
    await expect(
      adapter.mutateOccurrenceSave(session, saveCommand),
    ).resolves.toEqual(saved);
    expect(
      matchesOccurrenceSaveIntent(
        saveIntent,
        await adapter.mutateOccurrenceSave(session, saveCommand),
      ),
    ).toBe(true);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${saveAccount}'),'version',(SELECT version FROM public.flows WHERE id='${saveFlow}'),'payments',(SELECT jsonb_agg(jsonb_build_array(id,amount,description,version)) FROM public.transactions WHERE budget_id='${saveBudget}'),'changes',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id='${saveBudget}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id='${saveBudget}'))`,
        ),
      ),
    ).toEqual({
      balance: 995,
      version: 3,
      payments: [[oldPayment, 30, "Original", 2]],
      changes: 0,
      receipts: 2,
    });
  } finally {
    saveLifetime.abort();
    saveOwner.dispose();
    recoveredSave?.dispose();
  }
  const moveSchedule = id(9981);
  await database.sql(
    `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${moveSchedule}','${saveBudget}','${saveFlow}',100,'one-time','2026-02-01');`,
  );
  const originalMoveRead = await adapter.readBudgetOccurrences(session, {
    budgetId: saveBudget,
  });
  const moveCommand = occurrenceMoveCommandSchema.parse({
    command: "occurrence.move",
    requestId: id(9982),
    budgetId: saveBudget,
    expectedScopeRevision: originalMoveRead.scopeRevision,
    moves: [saveSchedule, moveSchedule].map((scheduleId, index) => ({
      flowId: saveFlow,
      scheduleId,
      position: 1,
      expectedFlowVersion: originalMoveRead.flows[0]!.version,
      expectedVersion: null,
      payOnDate: "2026-02-10",
      sortOrder: String(index + 1),
    })),
  });
  const moveLifetime = new AbortController();
  const moveStorage = memoryStorage();
  const moveJournal = createBrowserOccurrenceJournal(
    moveStorage,
    { instance: session.instanceId, user: session.userId },
    saveBudget,
  );
  let loseMoveReply = false;
  const moveOwner = createBudgetOccurrenceCollection({
    context: session,
    lifetime: moveLifetime.signal,
    journal: moveJournal,
    initial: {
      budgetId: saveBudget,
      permission: "owner",
      scopeRevision: originalMoveRead.scopeRevision,
    },
    data: {
      ...adapter,
      async mutateOccurrenceMove(context, command, options) {
        expect(command).not.toHaveProperty("baseline");
        expect(command).not.toHaveProperty("planner");
        expect(moveJournal.read()).toHaveLength(1);
        const actual = await adapter.mutateOccurrenceMove(
          context,
          command,
          options,
        );
        if (loseMoveReply) throw platformError("transport_outcome_unknown");
        return actual;
      },
    },
  });
  let recoveredMove:
    ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
  try {
    await moveOwner.refresh();
    const pinnedMove = occurrenceMoveIntent(moveCommand, originalMoveRead);
    const moved = occurrenceMoveResultSchema.parse(
      await moveOwner.mutate(pinnedMove),
    );
    expect(moveOwner.getSnapshot().data).toEqual(originalMoveRead);
    expect(moveOwner.getSnapshot().presentation?.committed).toEqual([moved]);
    expect(moveJournal.read()).toEqual([]);
    await expect(
      adapter.mutateOccurrenceMove(session, moveCommand),
    ).resolves.toEqual(moved);
    expect(matchesOccurrenceMoveIntent(pinnedMove, moved)).toBe(true);
    expect(
      matchesOccurrenceMoveIntent(
        JSON.parse(JSON.stringify(pinnedMove)),
        moved,
      ),
    ).toBe(true);
    expect(
      moved.entities
        .filter((row) => row.kind === "flow")
        .map((row) => row.entity.version),
    ).toEqual([4]);
    expect(
      moved.entities
        .filter((row) => row.kind === "occurrence-change")
        .map((row) => ({
          scheduleId: row.entity.scheduleId,
          position: row.entity.position,
          payOnDate: row.entity.payOnDate,
          sortOrder: row.entity.sortOrder,
          version: row.entity.version,
        })),
    ).toEqual(
      [saveSchedule, moveSchedule].map((scheduleId, index) => ({
        scheduleId,
        position: 1,
        payOnDate: "2026-02-10",
        sortOrder: String(index + 1),
        version: 1,
      })),
    );
    expect(moved.scopeRevision).toBe(originalMoveRead.scopeRevision + 1);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${saveAccount}'),'version',(SELECT version FROM public.flows WHERE id='${saveFlow}'),'payments',(SELECT jsonb_agg(jsonb_build_array(id,amount,description,version)) FROM public.transactions WHERE budget_id='${saveBudget}'),'changes',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id='${saveBudget}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id='${saveBudget}'))`,
        ),
      ),
    ).toEqual({
      balance: 995,
      version: 4,
      payments: [[oldPayment, 30, "Original", 2]],
      changes: 2,
      receipts: 3,
    });
    const beforePreparedMove = await adapter.readBudgetOccurrences(session, {
      budgetId: saveBudget,
    });
    await moveOwner.refresh();
    expect(moveOwner.getSnapshot().data).toEqual(beforePreparedMove);
    const preparedMove = preparePlannerMove(
      beforePreparedMove,
      {
        eventId: `${moveSchedule}:1`,
        payOnDate: "2026-02-10",
        afterId: null,
      },
      id(9983),
      "en-US",
    )!;
    expect(preparedMove.moves).toEqual([
      {
        flowId: saveFlow,
        scheduleId: moveSchedule,
        position: 1,
        expectedFlowVersion: 4,
        expectedVersion: 1,
        payOnDate: "2026-02-10",
        sortOrder: "0",
      },
    ]);
    expect(preparedMove.planner).toMatchObject({
      moving: {
        scheduleId: moveSchedule,
        dueDate: "2026-02-01",
        payOnDate: "2026-02-10",
      },
      anchor: null,
    });
    const preparedCommand = occurrenceMoveIntentCommand(preparedMove);
    expect(preparedCommand).not.toHaveProperty("planner");
    loseMoveReply = true;
    await expect(moveOwner.mutate(preparedMove)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(moveOwner.getSnapshot().data).toEqual(beforePreparedMove);
    expect(moveOwner.getSnapshot().presentation?.committed).toEqual([]);
    expect(moveJournal.read()).toEqual([preparedMove]);
    moveOwner.dispose();
    const recoveredMoveJournal = createBrowserOccurrenceJournal(
      moveStorage,
      { instance: session.instanceId, user: session.userId },
      saveBudget,
    );
    recoveredMove = createBudgetOccurrenceCollection({
      context: session,
      lifetime: moveLifetime.signal,
      journal: recoveredMoveJournal,
      initial: {
        budgetId: saveBudget,
        permission: "owner",
        scopeRevision: beforePreparedMove.scopeRevision,
      },
      data: adapter,
    });
    await recoveredMove.refresh();
    const confirmedAfterLostMove = recoveredMove.getSnapshot().data;
    expect(confirmedAfterLostMove?.scopeRevision).toBe(
      beforePreparedMove.scopeRevision + 1,
    );
    expect(recoveredMove.getSnapshot().presentation?.pending).toEqual([]);
    expect(recoveredMoveJournal.read()).toEqual([preparedMove]);
    const preparedReceipt = occurrenceMoveResultSchema.parse(
      await recoveredMove.retry(preparedMove.requestId),
    );
    expect(recoveredMove.getSnapshot().data).toEqual(confirmedAfterLostMove);
    expect(recoveredMove.getSnapshot().presentation?.committed).toEqual([]);
    expect(recoveredMoveJournal.read()).toEqual([]);
    expect(
      matchesOccurrenceMoveIntent(
        JSON.parse(JSON.stringify(preparedMove)),
        preparedReceipt,
      ),
    ).toBe(true);
    await expect(
      adapter.mutateOccurrenceMove(session, preparedCommand),
    ).resolves.toEqual(preparedReceipt);
    const afterPreparedMove = await adapter.readBudgetOccurrences(session, {
      budgetId: saveBudget,
    });
    expect(afterPreparedMove.scopeRevision).toBe(
      beforePreparedMove.scopeRevision + 1,
    );
    expect(afterPreparedMove.accounts).toEqual(beforePreparedMove.accounts);
    expect(afterPreparedMove.openTransactions).toEqual(
      beforePreparedMove.openTransactions,
    );
    expect(afterPreparedMove.flows[0]!.schedules).toEqual(
      beforePreparedMove.flows[0]!.schedules,
    );
    expect(
      afterPreparedMove.changes.find((row) => row.scheduleId === moveSchedule),
    ).toMatchObject({
      sortOrder: "0",
      payOnDate: "2026-02-10",
      version: 2,
    });
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_object('version',(SELECT version FROM public.flows WHERE id='${saveFlow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id='${saveBudget}'))`,
        ),
      ),
    ).toEqual({ version: 5, receipts: 4 });
  } finally {
    moveLifetime.abort();
    moveOwner.dispose();
    recoveredMove?.dispose();
  }
  // The shared owner reaches actual deletion SQL and recovers a lost committed reply.
  const deletionBudget = id(10500);
  await database.sql(`BEGIN;
    INSERT INTO public.budgets(id,name,currency) VALUES('${deletionBudget}','Synthetic explicit History deletion','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${deletionBudget}','${id(1)}','owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${deletionBudget}');
    ${deletionSeed().replaceAll(budget, deletionBudget)} COMMIT;`);
  const deletionRead = await adapter.readBudgetOccurrences(session, {
    budgetId: deletionBudget,
  });
  const archive = await adapter.readHistoryTransactions(session, {
    budgetId: deletionBudget,
    historyId: deletionHistory,
    expectedVersion: 1,
    expectedScopeRevision: deletionRead.scopeRevision,
  });
  const removal = historyDeletionIntent(
    id(10501),
    historyDeletionContext(deletionRead, deletionHistory, archive),
  );
  const deletionStorage = memoryStorage();
  const deletionJournal = createBrowserOccurrenceJournal(
    deletionStorage,
    { instance: session.instanceId, user: session.userId },
    deletionBudget,
  );
  const deletionLifetime = new AbortController();
  const deletionOwner = createBudgetOccurrenceCollection({
    context: session,
    lifetime: deletionLifetime.signal,
    journal: deletionJournal,
    initial: {
      budgetId: deletionBudget,
      permission: "owner",
      scopeRevision: deletionRead.scopeRevision,
    },
    data: {
      ...adapter,
      async mutateHistoryDeletion(context, command, options) {
        await adapter.mutateHistoryDeletion(context, command, options);
        throw platformError("transport_outcome_unknown");
      },
    },
  });
  let recoveredDeletion:
    ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
  try {
    await deletionOwner.refresh();
    await expect(deletionOwner.mutate(removal)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(deletionJournal.read()).toEqual([removal]);
    expect(deletionOwner.getSnapshot().data).toEqual(deletionRead);
    deletionOwner.dispose();
    recoveredDeletion = createBudgetOccurrenceCollection({
      context: session,
      lifetime: deletionLifetime.signal,
      journal: deletionJournal,
      initial: {
        budgetId: deletionBudget,
        permission: "owner",
        scopeRevision: deletionRead.scopeRevision,
      },
      data: adapter,
    });
    // Replay before a new read exercises the receipt-driven complete reload.
    const tombstone = historyDeletionResultSchema.parse(
      await recoveredDeletion.retry(removal.requestId),
    );
    await recoveredDeletion.settled();
    expect(tombstone).toEqual({
      requestId: removal.requestId,
      scopeRevision: deletionRead.scopeRevision + 1,
      entities: [],
      deleted: [
        {
          kind: "history",
          id: deletionHistory,
          budgetId: deletionBudget,
          version: 2,
        },
      ],
    });
    const after = recoveredDeletion.getSnapshot().data!;
    expect(after.history).toEqual([]);
    expect(after.openTransactions).toEqual([]);
    expect(after.accounts).toEqual(deletionRead.accounts);
    expect(after.flows[0]!.schedules[0]).toMatchObject({
      id: deletionSchedule,
      resolvedPositions: [1],
      removedHistoryPositions: [1],
      version: 2,
    });
    expect(recoveredDeletion.getSnapshot()).toMatchObject({
      scopeRevision: deletionRead.scopeRevision + 1,
      latestRevision: deletionRead.scopeRevision + 1,
      pending: [],
      error: null,
    });
    expect(deletionJournal.read()).toEqual([]);
    await expect(
      adapter.mutateHistoryDeletion(
        session,
        historyDeletionIntentCommand(removal),
      ),
    ).resolves.toEqual(tombstone);
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object(
      'payment',(SELECT jsonb_build_object('id',id,'amount',amount,'date',date,'description',description,'source',source,'balanceState',balance_state,'flowId',flow_id,'historyId',history_id,'liveScheduleId',live_schedule_id,'scheduleId',schedule_id,'position',position,'version',version) FROM public.transactions WHERE id='${deletionTransaction}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${removal.requestId}'))`),
      ),
    ).toEqual({
      payment: {
        id: deletionTransaction,
        amount: 123,
        date: "2026-01-01",
        description: "Synthetic preserved payment",
        source: "manual",
        balanceState: "applied",
        flowId: null,
        historyId: null,
        liveScheduleId: null,
        scheduleId: deletionSchedule,
        position: 1,
        version: 2,
      },
      receipts: 1,
    });
  } finally {
    deletionLifetime.abort();
    deletionOwner.dispose();
    recoveredDeletion?.dispose();
  }
  // Exercise bulk reference ownership with actual commits, including a valid empty batch.
  const replacementId = (value: string) => id(Number(value.slice(-12)) + 20000);
  const replacementBudget = replacementId(budget);
  const isolatedReplacementSeed = replacementSeed.replace(
    /00000000-0000-4000-8000-\d{12}/g,
    replacementId,
  );
  await database.sql(`BEGIN;
    INSERT INTO public.budgets(id,name,currency) VALUES('${replacementBudget}','Synthetic bulk replacement','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${replacementBudget}','${id(1)}','owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${replacementBudget}');
    ${isolatedReplacementSeed} COMMIT;`);
  for (const empty of [false, true]) {
    const before = await adapter.readBudgetOccurrences(session, {
      budgetId: replacementBudget,
    });
    const financialBefore: unknown = JSON.parse(
      await database.sql(`SELECT ${replacementFinancialSnapshot}`),
    );
    const intent = flowCategoryReplacementIntent(
      {
        command: "flow.replaceCategory",
        requestId: id(empty ? 20771 : 20770),
        budgetId: replacementBudget,
        expectedScopeRevision: before.scopeRevision,
        oldCategoryId: replacementId(replacementSource),
        newCategoryId: replacementId(replacementDestination),
      },
      before,
    );
    expect(intent.baseline.flows).toHaveLength(empty ? 0 : 2);
    const journal = createBrowserOccurrenceJournal(
      memoryStorage(),
      { instance: session.instanceId, user: session.userId },
      replacementBudget,
    );
    const lifetime = new AbortController();
    const initial = {
      budgetId: replacementBudget,
      permission: "owner",
      scopeRevision: before.scopeRevision,
    };
    const owner = createBudgetOccurrenceCollection({
      context: session,
      lifetime: lifetime.signal,
      journal,
      initial,
      data: {
        ...adapter,
        async mutateFlowCategoryReplacement(context, command, options) {
          expect(command).toEqual(flowCategoryReplacementIntentCommand(intent));
          expect(command).not.toHaveProperty("baseline");
          await adapter.mutateFlowCategoryReplacement(
            context,
            command,
            options,
          );
          throw platformError("transport_outcome_unknown");
        },
      },
    });
    let recovered:
      ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
    try {
      await owner.refresh();
      await expect(owner.mutate(intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(journal.read()).toEqual([intent]);
      expect(owner.getSnapshot().data).toEqual(before);
      owner.dispose();
      recovered = createBudgetOccurrenceCollection({
        context: session,
        lifetime: lifetime.signal,
        journal,
        initial,
        data: adapter,
      });
      // Retry before reading: the durable original must match the exact stored receipt.
      const committed = flowCategoryReplacementResultSchema.parse(
        await recovered.retry(intent.requestId),
      );
      expect(matchesFlowCategoryReplacementIntent(intent, committed)).toBe(
        true,
      );
      expect(committed.updatedCount).toBe(empty ? 0 : 2);
      expect(committed.scopeRevision).toBe(before.scopeRevision + 1);
      await recovered.settled();
      const after = recovered.getSnapshot().data!;
      expect(after.scopeRevision).toBe(committed.scopeRevision);
      expect(after.flows).toEqual(
        before.flows.map(
          (flow) =>
            committed.entities.find((row) => row.entity.id === flow.id)
              ?.entity ?? flow,
        ),
      );
      expect(after.accounts).toEqual(before.accounts);
      expect(after.categories).toEqual(before.categories);
      expect(after.changes).toEqual(before.changes);
      expect(after.history).toEqual(before.history);
      expect(after.openTransactions).toEqual(before.openTransactions);
      expect(recovered.getSnapshot()).toMatchObject({
        scopeRevision: committed.scopeRevision,
        latestRevision: committed.scopeRevision,
        pending: [],
        error: null,
      });
      expect(recovered.getSnapshot().presentation?.committed).toEqual([]);
      expect(journal.read()).toEqual([]);
      await expect(
        adapter.mutateFlowCategoryReplacement(
          session,
          flowCategoryReplacementIntentCommand(intent),
        ),
      ).resolves.toEqual(committed);
      expect(
        JSON.parse(
          await database.sql(
            `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${intent.requestId}'`,
          ),
        ),
      ).toBe(1);
      expect(
        JSON.parse(
          await database.sql(`SELECT ${replacementFinancialSnapshot}`),
        ),
      ).toEqual(financialBefore);
      await expect(
        adapter.mutateFlowCategoryReplacement(session, {
          ...flowCategoryReplacementIntentCommand(intent),
          requestId: id(empty ? 20773 : 20772),
        }),
      ).rejects.toMatchObject({ code: "version_conflict" });
      expect(
        JSON.parse(
          await database.sql(`SELECT ${replacementFinancialSnapshot}`),
        ),
      ).toEqual(financialBefore);
    } finally {
      lifetime.abort();
      owner.dispose();
      recovered?.dispose();
    }
  }
  // Account replacement moves one net live contribution and never reapplies it after reply loss.
  const accountReplacementId = (value: string) =>
    id(Number(value.slice(-12)) + 30000);
  const accountReplacementBudget = accountReplacementId(budget);
  const isolatedAccountReplacementSeed = accountReplacementSeed.replace(
    /00000000-0000-4000-8000-\d{12}/g,
    accountReplacementId,
  );
  await database.sql(`BEGIN;
    INSERT INTO public.budgets(id,name,currency) VALUES('${accountReplacementBudget}','Synthetic bulk account replacement','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${accountReplacementBudget}','${id(1)}','owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${accountReplacementBudget}');
    ${isolatedAccountReplacementSeed} COMMIT;`);
  const beforeReferenceReads: unknown = JSON.parse(
    await database.sql(`SELECT ${accountReplacementSnapshot}`),
  );
  const completeReferenceFlows = await adapter.listFlows(session, {
    budgetId: accountReplacementBudget,
  });
  for (const { reference, expectedIds, column } of [
    {
      reference: {
        kind: "account",
        id: accountReplacementId(accountReplacementSource),
      },
      expectedIds: [accountReplacementFlow, accountReplacementSecondFlow].map(
        accountReplacementId,
      ),
      column: "account_id",
    },
    {
      reference: {
        kind: "account",
        id: accountReplacementId(accountReplacementOther),
      },
      expectedIds: [
        accountReplacementUnrelatedFlow,
        accountReplacementTransferFlow,
      ].map(accountReplacementId),
      column: "account_id",
    },
    {
      reference: {
        kind: "category",
        id: accountReplacementId(replacementSource),
      },
      expectedIds: [accountReplacementFlow, accountReplacementSecondFlow].map(
        accountReplacementId,
      ),
      column: "category_id",
    },
    {
      reference: { kind: "account", id: result.accountId },
      expectedIds: [],
      column: "account_id",
    },
    {
      reference: { kind: "category", id: id(39999) },
      expectedIds: [],
      column: "category_id",
    },
  ]) {
    const selected = await adapter.listFlowReferences(session, {
      budgetId: accountReplacementBudget,
      reference,
    });
    expect(selected).toEqual({
      ...completeReferenceFlows,
      reference,
      items: expectedIds.map((target) =>
        completeReferenceFlows.items.find((flow) => flow.id === target),
      ),
    });
    expect(selected.items.map((flow) => flow.id)).toEqual(expectedIds);
    const storedIds: unknown = JSON.parse(
      await database.sql(
        `SELECT COALESCE(jsonb_agg(id ORDER BY sort_order,id),'[]'::jsonb)
       FROM public.flows WHERE budget_id='${accountReplacementBudget}' AND ${column}='${reference.id}';`,
      ),
    );
    expect(storedIds).toEqual(expectedIds);
  }
  await expect(
    adapter.listFlowReferences(session, {
      budgetId: id(39999),
      reference: {
        kind: "account",
        id: accountReplacementId(accountReplacementSource),
      },
    }),
  ).rejects.toMatchObject({ code: "denied" });
  expect(
    JSON.parse(await database.sql(`SELECT ${accountReplacementSnapshot}`)),
  ).toEqual(beforeReferenceReads);
  for (const empty of [false, true]) {
    const before = await adapter.readBudgetOccurrences(session, {
      budgetId: accountReplacementBudget,
    });
    const financialBefore: unknown = JSON.parse(
      await database.sql(`SELECT ${accountReplacementStableSnapshot}`),
    );
    const intent = flowAccountReplacementIntent(
      {
        command: "flow.replaceAccount",
        requestId: id(empty ? 30771 : 30770),
        budgetId: accountReplacementBudget,
        expectedScopeRevision: before.scopeRevision,
        oldAccountId: accountReplacementId(accountReplacementSource),
        newAccountId: accountReplacementId(accountReplacementDestination),
      },
      before,
    );
    expect(intent.baseline.flows).toHaveLength(empty ? 0 : 3);
    const journal = createBrowserOccurrenceJournal(
      memoryStorage(),
      { instance: session.instanceId, user: session.userId },
      accountReplacementBudget,
    );
    const lifetime = new AbortController();
    const initial = {
      budgetId: accountReplacementBudget,
      permission: "owner",
      scopeRevision: before.scopeRevision,
    };
    const owner = createBudgetOccurrenceCollection({
      context: session,
      lifetime: lifetime.signal,
      journal,
      initial,
      data: {
        ...adapter,
        async mutateFlowAccountReplacement(context, command, options) {
          expect(command).toEqual(flowAccountReplacementIntentCommand(intent));
          expect(command).not.toHaveProperty("baseline");
          await adapter.mutateFlowAccountReplacement(context, command, options);
          throw platformError("transport_outcome_unknown");
        },
      },
    });
    let recovered:
      ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
    try {
      await owner.refresh();
      await expect(owner.mutate(intent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(journal.read()).toEqual([intent]);
      expect(owner.getSnapshot().data).toEqual(before);
      owner.dispose();
      recovered = createBudgetOccurrenceCollection({
        context: session,
        lifetime: lifetime.signal,
        journal,
        initial,
        data: adapter,
      });
      // Retry before reading: the durable original must match the exact stored receipt.
      const committed = flowAccountReplacementResultSchema.parse(
        await recovered.retry(intent.requestId),
      );
      expect(matchesFlowAccountReplacementIntent(intent, committed)).toBe(true);
      expect(committed.updatedCount).toBe(empty ? 0 : 3);
      expect(committed.scopeRevision).toBe(before.scopeRevision + 1);
      await recovered.settled();
      const after = recovered.getSnapshot().data!;
      expect(after.scopeRevision).toBe(committed.scopeRevision);
      expect(after.flows).toEqual(
        before.flows.map(
          (flow) =>
            committed.entities.find(
              (row) => row.kind === "flow" && row.entity.id === flow.id,
            )?.entity ?? flow,
        ),
      );
      expect(after.accounts).toEqual(
        before.accounts.map(
          (account) =>
            committed.entities.find(
              (row) => row.kind === "account" && row.entity.id === account.id,
            )?.entity ?? account,
        ),
      );
      expect(
        after.accounts.map((row) => [row.id, row.balance, row.version]),
      ).toEqual([
        [accountReplacementId(accountReplacementSource), 877, 2],
        [accountReplacementId(accountReplacementDestination), 1015, 2],
        [accountReplacementId(accountReplacementOther), 960, 1],
      ]);
      expect(after.categories).toEqual(before.categories);
      expect(after.changes).toEqual(before.changes);
      expect(after.history).toEqual(before.history);
      expect(after.openTransactions).toEqual(before.openTransactions);
      expect(recovered.getSnapshot()).toMatchObject({
        scopeRevision: committed.scopeRevision,
        latestRevision: committed.scopeRevision,
        pending: [],
        error: null,
      });
      expect(recovered.getSnapshot().presentation?.committed).toEqual([]);
      expect(journal.read()).toEqual([]);
      await expect(
        adapter.mutateFlowAccountReplacement(
          session,
          flowAccountReplacementIntentCommand(intent),
        ),
      ).resolves.toEqual(committed);
      expect(
        JSON.parse(
          await database.sql(
            `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${intent.requestId}'`,
          ),
        ),
      ).toBe(1);
      expect(
        JSON.parse(
          await database.sql(`SELECT ${accountReplacementStableSnapshot}`),
        ),
      ).toEqual(financialBefore);
      await expect(
        adapter.mutateFlowAccountReplacement(session, {
          ...flowAccountReplacementIntentCommand(intent),
          requestId: id(empty ? 30773 : 30772),
        }),
      ).rejects.toMatchObject({ code: "version_conflict" });
      expect(
        JSON.parse(
          await database.sql(`SELECT ${accountReplacementStableSnapshot}`),
        ),
      ).toEqual(financialBefore);
    } finally {
      lifetime.abort();
      owner.dispose();
      recovered?.dispose();
    }
  }

  const disposalCreated = await adapter.mutateBudget(session, {
    command: "budget.create",
    requestId: id(30800),
    input: {
      name: "Synthetic disposal",
      currency: "JPY",
      receiptsFirst: false,
      shareDetailsVisibleToAll: false,
    },
  });
  const disposalBudget = disposalCreated.entities[0]?.entity;
  if (!disposalBudget) throw new Error("Expected synthetic disposal budget");
  await adapter.mutateAccount(
    session,
    accountCommandSchema.parse({
      command: "account.create",
      requestId: id(30801),
      budgetId: disposalBudget.id,
      input: { name: "Synthetic disposable account", balance: 1000 },
    }),
  );
  const disposalReview = await adapter.readBudgetDeletionImpact(session, {
    budgetId: disposalBudget.id,
  });
  expect(disposalReview.affected.accounts).toBe(1);
  const disposalCommand = {
    command: "budget.delete" as const,
    requestId: id(30802),
    budgetId: disposalBudget.id,
    expectedVersion: disposalReview.version,
    review: {
      scopeRevision: disposalReview.scopeRevision,
      resourceToken: disposalReview.resourceToken,
    },
  };
  const disposed = await adapter.mutateBudget(session, disposalCommand);
  expect(disposed).toEqual({
    requestId: id(30802),
    scopeRevision: disposalReview.scopeRevision + 1,
    entities: [],
    deleted: [
      {
        kind: "budget",
        id: disposalBudget.id,
        version: disposalReview.version + 1,
      },
    ],
  });
  await expect(adapter.mutateBudget(session, disposalCommand)).resolves.toEqual(
    disposed,
  );
  expect(
    JSON.parse(
      await database.sql(`SELECT jsonb_build_object('live',(SELECT count(*) FROM public.budgets WHERE id='${disposalBudget.id}'),
    'accounts',(SELECT count(*) FROM public.accounts WHERE budget_id='${disposalBudget.id}'),
    'owner',(SELECT owner_user_id FROM eb_private.budget_disposals WHERE budget_id='${disposalBudget.id}'),
    'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${id(30802)}'))`),
    ),
  ).toEqual({ live: 0, accounts: 0, owner: id(1), receipts: 1 });

  // Give the shared grouped fixture its own synthetic identity namespace.
  const batchNamespace = (value: string) =>
    value.replaceAll("00000000-0000-4000-8000-", "10000000-0000-4000-8000-");
  const batchBudget = batchNamespace(budget);
  await database.sql(`BEGIN;
    INSERT INTO public.budgets(id,name,currency) VALUES('${batchBudget}','Synthetic grouped planning recovery','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${batchBudget}','${id(1)}','owner');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${batchBudget}');
    ${batchNamespace(batchSeed)} COMMIT;`);
  const batchOriginal = await adapter.readBudgetOccurrences(session, {
    budgetId: batchBudget,
  });
  const batchCommand = occurrenceBatchCommandSchema.parse(
    JSON.parse(batchNamespace(JSON.stringify(batchRequest))),
  );
  const batchIntent = occurrenceBatchIntent(batchCommand, batchOriginal);
  const batchFinancialBefore = JSON.parse(
    await database.sql(`SELECT ${batchFinancial}`),
  );
  const batchLifetime = new AbortController();
  const batchStorage = memoryStorage();
  const batchJournal = createBrowserOccurrenceJournal(
    batchStorage,
    { instance: session.instanceId, user: session.userId },
    batchBudget,
  );
  const batchOwner = createBudgetOccurrenceCollection({
    context: session,
    lifetime: batchLifetime.signal,
    journal: batchJournal,
    initial: { budgetId: batchBudget, permission: "owner", scopeRevision: 0 },
    data: {
      ...adapter,
      async mutateOccurrenceBatch(context, command, options) {
        expect(batchJournal.read()).toEqual([batchIntent]);
        expect(command).toEqual(batchCommand);
        expect(command).not.toHaveProperty("baseline");
        await adapter.mutateOccurrenceBatch(context, command, options);
        throw platformError("transport_outcome_unknown");
      },
    },
  });
  let recoveredBatch:
    ReturnType<typeof createBudgetOccurrenceCollection> | undefined;
  try {
    await batchOwner.refresh();
    await expect(batchOwner.mutate(batchIntent)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(batchOwner.getSnapshot().data).toEqual(batchOriginal);
    expect(batchOwner.getSnapshot().presentation?.committed).toEqual([]);
    expect(batchJournal.read()).toEqual([batchIntent]);
    batchOwner.dispose();

    const committedBatch = await adapter.readBudgetOccurrences(session, {
      budgetId: batchBudget,
    });
    expect(committedBatch.scopeRevision).toBe(1);
    const firstTarget = batchCommand.changes[0]!;
    const laterCommand = occurrenceBatchCommandSchema.parse({
      ...batchCommand,
      requestId: batchNamespace(id(801)),
      expectedScopeRevision: 1,
      changes: [
        {
          ...firstTarget,
          expectedFlowVersion: 2,
          expectedVersion: 2,
          patch: { amount: { operation: "set", value: 11001 } },
        },
      ],
    });
    const laterIntent = occurrenceBatchIntent(laterCommand, committedBatch);
    const laterReceipt = await adapter.mutateOccurrenceBatch(
      session,
      laterCommand,
    );
    expect(matchesOccurrenceBatchIntent(laterIntent, laterReceipt)).toBe(true);

    const recoveredJournal = createBrowserOccurrenceJournal(
      batchStorage,
      { instance: session.instanceId, user: session.userId },
      batchBudget,
    );
    recoveredBatch = createBudgetOccurrenceCollection({
      context: session,
      lifetime: batchLifetime.signal,
      journal: recoveredJournal,
      initial: { budgetId: batchBudget, permission: "owner", scopeRevision: 0 },
      data: {
        ...adapter,
        async mutateOccurrenceBatch(context, command, options) {
          expect(command).toEqual(occurrenceBatchIntentCommand(batchIntent));
          return adapter.mutateOccurrenceBatch(context, command, options);
        },
      },
    });
    await recoveredBatch.refresh();
    const newer = recoveredBatch.getSnapshot().data;
    expect(newer?.scopeRevision).toBe(2);
    expect(recoveredBatch.getSnapshot().presentation?.pending).toEqual([]);
    expect(recoveredJournal.read()).toEqual([batchIntent]);
    const originalReceipt = occurrenceBatchResultSchema.parse(
      await recoveredBatch.retry(batchIntent.requestId),
    );
    expect(matchesOccurrenceBatchIntent(batchIntent, originalReceipt)).toBe(
      true,
    );
    expect(originalReceipt.scopeRevision).toBe(1);
    expect(recoveredJournal.read()).toEqual([]);
    expect(recoveredBatch.getSnapshot().data).toEqual(newer);
    expect(recoveredBatch.getSnapshot().presentation?.committed).toEqual([]);
    await recoveredBatch.refresh();
    expect(recoveredBatch.getSnapshot().data).toEqual(newer);
    expect(
      newer?.changes.find((row) => row.scheduleId === firstTarget.scheduleId),
    ).toMatchObject({
      amount: 11001,
      version: 3,
      name: "Synthetic original",
      description: "Keep note",
      paidDate: "2026-01-05",
    });
    expect(newer?.accounts).toEqual(batchOriginal.accounts);
    expect(newer?.openTransactions).toEqual(batchOriginal.openTransactions);
    expect(newer?.history).toEqual(batchOriginal.history);
    await expect(
      adapter.mutateOccurrenceBatch(session, {
        ...batchCommand,
        requestId: batchNamespace(id(802)),
      }),
    ).rejects.toMatchObject({ code: "version_conflict" });
    expect(JSON.parse(await database.sql(`SELECT ${batchFinancial}`))).toEqual(
      batchFinancialBefore,
    );
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object(
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE scope_id='${batchBudget}'),
      'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows WHERE budget_id='${batchBudget}'),
      'original',(SELECT result FROM public.mutation_receipts WHERE request_id='${batchCommand.requestId}'))`),
      ),
    ).toEqual({
      receipts: 2,
      versions: [3, 2, 1, 1],
      original: originalReceipt,
    });
  } finally {
    batchLifetime.abort();
    batchOwner.dispose();
    recoveredBatch?.dispose();
  }
  const settingsBefore = await adapter.refreshBootstrap(session);
  if (
    settingsBefore.state !== "ready" ||
    settingsBefore.settingsVersion === undefined
  )
    throw Error("Expected versioned settings bootstrap");
  const timezoneCommand = {
    command: "timezone.set",
    requestId: id(19981),
    expectedVersion: settingsBefore.settingsVersion,
    timezone: settingsBefore.timezone === "Asia/Tokyo" ? "UTC" : "Asia/Tokyo",
  } as const;
  const timezoneSaved = await adapter.setTimezone(session, timezoneCommand);
  expect(timezoneSaved).toMatchObject({
    userId: session.userId,
    timezone: timezoneCommand.timezone,
    settingsVersion: settingsBefore.settingsVersion + 1,
  });
  await expect(adapter.setTimezone(session, timezoneCommand)).resolves.toEqual(
    timezoneSaved,
  );
  await expect(
    adapter.setTimezone(session, { ...timezoneCommand, requestId: id(19982) }),
  ).rejects.toMatchObject({ code: "version_conflict" });
  await expect(adapter.refreshBootstrap(session)).resolves.toMatchObject({
    timezone: timezoneCommand.timezone,
    settingsVersion: timezoneSaved.settingsVersion,
  });
  expect(
    JSON.parse(
      await database.sql(
        `SELECT jsonb_build_array(timezone,version) FROM public.user_settings WHERE user_id='${session.userId}';`,
      ),
    ),
  ).toEqual([timezoneCommand.timezone, timezoneSaved.settingsVersion]);
  const memberBudget = id(19990);
  await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${memberBudget}','Synthetic sharing','USD');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${memberBudget}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${memberBudget}','${id(1)}','owner'),('${memberBudget}','${id(4)}','owner'),('${memberBudget}','${id(2)}','view');`);
  expect(
    await database.sql(
      `SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${memberBudget}';`,
    ),
  ).toBe("0");
  const memberCommand = {
    command: "budget-member.role.set",
    requestId: id(19991),
    budgetId: memberBudget,
    userId: id(2),
    expectedVersion: 1,
    role: "edit",
  } as const;
  const memberSaved = await adapter.mutateBudgetMember(session, memberCommand);
  expect(memberSaved).toMatchObject({
    actorId: session.userId,
    userId: id(2),
    previousRole: "view",
    role: "edit",
    memberVersion: 2,
    scopeRevision: 1,
  });
  await expect(
    adapter.mutateBudgetMember(session, memberCommand),
  ).resolves.toEqual(memberSaved);
  const removeMember = {
    command: "budget-member.remove",
    requestId: id(19992),
    budgetId: memberBudget,
    userId: id(2),
    expectedVersion: 2,
  } as const;
  const removedMember = await adapter.mutateBudgetMember(session, removeMember);
  expect(removedMember).toMatchObject({
    role: null,
    memberVersion: 3,
    scopeRevision: 2,
  });
  await database.sql(`INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${memberBudget}','${id(2)}','view');
    SELECT eb_private.fn_record_budget_change('${memberBudget}',1,'upsert','${id(19993)}',ARRAY['${id(2)}'::uuid]);`);
  await expect(
    adapter.mutateBudgetMember(session, removeMember),
  ).resolves.toEqual(removedMember);
  const rejoined = await adapter.readBudgetMembers(session, {
    budgetId: memberBudget,
  });
  expect(rejoined).toMatchObject({ scopeRevision: 3, budgetVersion: 1 });
  expect(
    rejoined.members.find((member) => member.userId === id(2)),
  ).toMatchObject({ role: "view", version: 1 });
  await adapter.mutateBudgetMember(session, {
    ...memberCommand,
    requestId: id(19994),
    userId: session.userId,
    role: "view",
  });
  await expect(
    adapter.readBudgetMembers(session, { budgetId: memberBudget }),
  ).rejects.toMatchObject({ code: "denied" });
  const leaveMember = {
    command: "budget-member.leave",
    requestId: id(19995),
    budgetId: memberBudget,
  } as const;
  const leftMember = await adapter.mutateBudgetMember(session, leaveMember);
  expect(leftMember).toMatchObject({
    actorId: session.userId,
    userId: session.userId,
    previousRole: "view",
    role: null,
    memberVersion: 3,
    scopeRevision: 5,
  });
  await expect(
    adapter.mutateBudgetMember(session, leaveMember),
  ).resolves.toEqual(leftMember);
  await database.sql(`INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${memberBudget}','${id(1)}','owner');
    SELECT eb_private.fn_record_budget_change('${memberBudget}',1,'upsert','${id(19996)}',ARRAY['${id(1)}'::uuid]);`);
  const memberLifetime = new AbortController();
  const memberBudgets = createBudgetCollection({
    context: session,
    lifetime: memberLifetime.signal,
    data: adapter,
    initial: [],
    scopeRevision: 0,
  });
  const memberJournal = createBrowserBudgetMemberJournal(
    memoryStorage(),
    "a".repeat(20),
    session,
    memberBudget,
  );
  const lostMemberReplies = new Set([id(20000), id(20002)]);
  const memberOwner = createBudgetMemberMutationSession({
    context: session,
    lifetime: memberLifetime.signal,
    budgetId: memberBudget,
    budgets: memberBudgets,
    journal: memberJournal,
    data: {
      readBudgetMembers: adapter.readBudgetMembers,
      async mutateBudgetMember(context, command, options) {
        const result = await adapter.mutateBudgetMember(
          context,
          command,
          options,
        );
        if (lostMemberReplies.delete(command.requestId))
          throw platformError("transport_outcome_unknown");
        return result;
      },
    },
  });
  try {
    await memberOwner.refresh();
    expect(memberOwner.getSnapshot().roster?.scopeRevision).toBe(6);
    const ownedRole = { ...memberCommand, requestId: id(20000) };
    await expect(memberOwner.mutate(ownedRole)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(memberJournal.read()).toEqual([ownedRole]);
    expect(
      memberOwner.getSnapshot().rows.find((member) => member.userId === id(2)),
    ).toMatchObject({ role: "edit", version: 2 });
    await adapter.mutateBudgetMember(session, {
      ...memberCommand,
      requestId: id(20001),
      userId: session.userId,
      role: "view",
    });
    await memberOwner.refresh();
    expect(memberOwner.getSnapshot()).toMatchObject({
      permission: "view",
      status: "denied",
      roster: null,
    });
    await expect(memberOwner.retry(ownedRole.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(memberOwner.getSnapshot().pending).toMatchObject([
      {
        command: ownedRole,
        status: "uncertain",
        retryError: { code: "denied" },
      },
    ]);
    const ownedLeave = { ...leaveMember, requestId: id(20002) };
    await expect(memberOwner.mutate(ownedLeave)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(memberOwner.getSnapshot()).toMatchObject({
      permission: null,
      status: "recovering",
      roster: null,
    });
    expect(memberJournal.read()).toEqual([ownedRole, ownedLeave]);
    await database.sql(`INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${memberBudget}','${id(1)}','view');
      UPDATE public.budgets SET share_details_visible_to_all=true,version=version+1 WHERE id='${memberBudget}';
      SELECT eb_private.fn_record_budget_change('${memberBudget}',2,'upsert','${id(20003)}',ARRAY['${id(1)}'::uuid]);`);
    await expect(
      memberOwner.retry(ownedLeave.requestId),
    ).resolves.toMatchObject({
      role: null,
      memberVersion: 3,
      scopeRevision: 9,
    });
    expect(memberOwner.getSnapshot()).toMatchObject({
      permission: "view",
      status: "ready",
      refreshRequired: false,
      roster: { scopeRevision: 10, budgetVersion: 2 },
    });
    expect(
      memberOwner.getSnapshot().rows.find((member) => member.userId === id(1)),
    ).toMatchObject({ role: "view", version: 1 });
    expect(memberJournal.read()).toEqual([ownedRole]);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${memberBudget}' AND user_id='${id(1)}';`,
        ),
      ),
    ).toEqual(["view", 1]);
  } finally {
    memberOwner.dispose();
    memberBudgets.dispose();
    memberLifetime.abort();
  }
  const invitationBudget = id(20100),
    invitationId = id(20101);
  await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${invitationBudget}','Synthetic invitation management','JPY');
    INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${invitationBudget}');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${invitationBudget}','${id(1)}','owner'),('${invitationBudget}','${id(4)}','owner'),('${invitationBudget}','${id(2)}','edit');
    INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
      VALUES('${invitationId}',encode(sha256(convert_to('synthetic-invitationCancellation-20101','UTF8')),'hex'),'${invitationBudget}','view','${id(1)}','${id(2)}','recipient@example.invalid',CURRENT_TIMESTAMP+INTERVAL '1 day');`);
  const invitationRequest = { budgetId: invitationBudget };
  const sharing = await adapter.readBudgetSharingInvitations(
    session,
    invitationRequest,
  );
  expect(sharing).toMatchObject({
    actorId: session.userId,
    budgetId: invitationBudget,
    permission: "owner",
    scopeRevision: 0,
  });
  expect(sharing.invitations).toHaveLength(1);
  expect(sharing.invitations[0]).toMatchObject({
    id: invitationId,
    recipientId: id(2),
    version: 1,
  });
  const invitationCancellation = {
    command: "budget-invitation.cancel",
    requestId: id(20102),
    budgetId: invitationBudget,
    invitationId,
    expectedVersion: 1,
  } as const;
  const cancellationJournal = createBrowserBudgetInvitationCancelJournal(
    memoryStorage(),
    "a".repeat(20),
    session,
    invitationBudget,
  );
  cancellationJournal.put(invitationCancellation);
  const canceled = await adapter.cancelBudgetInvitation(
    session,
    invitationCancellation,
  );
  expect(canceled).toMatchObject({
    actorId: session.userId,
    invitationId,
    invitationVersion: 2,
    scopeRevision: 1,
  });
  await expect(
    adapter.cancelBudgetInvitation(session, invitationCancellation),
  ).resolves.toEqual(canceled);
  expect(cancellationJournal.read()).toEqual([invitationCancellation]);
  cancellationJournal.remove(invitationCancellation.requestId);
  expect(cancellationJournal.read()).toEqual([]);
  await expect(
    adapter.readBudgetSharingInvitations(session, invitationRequest),
  ).resolves.toMatchObject({
    scopeRevision: 1,
    budgetVersion: 1,
    invitations: [],
  });
  expect(
    JSON.parse(
      await database.sql(
        `SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${invitationBudget}' AND user_id='${id(2)}';`,
      ),
    ),
  ).toEqual(["edit", 1]);
  await expect(
    adapter.cancelBudgetInvitation(session, {
      ...invitationCancellation,
      requestId: id(20103),
    }),
  ).rejects.toMatchObject({ code: "denied" });
  await database.sql(
    `UPDATE public.budget_access SET role='edit' WHERE budget_id='${invitationBudget}' AND user_id='${id(1)}';`,
  );
  await expect(
    adapter.cancelBudgetInvitation(session, invitationCancellation),
  ).rejects.toMatchObject({ code: "denied" });
  await expect(
    adapter.readBudgetSharingInvitations(session, invitationRequest),
  ).rejects.toMatchObject({ code: "denied" });
  await database.sql(
    `UPDATE public.budgets SET share_details_visible_to_all=true WHERE id='${invitationBudget}';`,
  );
  await expect(
    adapter.readBudgetSharingInvitations(session, invitationRequest),
  ).resolves.toMatchObject({ permission: "edit", invitations: [] });
  {
    const budgetId = id(20200),
      target = id(20201);
    await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic cancellation recovery','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(2)}','edit');
      INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
        VALUES('${target}',encode(sha256(convert_to('synthetic-cancel-recovery-20201','UTF8')),'hex'),'${budgetId}','owner','${id(1)}','${id(2)}','recipient@example.invalid',CURRENT_TIMESTAMP+INTERVAL '1 day');`);
    const command = {
      command: "budget-invitation.cancel" as const,
      requestId: id(20202),
      budgetId,
      invitationId: target,
      expectedVersion: 1,
    };
    const lifetime = new AbortController();
    const journal = createBrowserBudgetInvitationCancelJournal(
      memoryStorage(),
      "a".repeat(20),
      session,
      budgetId,
    );
    let loseReply = true;
    const owner = createBudgetInvitationCancelSession({
      context: session,
      lifetime: lifetime.signal,
      budgetId,
      journal,
      data: {
        readBudgetSharingInvitations: adapter.readBudgetSharingInvitations,
        async cancelBudgetInvitation(context, command, options) {
          const result = await adapter.cancelBudgetInvitation(
            context,
            command,
            options,
          );
          if (loseReply) {
            loseReply = false;
            throw platformError("transport_outcome_unknown");
          }
          return result;
        },
      },
    });
    try {
      await owner.refresh();
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { permission: "owner", scopeRevision: 0 },
        rows: [{ id: target, role: "owner" }],
      });
      await expect(owner.cancel(command)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 1 },
        rows: [],
        pending: [{ command, status: "uncertain" }],
      });
      expect(journal.read()).toEqual([command]);
      await database.sql(`UPDATE public.budget_access SET role='edit',version=version+1 WHERE budget_id='${budgetId}' AND user_id='${id(1)}';
        SELECT eb_private.fn_record_budget_change('${budgetId}',1,'upsert','${id(20204)}',ARRAY['${id(1)}'::uuid]);`);
      await expect(owner.retry(command.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "denied",
        sharing: null,
        rows: [],
        pending: [
          { command, status: "uncertain", retryError: { code: "denied" } },
        ],
      });
      expect(journal.read()).toEqual([command]);
      await database.sql(`UPDATE public.budgets SET share_details_visible_to_all=true,version=version+1 WHERE id='${budgetId}';
        SELECT eb_private.fn_record_budget_change('${budgetId}',2,'upsert','${id(20205)}',ARRAY['${id(1)}'::uuid]);`);
      await owner.refresh();
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { permission: "edit", scopeRevision: 3 },
        rows: [],
      });
      await database.sql(`UPDATE public.budget_access SET role='owner',version=version+1 WHERE budget_id='${budgetId}' AND user_id='${id(1)}';
        INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
          VALUES('${id(20203)}',encode(sha256(convert_to('synthetic-cancel-recovery-20203','UTF8')),'hex'),'${budgetId}','view','${id(1)}','${id(2)}','recipient@example.invalid',CURRENT_TIMESTAMP+INTERVAL '1 day');
        SELECT eb_private.fn_record_budget_change('${budgetId}',2,'upsert','${id(20206)}',ARRAY['${id(1)}'::uuid]);`);
      await expect(owner.retry(command.requestId)).resolves.toMatchObject({
        scopeRevision: 1,
        invitationVersion: 2,
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { permission: "owner", scopeRevision: 4 },
        rows: [{ id: id(20203), version: 1 }],
        pending: [],
        refreshRequired: false,
      });
      expect(journal.read()).toEqual([]);
      expect(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${budgetId}' AND user_id='${id(2)}';`,
          ),
        ),
      ).toEqual(["edit", 1]);
    } finally {
      owner.dispose();
      lifetime.abort();
    }
  }
  {
    const blockBudget = id(20300),
      invitationId = id(20305);
    await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${blockBudget}','Synthetic private blocking','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${blockBudget}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${blockBudget}','${id(1)}','edit'),('${blockBudget}','${id(4)}','owner');
      INSERT INTO public.invitations(id,token_digest,budget_id,budget_role,created_by,recipient_id,recipient_email,expires_at)
        VALUES('${invitationId}',encode(sha256(convert_to('synthetic-private-block-20305','UTF8')),'hex'),'${blockBudget}','owner','${id(4)}','${id(1)}','recipient@example.invalid',CURRENT_TIMESTAMP+INTERVAL '1 day');`);
    const before = await adapter.readInvitationBlocks(session, {});
    expect(before.blocks).toEqual([]);
    const add = invitationBlockCommandSchema.parse({
      command: "invitation-block.add",
      requestId: id(20301),
      blockedUserId: id(4),
      reason: "manual",
    });
    const storage = memoryStorage(),
      journal = createBrowserInvitationBlockJournal(
        storage,
        "a".repeat(20),
        session,
      );
    journal.put(add);
    const added = await adapter.mutateInvitationBlock(session, add);
    expect(added).toMatchObject({
      command: "invitation-block.add",
      actorId: session.userId,
      blockedUserId: id(4),
      created: true,
      blockVersion: 1,
    });
    expect(added.scopeRevision).toBeGreaterThan(before.scopeRevision);
    journal.remove(add.requestId);
    expect(
      (await adapter.readInvitationBlocks(session, {})).blocks,
    ).toMatchObject([{ id: added.blockId, blockedUserId: id(4), version: 1 }]);
    const remove = invitationBlockCommandSchema.parse({
      command: "invitation-block.remove",
      requestId: id(20302),
      blockedUserId: id(4),
      blockId: added.blockId,
      expectedVersion: 1,
    });
    journal.put(remove);
    lostBlockReplies.add(remove.requestId);
    await expect(
      adapter.mutateInvitationBlock(session, remove),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: remove.requestId,
    });
    expect(journal.read()).toEqual([remove]);
    const afterRemoval = await adapter.readInvitationBlocks(session, {});
    expect(afterRemoval.blocks).toEqual([]);
    expect(afterRemoval.scopeRevision).toBeGreaterThan(added.scopeRevision);
    expect(
      await database.sql(
        `SELECT count(*) FROM public.notifications WHERE invitation_id='${invitationId}' AND actioned_at IS NULL;`,
      ),
    ).toBe("1");
    await database.sql(
      `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE id='${id(101)}';`,
    );
    await expect(
      adapter.mutateInvitationBlock(session, remove),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(journal.read()).toEqual([remove]);
    await database.sql(
      `UPDATE auth.sessions SET not_after=NULL WHERE id='${id(101)}';`,
    );
    const newAdd = { ...add, requestId: id(20303) };
    journal.put(newAdd);
    const reblocked = await adapter.mutateInvitationBlock(session, newAdd);
    journal.remove(newAdd.requestId);
    expect(reblocked.blockId).not.toBe(added.blockId);
    const restored = createBrowserInvitationBlockJournal(
      storage,
      "a".repeat(20),
      session,
    );
    expect(restored.read()).toEqual([remove]);
    const removed = await adapter.mutateInvitationBlock(
      session,
      restored.read()[0]!,
    );
    expect(removed).toMatchObject({
      command: "invitation-block.remove",
      blockId: added.blockId,
      blockVersion: 2,
      scopeRevision: afterRemoval.scopeRevision,
      restoredNotices: 1,
    });
    restored.remove(remove.requestId);
    expect(journal.read()).toEqual([]);
    await expect(adapter.mutateInvitationBlock(session, add)).resolves.toEqual(
      added,
    );
    await expect(
      adapter.mutateInvitationBlock(session, {
        ...remove,
        requestId: id(20306),
      }),
    ).rejects.toMatchObject({ code: "denied" });
    await database.sql(
      `INSERT INTO public.invitation_blocks(id,owner_user_id,blocked_user_id,reason) VALUES('${id(20304)}','${id(2)}','${id(1)}','manual');`,
    );
    const current = await adapter.readInvitationBlocks(session, {});
    expect(current.scopeRevision).toBe(reblocked.scopeRevision);
    expect(current.blocks).toHaveLength(1);
    expect(current.blocks[0]).toMatchObject({
      id: reblocked.blockId,
      blockedUserId: id(4),
      version: 1,
    });
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object('role',(SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${blockBudget}' AND user_id='${id(1)}'),
      'budgetRevision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${blockBudget}'),
      'invitation',(SELECT jsonb_build_array(accepted_at,declined_at,revoked_at,version) FROM public.invitations WHERE id='${invitationId}'));`),
      ),
    ).toEqual({
      role: ["edit", 1],
      budgetRevision: 0,
      invitation: [null, null, null, 1],
    });
    const stateLifetime = new AbortController();
    const stateJournal = createBrowserInvitationBlockJournal(
      memoryStorage(),
      "a".repeat(20),
      session,
    );
    const blockOwner = createInvitationBlockMutationSession({
      context: session,
      lifetime: stateLifetime.signal,
      data: adapter,
      journal: stateJournal,
    });
    try {
      await blockOwner.refresh();
      expect(blockOwner.getSnapshot().rows).toMatchObject([
        { id: reblocked.blockId, blockedUserId: id(4) },
      ]);
      const removeCurrent = invitationBlockCommandSchema.parse({
        command: "invitation-block.remove",
        requestId: id(20310),
        blockedUserId: id(4),
        blockId: reblocked.blockId,
        expectedVersion: 1,
      });
      lostBlockReplies.add(removeCurrent.requestId);
      await expect(blockOwner.mutate(removeCurrent)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(blockOwner.getSnapshot()).toMatchObject({
        status: "ready",
        rows: [],
        pending: [{ command: removeCurrent, status: "uncertain" }],
      });
      expect(stateJournal.read()).toEqual([removeCurrent]);
      const removedRevision = blockOwner.getSnapshot().listing?.scopeRevision;
      expect(removedRevision).toBeDefined();
      const newest = await adapter.mutateInvitationBlock(session, {
        ...add,
        requestId: id(20311),
      });
      expect(newest.blockId).not.toBe(reblocked.blockId);
      await blockOwner.refresh(newest.scopeRevision);
      expect(blockOwner.getSnapshot().rows).toMatchObject([
        { id: newest.blockId, version: 1 },
      ]);
      await expect(
        blockOwner.retry(removeCurrent.requestId),
      ).resolves.toMatchObject({
        blockId: reblocked.blockId,
        blockVersion: 2,
        scopeRevision: removedRevision,
        restoredNotices: 0,
      });
      expect(blockOwner.getSnapshot()).toMatchObject({
        status: "ready",
        listing: { scopeRevision: newest.scopeRevision },
        rows: [{ id: newest.blockId, version: 1 }],
        pending: [],
        refreshRequired: false,
      });
      expect(stateJournal.read()).toEqual([]);
      expect(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_build_array(role,version) FROM public.budget_access WHERE budget_id='${blockBudget}' AND user_id='${id(1)}';`,
          ),
        ),
      ).toEqual(["edit", 1]);
    } finally {
      blockOwner.dispose();
      stateLifetime.abort();
    }
  }
  {
    const budgetId = id(23000),
      email = "named-adapter@example.invalid";
    await database.sql(`UPDATE auth.users SET email='${email}' WHERE id='${id(6)}';
      INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic invitation recovery','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(2)}','edit');`);
    const storage = memoryStorage(),
      reference = "a".repeat(20);
    const issueJournal = createBrowserBudgetInvitationIssueJournal(
      storage,
      reference,
      session,
      budgetId,
    );
    const issue = budgetInvitationIssueCommandSchema.parse({
      command: "budget-invitation.issue",
      requestId: id(23001),
      budgetId,
      email,
      role: "view",
    });
    issueJournal.put(issue);
    lostInvitationReplies.add(issue.requestId);
    await expect(
      adapter.issueBudgetInvitation(session, issue),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: issue.requestId,
    });
    expect(issueJournal.read()).toEqual([issue]);
    const created = await adapter.readBudgetSharingInvitations(session, {
      budgetId,
    });
    expect(created.invitations).toHaveLength(1);
    const invitation = created.invitations[0]!;
    expect(invitation).toMatchObject({
      recipientId: id(6),
      role: "view",
      version: 1,
      expiresAt: null,
    });
    await database.sql(
      `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE id='${id(101)}';`,
    );
    await expect(
      adapter.issueBudgetInvitation(session, issue),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(issueJournal.read()).toEqual([issue]);
    await database.sql(
      `UPDATE auth.sessions SET not_after=NULL WHERE id='${id(101)}';`,
    );
    const otherRole = budgetInvitationRoleCommandSchema.parse({
      command: "budget-invitation.role.set",
      requestId: id(23002),
      budgetId,
      invitationId: invitation.id,
      expectedVersion: 1,
      role: "edit",
    });
    await database.sql(
      `BEGIN; ${claims(4)} SELECT public.fn_budget_invitation_role_set(${json(otherRole)}); COMMIT;`,
    );
    const reloadedIssue = createBrowserBudgetInvitationIssueJournal(
      storage,
      reference,
      session,
      budgetId,
    );
    const issued = await adapter.issueBudgetInvitation(
      session,
      reloadedIssue.read()[0]!,
    );
    expect(issued).toMatchObject({
      actorId: session.userId,
      invitationId: invitation.id,
      recipientId: id(6),
      created: true,
      role: "view",
      invitationVersion: 1,
      scopeRevision: created.scopeRevision,
      expiresAt: null,
    });
    reloadedIssue.remove(issue.requestId);
    expect(issueJournal.read()).toEqual([]);
    const afterIssueReplay = await adapter.readBudgetSharingInvitations(
      session,
      { budgetId },
    );
    expect(afterIssueReplay.invitations).toMatchObject([
      { id: invitation.id, role: "edit", version: 2, expiresAt: null },
    ]);
    expect(afterIssueReplay.scopeRevision).toBeGreaterThan(
      issued.scopeRevision,
    );
    expect(
      await database.sql(
        `SELECT count(*) FROM public.notifications WHERE invitation_id='${invitation.id}';`,
      ),
    ).toBe("1");
    const roleJournal = createBrowserBudgetInvitationRoleJournal(
      storage,
      reference,
      session,
      budgetId,
    );
    const role = budgetInvitationRoleCommandSchema.parse({
      ...otherRole,
      requestId: id(23003),
      expectedVersion: 2,
      role: "owner",
    });
    roleJournal.put(role);
    lostInvitationReplies.add(role.requestId);
    await expect(
      adapter.setBudgetInvitationRole(session, role),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: role.requestId,
    });
    expect(roleJournal.read()).toEqual([role]);
    const afterRole = await adapter.readBudgetSharingInvitations(session, {
      budgetId,
    });
    expect(afterRole.invitations).toMatchObject([
      { id: invitation.id, role: "owner", version: 3 },
    ]);
    const cancel = {
      command: "budget-invitation.cancel",
      requestId: id(23004),
      budgetId,
      invitationId: invitation.id,
      expectedVersion: 3,
    };
    await database.sql(
      `BEGIN; ${claims(4)} SELECT public.fn_budget_invitation_cancel(${json(cancel)}); COMMIT;`,
    );
    const next = await adapter.issueBudgetInvitation(session, {
      ...issue,
      requestId: id(23005),
      role: "edit",
    });
    expect(next.invitationId).not.toBe(invitation.id);
    const reloadedRole = createBrowserBudgetInvitationRoleJournal(
      storage,
      reference,
      session,
      budgetId,
    );
    const changed = await adapter.setBudgetInvitationRole(
      session,
      reloadedRole.read()[0]!,
    );
    expect(changed).toMatchObject({
      actorId: session.userId,
      invitationId: invitation.id,
      role: "owner",
      invitationVersion: 3,
      scopeRevision: afterRole.scopeRevision,
    });
    reloadedRole.remove(role.requestId);
    expect(roleJournal.read()).toEqual([]);
    await expect(
      adapter.issueBudgetInvitation(session, issue),
    ).resolves.toEqual(issued);
    const current = await adapter.readBudgetSharingInvitations(session, {
      budgetId,
    });
    expect(current.scopeRevision).toBe(next.scopeRevision);
    expect(current.invitations).toHaveLength(1);
    expect(current.invitations).toMatchObject([
      { id: next.invitationId, role: "edit", version: 1, expiresAt: null },
    ]);
    expect(
      JSON.parse(
        await database.sql(`SELECT jsonb_build_object(
      'accepted',(SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budgetId}'),
      'old',(SELECT jsonb_build_array(budget_role,version,revoked_at IS NOT NULL) FROM public.invitations WHERE id='${invitation.id}'),
      'rows',(SELECT count(*) FROM public.invitations WHERE budget_id='${budgetId}'),
      'notices',(SELECT count(*) FROM public.notifications WHERE invitation_id IN ('${invitation.id}','${next.invitationId}')));`),
      ),
    ).toEqual({
      accepted: [
        [id(1), "owner", 1],
        [id(2), "edit", 1],
        [id(4), "owner", 1],
      ],
      old: ["owner", 4, true],
      rows: 2,
      notices: 2,
    });
  }
  {
    const budgetId = id(24000),
      email = "named-state@example.invalid";
    await database.sql(`UPDATE auth.users SET email='${email}' WHERE id='${id(6)}';
      INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic scoped invitation recovery','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(2)}','edit');`);
    const storage = memoryStorage(),
      reference = "a".repeat(20);
    const journals = {
      issue: createBrowserBudgetInvitationIssueJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
      role: createBrowserBudgetInvitationRoleJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
      bind: createBrowserBudgetInvitationBindJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
    };
    let lifetime = new AbortController();
    const createOwner = () =>
      createBudgetInvitationWriteSession({
        context: session,
        lifetime: lifetime.signal,
        budgetId,
        data: adapter,
        journals,
      });
    let owner = createOwner();
    try {
      await owner.refresh();
      expect(owner.getSnapshot().rows).toEqual([]);
      const issue = budgetInvitationIssueCommandSchema.parse({
        command: "budget-invitation.issue",
        requestId: id(24001),
        budgetId,
        email,
        role: "view",
      });
      lostInvitationReplies.add(issue.requestId);
      await expect(owner.mutate(issue)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(journals.issue.read()).toEqual([issue]);
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 1 },
        pending: [{ command: issue, status: "uncertain" }],
      });
      const original = owner.getSnapshot().rows[0]!;
      expect(original).toMatchObject({
        recipientId: id(6),
        role: "view",
        version: 1,
        expiresAt: null,
      });
      await database.sql(
        `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE id='${id(101)}';`,
      );
      await expect(owner.retry(issue.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "denied",
        sharing: null,
        rows: [],
        pending: [
          {
            command: issue,
            status: "uncertain",
            retryError: { code: "unauthenticated" },
          },
        ],
      });
      expect(journals.issue.read()).toEqual([issue]);
      await database.sql(
        `UPDATE auth.sessions SET not_after=NULL WHERE id='${id(101)}';`,
      );
      const edited = budgetInvitationRoleCommandSchema.parse({
        command: "budget-invitation.role.set",
        requestId: id(24002),
        budgetId,
        invitationId: original.id,
        expectedVersion: 1,
        role: "edit",
      });
      await database.sql(
        `BEGIN; ${claims(4)} SELECT public.fn_budget_invitation_role_set(${json(edited)}); COMMIT;`,
      );
      owner.dispose();
      lifetime.abort();
      lifetime = new AbortController();
      owner = createOwner();
      expect(owner.getSnapshot().pending).toEqual([
        { command: issue, status: "uncertain" },
      ]);
      await owner.refresh(2);
      await expect(owner.retry(issue.requestId)).resolves.toMatchObject({
        command: issue.command,
        invitationId: original.id,
        created: true,
        role: "view",
        invitationVersion: 1,
        scopeRevision: 1,
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 2 },
        rows: [{ id: original.id, role: "edit", version: 2 }],
        pending: [],
        refreshRequired: false,
      });
      expect(journals.issue.read()).toEqual([]);
      const role = budgetInvitationRoleCommandSchema.parse({
        ...edited,
        requestId: id(24003),
        expectedVersion: 2,
        role: "owner",
      });
      lostInvitationReplies.add(role.requestId);
      const pending = owner.mutate(role);
      expect(owner.getSnapshot().rows).toMatchObject([
        { id: original.id, role: "owner", version: 2 },
      ]);
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 3 },
        rows: [{ id: original.id, role: "owner", version: 3 }],
        pending: [{ command: role, status: "uncertain" }],
      });
      expect(journals.role.read()).toEqual([role]);
      const cancel = {
        command: "budget-invitation.cancel",
        requestId: id(24004),
        budgetId,
        invitationId: original.id,
        expectedVersion: 3,
      };
      await database.sql(
        `BEGIN; ${claims(4)} SELECT public.fn_budget_invitation_cancel(${json(cancel)}); COMMIT;`,
      );
      const replacement = await adapter.issueBudgetInvitation(session, {
        ...issue,
        requestId: id(24005),
        role: "edit",
      });
      expect(replacement.invitationId).not.toBe(original.id);
      await owner.refresh(replacement.scopeRevision);
      await expect(owner.retry(role.requestId)).resolves.toMatchObject({
        command: role.command,
        invitationId: original.id,
        role: "owner",
        invitationVersion: 3,
        scopeRevision: 3,
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: replacement.scopeRevision },
        rows: [{ id: replacement.invitationId, role: "edit", version: 1 }],
        pending: [],
        refreshRequired: false,
      });
      expect(journals.role.read()).toEqual([]);
      expect(
        JSON.parse(
          await database.sql(`SELECT jsonb_build_object(
        'accepted',(SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budgetId}'),
        'old',(SELECT jsonb_build_array(budget_role,version,revoked_at IS NOT NULL) FROM public.invitations WHERE id='${original.id}'),
        'rows',(SELECT count(*) FROM public.invitations WHERE budget_id='${budgetId}'),
        'notices',(SELECT count(*) FROM public.notifications WHERE invitation_id IN ('${original.id}','${replacement.invitationId}')));`),
        ),
      ).toEqual({
        accepted: [
          [id(1), "owner", 1],
          [id(2), "edit", 1],
          [id(4), "owner", 1],
        ],
        old: ["owner", 4, true],
        rows: 2,
        notices: 2,
      });
    } finally {
      owner.dispose();
      lifetime.abort();
    }
  }
  {
    const budgetId = id(26000),
      email = "named-binding@example.invalid";
    await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic binding recovery','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(1)}','owner'),('${budgetId}','${id(4)}','owner'),('${budgetId}','${id(2)}','edit');`);
    const issue = budgetInvitationIssueCommandSchema.parse({
      command: "budget-invitation.issue",
      requestId: id(26001),
      budgetId,
      email,
      role: "view",
    });
    const original = await adapter.issueBudgetInvitation(session, issue);
    expect(original).toMatchObject({
      recipientId: null,
      invitationVersion: 1,
      scopeRevision: 1,
    });
    await database.sql(
      `UPDATE auth.users SET email='${email}' WHERE id='${id(6)}';`,
    );
    const storage = memoryStorage(),
      reference = "a".repeat(20);
    const journals = {
      issue: createBrowserBudgetInvitationIssueJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
      role: createBrowserBudgetInvitationRoleJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
      bind: createBrowserBudgetInvitationBindJournal(
        storage,
        reference,
        session,
        budgetId,
      ),
    };
    let lifetime = new AbortController();
    const createOwner = () =>
      createBudgetInvitationWriteSession({
        context: session,
        lifetime: lifetime.signal,
        budgetId,
        data: adapter,
        journals,
      });
    let owner = createOwner();
    try {
      await owner.refresh(1);
      expect(owner.getSnapshot().rows).toMatchObject([
        {
          id: original.invitationId,
          recipientId: null,
          role: "view",
          version: 1,
        },
      ]);
      const bind = budgetInvitationBindCommandSchema.parse({
        command: "budget-invitation.bind",
        requestId: id(26002),
        budgetId,
        invitationId: original.invitationId,
        expectedVersion: 1,
      });
      lostInvitationReplies.add(bind.requestId);
      const pending = owner.mutate(bind);
      expect(owner.getSnapshot().rows).toMatchObject([
        {
          id: original.invitationId,
          recipientId: null,
          role: "view",
          version: 1,
        },
      ]);
      await expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(journals.bind.read()).toEqual([bind]);
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: 2 },
        rows: [
          {
            id: original.invitationId,
            recipientId: id(6),
            role: "view",
            version: 2,
          },
        ],
        pending: [{ command: bind, status: "uncertain" }],
      });
      await database.sql(
        `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-interval '1 day' WHERE id='${id(101)}';`,
      );
      await expect(owner.retry(bind.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "denied",
        sharing: null,
        rows: [],
        pending: [
          {
            command: bind,
            status: "uncertain",
            retryError: { code: "unauthenticated" },
          },
        ],
      });
      expect(journals.bind.read()).toEqual([bind]);
      await database.sql(
        `UPDATE auth.sessions SET not_after=NULL WHERE id='${id(101)}';`,
      );
      const role = budgetInvitationRoleCommandSchema.parse({
        command: "budget-invitation.role.set",
        requestId: id(26003),
        budgetId,
        invitationId: original.invitationId,
        expectedVersion: 2,
        role: "edit",
      });
      await database.sql(
        `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_role_set(${json(role)});COMMIT;`,
      );
      owner.dispose();
      lifetime.abort();
      lifetime = new AbortController();
      owner = createOwner();
      expect(owner.getSnapshot().pending).toEqual([
        { command: bind, status: "uncertain" },
      ]);
      await owner.refresh(3);
      expect(owner.getSnapshot().rows).toMatchObject([
        {
          id: original.invitationId,
          recipientId: id(6),
          role: "edit",
          version: 3,
        },
      ]);
      const cancel = {
        command: "budget-invitation.cancel",
        requestId: id(26004),
        budgetId,
        invitationId: original.invitationId,
        expectedVersion: 3,
      };
      await database.sql(
        `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_cancel(${json(cancel)});COMMIT;`,
      );
      const replacement = await adapter.issueBudgetInvitation(session, {
        ...issue,
        requestId: id(26005),
      });
      expect(replacement.invitationId).not.toBe(original.invitationId);
      await owner.refresh(replacement.scopeRevision);
      await expect(owner.retry(bind.requestId)).resolves.toMatchObject({
        command: bind.command,
        recipientId: id(6),
        invitationId: original.invitationId,
        invitationVersion: 2,
        scopeRevision: 2,
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        sharing: { scopeRevision: replacement.scopeRevision },
        rows: [
          {
            id: replacement.invitationId,
            recipientId: id(6),
            role: "view",
            version: 1,
          },
        ],
        pending: [],
        refreshRequired: false,
      });
      expect(journals.bind.read()).toEqual([]);
      expect(
        JSON.parse(
          await database.sql(`SELECT jsonb_build_object(
        'accepted',(SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budgetId}'),
        'old',(SELECT jsonb_build_array(recipient_id,budget_role,version,revoked_at IS NOT NULL) FROM public.invitations WHERE id='${original.invitationId}'),
        'rows',(SELECT count(*) FROM public.invitations WHERE budget_id='${budgetId}'),
        'notices',(SELECT count(*) FROM public.notifications WHERE invitation_id IN ('${original.invitationId}','${replacement.invitationId}')));`),
        ),
      ).toEqual({
        accepted: [
          [id(1), "owner", 1],
          [id(2), "edit", 1],
          [id(4), "owner", 1],
        ],
        old: [id(6), "edit", 4, true],
        rows: 2,
        notices: 2,
      });
    } finally {
      owner.dispose();
      lifetime.abort();
    }
  }
  {
    const budgetId = id(28000),
      email = "recipient-response@example.invalid";
    await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic recipient response recovery','USD');
      INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(4)}','owner');
      UPDATE auth.users SET email='${email}' WHERE id='${id(1)}';
      DELETE FROM public.invitation_blocks WHERE owner_user_id='${id(1)}' AND blocked_user_id='${id(4)}';`);
    const issue = async (
      requestId: string,
      role: "view" | "edit" | "owner",
    ) => {
      const output = await database.sql(`\\set QUIET on
        BEGIN;${claims(4)}SELECT public.fn_budget_invitation_issue(${json({ command: "budget-invitation.issue", requestId, budgetId, email, role })});COMMIT;`);
      return budgetInvitationIssueReceiptSchema.parse(
        JSON.parse(output.split("\n").at(-1) ?? ""),
      );
    };
    const original = await issue(id(28001), "edit");
    const accept = budgetInvitationResponseCommandSchema.parse({
      command: "budget-invitation.respond",
      requestId: id(28002),
      budgetId,
      invitationId: original.invitationId,
      expectedVersion: 1,
      expectedRole: "edit",
      action: "accept",
      blockInviter: false,
    });
    const storage = memoryStorage(),
      reference = "a".repeat(20);
    let journal = createBrowserBudgetInvitationResponseJournal(
      storage,
      reference,
      session,
    );
    let lifetime = new AbortController();
    const createOwner = () =>
      createBudgetInvitationResponseSession({
        context: session,
        lifetime: lifetime.signal,
        data: adapter,
        journal,
      });
    let owner = createOwner();
    try {
      await owner.refresh();
      lostInvitationReplies.add(accept.requestId);
      await expect(owner.respond(accept)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: accept.requestId,
      });
      const accepted = budgetInvitationResponseReceiptSchema.parse(
        JSON.parse(
          await database.sql(
            `SELECT result FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id='${accept.requestId}';`,
          ),
        ),
      );
      expect(accepted).toMatchObject({
        actorId: id(1),
        action: "accept",
        role: "edit",
        memberVersion: 1,
        invitationVersion: 2,
      });
      expect(journal.read()).toEqual([accept]);
      await database.sql(
        `UPDATE auth.sessions SET not_after=CURRENT_TIMESTAMP-interval '1 hour' WHERE id='${id(101)}';`,
      );
      await expect(owner.retry(accept.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "denied",
        inbox: null,
        pending: [
          {
            command: accept,
            status: "uncertain",
            retryError: { code: "unauthenticated" },
          },
        ],
      });
      expect(journal.read()).toEqual([accept]);
      await database.sql(`UPDATE auth.sessions SET not_after=NULL WHERE id='${id(101)}';
      BEGIN;${claims(4)}SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.role.set", requestId: id(28003), budgetId, userId: id(1), expectedVersion: 1, role: "view" })});
      SELECT public.fn_budget_member_mutate(${json({ command: "budget-member.remove", requestId: id(28004), budgetId, userId: id(1), expectedVersion: 2 })});COMMIT;`);
      const replacement = await issue(id(28005), "view");
      owner.dispose();
      lifetime.abort();
      lifetime = new AbortController();
      journal = createBrowserBudgetInvitationResponseJournal(
        storage,
        reference,
        {
          ...session,
          connectionId: id(28090),
          generation: session.generation + 1,
        },
      );
      expect(journal.read()).toEqual([accept]);
      owner = createOwner();
      expect(owner.getSnapshot().pending).toMatchObject([
        { command: accept, status: "uncertain" },
      ]);
      await owner.refresh();
      expect(
        owner.getSnapshot().rows.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([
        { id: replacement.invitationId, role: "view", version: 1 },
      ]);
      await expect(owner.retry(accept.requestId)).resolves.toEqual(accepted);
      expect(owner.getSnapshot().pending).toEqual([]);
      expect(
        owner.getSnapshot().rows.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([
        { id: replacement.invitationId, role: "view", version: 1 },
      ]);
      expect(journal.read()).toEqual([]);
      let current = await adapter.readPendingBudgetInvitations(session, {});
      expect(current.scopeRevision).toBeGreaterThan(accepted.scopeRevision);
      expect(
        current.invitations.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([
        { id: replacement.invitationId, role: "view", version: 1 },
      ]);
      expect(
        await database.sql(
          `SELECT count(*) FROM public.budget_access WHERE budget_id='${budgetId}' AND user_id='${id(1)}';`,
        ),
      ).toBe("0");

      const decline = budgetInvitationResponseCommandSchema.parse({
        ...accept,
        requestId: id(28006),
        invitationId: replacement.invitationId,
        expectedRole: "view",
        action: "decline",
        blockInviter: true,
      });
      lostInvitationReplies.add(decline.requestId);
      await expect(owner.respond(decline)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: decline.requestId,
      });
      const declined = budgetInvitationResponseReceiptSchema.parse(
        JSON.parse(
          await database.sql(
            `SELECT result FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id='${decline.requestId}';`,
          ),
        ),
      );
      expect(declined).toMatchObject({
        action: "decline",
        blockInviter: true,
        role: "view",
        memberVersion: null,
        invitationVersion: 2,
      });
      expect(journal.read()).toEqual([decline]);
      const blocks = await adapter.readInvitationBlocks(session, {});
      const block = blocks.blocks.find((row) => row.blockedUserId === id(4));
      if (!block) throw new Error("Synthetic response block missing");
      await adapter.mutateInvitationBlock(session, {
        command: "invitation-block.remove",
        requestId: id(28007),
        blockedUserId: id(4),
        blockId: block.id,
        expectedVersion: block.version,
      });
      const latest = await issue(id(28008), "owner");
      owner.dispose();
      lifetime.abort();
      lifetime = new AbortController();
      journal = createBrowserBudgetInvitationResponseJournal(
        storage,
        reference,
        session,
      );
      owner = createOwner();
      expect(owner.getSnapshot().pending).toMatchObject([
        { command: decline, status: "uncertain" },
      ]);
      await owner.refresh();
      expect(
        owner.getSnapshot().rows.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([{ id: latest.invitationId, role: "owner", version: 1 }]);
      await expect(owner.retry(decline.requestId)).resolves.toEqual(declined);
      expect(owner.getSnapshot().pending).toEqual([]);
      expect(
        owner.getSnapshot().rows.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([{ id: latest.invitationId, role: "owner", version: 1 }]);
      expect(journal.read()).toEqual([]);
      current = await adapter.readPendingBudgetInvitations(session, {});
      expect(current.scopeRevision).toBeGreaterThan(declined.scopeRevision);
      expect(
        current.invitations.filter((row) => row.budgetId === budgetId),
      ).toMatchObject([{ id: latest.invitationId, role: "owner", version: 1 }]);
      expect(
        (await adapter.readInvitationBlocks(session, {})).blocks.some(
          (row) => row.blockedUserId === id(4),
        ),
      ).toBe(false);
      expect(
        JSON.parse(
          await database.sql(`SELECT jsonb_build_object(
      'grants',(SELECT jsonb_agg(jsonb_build_array(user_id,role,version) ORDER BY user_id) FROM public.budget_access WHERE budget_id='${budgetId}'),
      'history',(SELECT jsonb_agg(jsonb_build_array(invitation_id,response) ORDER BY created_at,id) FROM public.notifications WHERE budget_id='${budgetId}' AND recipient_id='${id(1)}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id IN ('${accept.requestId}','${decline.requestId}') AND scope_kind='personal' AND scope_id='${id(1)}'),
      'audits',(SELECT jsonb_agg(action ORDER BY created_at,id) FROM public.access_audit WHERE budget_id='${budgetId}' AND action IN ('accept','decline')));`),
        ),
      ).toEqual({
        grants: [[id(4), "owner", 1]],
        history: [
          [original.invitationId, "accepted"],
          [replacement.invitationId, "declined_blocked"],
          [latest.invitationId, null],
        ],
        receipts: 2,
        audits: ["accept", "decline"],
      });
    } finally {
      owner.dispose();
      lifetime.abort();
    }
  }
  {
    const commands: BudgetInvitationResponseCommand[] = [];
    for (let index = 0; index < 5; index += 1) {
      const budgetId = id(29000 + index);
      await database.sql(`INSERT INTO public.budgets(id,name,currency) VALUES('${budgetId}','Synthetic bulk response ${index}','USD');
        INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${budgetId}');
        INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${budgetId}','${id(4)}','owner');`);
      const output = await database.sql(`\\set QUIET on
        BEGIN;${claims(4)}SELECT public.fn_budget_invitation_issue(${json({ command: "budget-invitation.issue", requestId: id(29200 + index), budgetId, email: "recipient-response@example.invalid", role: index === 1 || index === 2 ? "edit" : "view" })});COMMIT;`);
      const issued = budgetInvitationIssueReceiptSchema.parse(
        JSON.parse(output.split("\n").at(-1) ?? ""),
      );
      commands.push(
        budgetInvitationResponseCommandSchema.parse({
          command: "budget-invitation.respond",
          requestId: id(29300 + index),
          budgetId,
          invitationId: issued.invitationId,
          expectedVersion: 1,
          expectedRole: index === 2 ? "edit" : "view",
          action: "accept",
          blockInviter: false,
        }),
      );
    }
    const first = commands[0],
      stale = commands[1],
      unknown = commands[2],
      fourth = commands[3],
      cancelled = commands[4];
    if (!first || !stale || !unknown || !fourth || !cancelled)
      throw new Error("Synthetic bulk command missing");
    const storage = memoryStorage(),
      reference = "a".repeat(20);
    const journal = createBrowserBudgetInvitationResponseJournal(
      storage,
      reference,
      session,
    );
    let lifetime = new AbortController();
    const accessSnapshots: Array<
      Awaited<ReturnType<typeof adapter.listBudgets>>
    > = [];
    const invalidations: unknown[] = [],
      readBatches = createReadBatches();
    const createOwner = () =>
      createPersonalSharingSession({
        context: session,
        lifetime: lifetime.signal,
        data: adapter,
        projectReference: reference,
        storage,
        readBatches,
        async refreshAccess() {
          accessSnapshots.push(await adapter.listBudgets(session));
        },
        invalidated(error) {
          invalidations.push(error);
        },
      });
    let sharing = createOwner(),
      owner = sharing.invitations;
    try {
      await owner.refresh();
      await sharing.blocks.refresh();
      await database.sql(
        `BEGIN;${claims(4)}SELECT public.fn_budget_invitation_cancel(${json({ command: "budget-invitation.cancel", requestId: id(29400), budgetId: cancelled.budgetId, invitationId: cancelled.invitationId, expectedVersion: 1 })});COMMIT;`,
      );
      lostInvitationReplies.add(unknown.requestId);
      const result = await owner.respondMany(commands);
      expect(result).toMatchObject({ succeeded: 2, failed: 2, uncertain: 1 });
      expect(result.items.map((item) => item.status)).toEqual([
        "committed",
        "failed",
        "uncertain",
        "committed",
        "failed",
      ]);
      expect(result.items[1]).toMatchObject({
        command: stale,
        error: { code: "version_conflict" },
      });
      expect(result.items[4]).toMatchObject({
        command: cancelled,
        error: { code: "denied" },
      });
      expect(accessSnapshots).toHaveLength(1);
      const currentAccess = accessSnapshots.at(-1);
      if (!currentAccess)
        throw new Error("Synthetic current access refresh missing");
      expect(
        Object.fromEntries(
          currentAccess.budgets
            .filter((row) =>
              commands.some((command) => command.budgetId === row.id),
            )
            .map((row) => [row.id, row.permission]),
        ),
      ).toEqual({
        [first.budgetId]: "view",
        [unknown.budgetId]: "edit",
        [fourth.budgetId]: "view",
      });
      expect(sharing.blocks.getSnapshot().listing?.scopeRevision).toBe(
        currentAccess.scopeRevision,
      );
      expect(journal.read()).toEqual([unknown]);
      expect(
        owner
          .getSnapshot()
          .rows.filter((row) =>
            commands.some((command) => command.budgetId === row.budgetId),
          ),
      ).toMatchObject([{ id: stale.invitationId, role: "edit", version: 1 }]);
      const before = await database.sql(`SELECT jsonb_build_object(
        'grants',(SELECT jsonb_agg(jsonb_build_array(budget_id,role,version) ORDER BY budget_id) FROM public.budget_access WHERE user_id='${id(1)}' AND budget_id IN (${commands.map((command) => `'${command.budgetId}'`).join(",")})),
        'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id IN (${commands.map((command) => `'${command.requestId}'`).join(",")})),
        'audits',(SELECT count(*) FROM public.access_audit WHERE action='accept' AND budget_id IN (${commands.map((command) => `'${command.budgetId}'`).join(",")})));`);
      expect(JSON.parse(before)).toEqual({
        grants: [
          [first.budgetId, "view", 1],
          [unknown.budgetId, "edit", 1],
          [fourth.budgetId, "view", 1],
        ],
        receipts: 3,
        audits: 3,
      });
      sharing.dispose();
      lifetime.abort();
      lifetime = new AbortController();
      sharing = createOwner();
      owner = sharing.invitations;
      expect(owner.getSnapshot().pending).toMatchObject([
        { command: unknown, status: "uncertain" },
      ]);
      await owner.refresh();
      const recovered = await owner.retry(unknown.requestId);
      expect(recovered).toMatchObject({
        requestId: unknown.requestId,
        invitationId: unknown.invitationId,
        action: "accept",
        role: "edit",
        memberVersion: 1,
      });
      expect(journal.read()).toEqual([]);
      expect(
        owner
          .getSnapshot()
          .rows.filter((row) =>
            commands.some((command) => command.budgetId === row.budgetId),
          ),
      ).toMatchObject([{ id: stale.invitationId, role: "edit", version: 1 }]);
      expect(
        await database.sql(
          `SELECT count(*) FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id IN (${commands.map((command) => `'${command.requestId}'`).join(",")});`,
        ),
      ).toBe("3");
      expect(
        await database.sql(
          `SELECT count(*) FROM public.access_audit WHERE action='accept' AND budget_id IN (${commands.map((command) => `'${command.budgetId}'`).join(",")});`,
        ),
      ).toBe("3");
      expect(result.items[2]?.status).toBe("uncertain");
      expect(accessSnapshots).toHaveLength(2);
      await sharing.blocks.refresh();
      const added = await sharing.blocks.mutate({
        command: "invitation-block.add",
        requestId: id(29500),
        blockedUserId: id(4),
        reason: "manual",
      });
      expect(owner.getSnapshot().inbox?.scopeRevision).toBe(
        added.scopeRevision,
      );
      const block = sharing.blocks
        .getSnapshot()
        .rows.find((row) => row.blockedUserId === id(4));
      if (!block) throw new Error("Synthetic coordinated block missing");
      const removed = await sharing.blocks.mutate({
        command: "invitation-block.remove",
        requestId: id(29501),
        blockedUserId: id(4),
        blockId: block.id,
        expectedVersion: block.version,
      });
      expect(owner.getSnapshot().inbox?.scopeRevision).toBe(
        removed.scopeRevision,
      );
      expect(
        owner
          .getSnapshot()
          .rows.filter((row) =>
            commands.some((command) => command.budgetId === row.budgetId),
          ),
      ).toMatchObject([{ id: stale.invitationId, role: "edit", version: 1 }]);
      expect(
        sharing.blocks
          .getSnapshot()
          .rows.some((row) => row.blockedUserId === id(4)),
      ).toBe(false);
      expect(accessSnapshots).toHaveLength(2);
      expect(invalidations).toEqual([]);
    } finally {
      sharing.dispose();
      lifetime.abort();
    }
  }
  scope.clear();
});
