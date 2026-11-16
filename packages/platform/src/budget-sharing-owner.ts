import {
  countSchema,
  sessionContextSchema,
  uuidSchema,
  type SessionContext,
  type BudgetMemberReceipt,
  type BudgetInvitationWriteReceipt,
  type BudgetInvitationCancelReceipt,
  type BudgetSharingModeReceipt,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { BudgetCollection } from "./budget-collection.js";
import { createBudgetSharingModeSession } from "./budget-sharing-mode-session.js";
import { createBrowserBudgetSharingModeJournal } from "./budget-sharing-mode-journal.js";
import { createSharedSessionRead } from "./shared-session-read.js";
import type { ReadBatches } from "./read-batches.js";
import { createBudgetMemberMutationSession } from "./budget-member-mutation-session.js";
import { createBudgetInvitationWriteSession } from "./budget-invitation-write-session.js";
import { createBudgetInvitationCancelSession } from "./budget-invitation-cancel-session.js";
import { createBrowserBudgetMemberJournal } from "./budget-member-journal.js";
import { createBrowserBudgetInvitationCancelJournal } from "./budget-invitation-cancel-journal.js";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
  createBrowserBudgetInvitationBindJournal,
} from "./budget-invitation-write-journals.js";

export type BudgetSharingData = Pick<
  DataAdapter,
  | "readBudgetMembers"
  | "mutateBudgetMember"
  | "readBudgetSharingInvitations"
  | "issueBudgetInvitation"
  | "setBudgetInvitationRole"
  | "bindBudgetInvitation"
  | "cancelBudgetInvitation"
  | "setBudgetSharingMode"
  | "readChanges"
>;

/** Sharing is independent of the selected financial view and retains exact recovery intent. */
export function createBudgetSharingOwner(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  budgetId: string;
  projectReference: string;
  storage: Storage;
  data: BudgetSharingData;
  budgets: Pick<BudgetCollection, "getSnapshot" | "subscribe" | "refresh">;
  readBatches: ReadBatches;
  invalidated(error: PlatformError): void;
  observed?(): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const budgetId = uuidSchema.parse(input.budgetId),
    parentLifetime = input.lifetime,
    lifetime = new AbortController(),
    schedule = input.readBatches.run.bind(input.readBatches),
    invalidated = input.invalidated.bind(input),
    observed = input.observed?.bind(input),
    budgets = Object.freeze({
      getSnapshot: input.budgets.getSnapshot.bind(input.budgets),
      subscribe: input.budgets.subscribe.bind(input.budgets),
      refresh: input.budgets.refresh.bind(input.budgets),
    });
  const source = input.storage,
    storage = Object.freeze({
      get length() {
        return source.length;
      },
      key: source.key.bind(source),
      getItem: source.getItem.bind(source),
      setItem: source.setItem.bind(source),
      removeItem: source.removeItem.bind(source),
      clear: source.clear.bind(source),
    });
  const rawMembers = input.data.readBudgetMembers.bind(input.data),
    rawSharing = input.data.readBudgetSharingInvitations.bind(input.data);
  const readMembers = createSharedSessionRead(lifetime.signal, (signal) =>
      rawMembers(context, { budgetId }, { signal }),
    ),
    readSharing = createSharedSessionRead(lifetime.signal, (signal) =>
      rawSharing(context, { budgetId }, { signal }),
    );
  let closed = false,
    membersObserved = false,
    invitationsObserved = false,
    modeObserved = false;
  function permission() {
    const state = budgets.getSnapshot();
    return state.error
      ? null
      : (state.rows.find((row) => row.id === budgetId)?.permission ?? null);
  }
  const data = Object.freeze({
    readBudgetMembers: ((_context, _request, options) =>
      readMembers(options?.signal)) satisfies DataAdapter["readBudgetMembers"],
    setBudgetSharingMode: input.data.setBudgetSharingMode.bind(input.data),
    mutateBudgetMember: input.data.mutateBudgetMember.bind(input.data),
    issueBudgetInvitation: input.data.issueBudgetInvitation.bind(input.data),
    setBudgetInvitationRole: input.data.setBudgetInvitationRole.bind(
      input.data,
    ),
    bindBudgetInvitation: input.data.bindBudgetInvitation.bind(input.data),
    cancelBudgetInvitation: input.data.cancelBudgetInvitation.bind(input.data),
    async readBudgetSharingInvitations(
      ...args: Parameters<DataAdapter["readBudgetSharingInvitations"]>
    ) {
      // Start independent reads together, but publish private details only after
      // their current parent authority agrees. Child owners never nest a batch.
      const [parent, result] = await Promise.allSettled([
        budgets.refresh(),
        readSharing(args[2]?.signal),
      ]);
      if (closed) throw platformError("cancelled");
      if (parent.status === "rejected") throw parent.reason;
      if (result.status === "rejected") throw result.reason;
      const state = budgets.getSnapshot(),
        sharing = result.value;
      if (state.error) throw state.error;
      if (!permission()) throw platformError("denied");
      if (members.getSnapshot().status === "recovering")
        throw platformError("retry_later");
      if (
        sharing.permission !== permission() ||
        sharing.budgetVersion !== state.details[budgetId]?.version ||
        sharing.shareDetailsVisibleToAll !==
          state.details[budgetId]?.shareDetailsVisibleToAll
      )
        throw platformError("retry_later");
      return sharing;
    },
  });
  const common = { context, lifetime: lifetime.signal, budgetId, data };
  const members = createBudgetMemberMutationSession(
    Object.freeze({
      ...common,
      budgets,
      journal: Object.freeze(
        createBrowserBudgetMemberJournal(
          storage,
          input.projectReference,
          context,
          budgetId,
        ),
      ),
    }),
  );
  const invitations = createBudgetInvitationWriteSession(
    Object.freeze({
      ...common,
      journals: Object.freeze({
        issue: Object.freeze(
          createBrowserBudgetInvitationIssueJournal(
            storage,
            input.projectReference,
            context,
            budgetId,
          ),
        ),
        role: Object.freeze(
          createBrowserBudgetInvitationRoleJournal(
            storage,
            input.projectReference,
            context,
            budgetId,
          ),
        ),
        bind: Object.freeze(
          createBrowserBudgetInvitationBindJournal(
            storage,
            input.projectReference,
            context,
            budgetId,
          ),
        ),
      }),
    }),
  );
  const cancellations = createBudgetInvitationCancelSession(
    Object.freeze({
      ...common,
      journal: Object.freeze(
        createBrowserBudgetInvitationCancelJournal(
          storage,
          input.projectReference,
          context,
          budgetId,
        ),
      ),
    }),
  );
  const mode = createBudgetSharingModeSession({
    ...common,
    budgets,
    journal: Object.freeze(
      createBrowserBudgetSharingModeJournal(
        storage,
        input.projectReference,
        context,
        budgetId,
      ),
    ),
  });
  let minimumRevision = 0;
  function revision() {
    return Math.max(
      minimumRevision,
      mode.getSnapshot().review?.expectedScopeRevision ?? 0,
      members.getSnapshot().roster?.scopeRevision ?? 0,
      invitations.getSnapshot().sharing?.scopeRevision ?? 0,
      cancellations.getSnapshot().sharing?.scopeRevision ?? 0,
    );
  }
  function authorityFailure(failure: unknown) {
    if (closed) return;
    const parsed = platformErrorSchema.safeParse(failure);
    if (
      parsed.success &&
      ["unauthenticated", "membership_required"].includes(parsed.data.code)
    ) {
      dispose();
      invalidated(parsed.data);
    }
  }
  let previousPermission = permission(),
    previousVisibility =
      budgets.getSnapshot().details[budgetId]?.shareDetailsVisibleToAll;
  const stopParent = budgets.subscribe(() => {
    if (closed) return;
    const state = budgets.getSnapshot(),
      current = permission(),
      visible = state.details[budgetId]?.shareDetailsVisibleToAll;
    authorityFailure(state.error);
    if (closed) return;
    if (
      current !== previousPermission ||
      (current !== "owner" &&
        visible === false &&
        previousVisibility !== false) ||
      state.error
    ) {
      mode.invalidate(state.error ?? platformError("denied"));
      invitations.invalidate(state.error ?? platformError("denied"));
      cancellations.invalidate(state.error ?? platformError("denied"));
    }
    previousPermission = current;
    previousVisibility = visible;
  });
  let recoveringSelf = members.getSnapshot().status === "recovering";
  const stopMembers = members.subscribe(() => {
    const state = members.getSnapshot();
    authorityFailure(state.refreshError);
    const recovering = state.status === "recovering";
    if (!closed && recovering && !recoveringSelf) {
      mode.invalidate(platformError("retry_later"));
      invitations.invalidate(platformError("retry_later"));
      cancellations.invalidate(platformError("retry_later"));
    }
    recoveringSelf = recovering;
  });
  const stopInvitations = invitations.subscribe(() =>
    authorityFailure(invitations.getSnapshot().refreshError),
  );
  const stopCancellations = cancellations.subscribe(() =>
    authorityFailure(cancellations.getSnapshot().refreshError),
  );
  const stopMode = mode.subscribe(() =>
    authorityFailure(mode.getSnapshot().refreshError),
  );
  async function reads(
    options: { members: boolean; invitations: boolean; mode?: boolean },
    floor = 0,
  ) {
    if (closed) throw platformError("cancelled");
    const parsed = countSchema.safeParse(floor);
    if (!parsed.success) throw platformError("invalid_input");
    minimumRevision = Math.max(revision(), parsed.data);
    if (!options.members && !options.invitations && !options.mode) return;
    observed?.();
    await schedule(async () => {
      if (closed) throw platformError("cancelled");
      for (let attempt = 0; attempt < 2; attempt++) {
        const results = await Promise.allSettled([
          ...(options.mode ? [mode.refresh(minimumRevision)] : []),
          ...(options.members ? [members.refresh(minimumRevision)] : []),
          ...(options.invitations
            ? [
                invitations.refresh(minimumRevision),
                cancellations.refresh(minimumRevision),
              ]
            : []),
        ]);
        if (closed) throw platformError("cancelled");
        minimumRevision = revision();
        for (const result of results)
          if (result.status === "rejected") {
            const parsed = platformErrorSchema.safeParse(result.reason);
            // Detail denial does not remove a member's ability to leave.
            if (parsed.success && parsed.data.code === "denied") continue;
            throw parsed.success ? parsed.data : platformError("retry_later");
          }
        const current = [
          ...(options.mode
            ? [mode.getSnapshot().review?.expectedScopeRevision]
            : []),
          ...(options.members
            ? [members.getSnapshot().roster?.scopeRevision]
            : []),
          ...(options.invitations
            ? [
                invitations.getSnapshot().sharing?.scopeRevision,
                cancellations.getSnapshot().sharing?.scopeRevision,
              ]
            : []),
        ];
        if (
          current.every(
            (value) => value === undefined || value >= minimumRevision,
          )
        )
          return;
      }
      // A moving server is retried explicitly after two bounded reconciliations.
      const failure = platformError("retry_later");
      if (options.mode) mode.invalidate(failure);
      if (options.members) members.invalidate(failure);
      if (options.invitations) {
        invitations.invalidate(failure);
        cancellations.invalidate(failure);
      }
      throw failure;
    }, lifetime.signal).catch((failure: unknown) => {
      authorityFailure(failure);
      throw failure;
    });
  }
  function refreshObserved(floor = 0) {
    return reads(
      {
        members: membersObserved,
        invitations: invitationsObserved,
        mode: modeObserved,
      },
      floor,
    );
  }
  function reconciler<T extends { scopeRevision: number }>() {
    const operations = new WeakMap<Promise<T>, Promise<T>>();
    return (operation: Promise<T>) => {
      const existing = operations.get(operation);
      if (existing) return existing;
      const result = operation.then(
        async (value) => {
          await refreshObserved(value.scopeRevision).catch(() => {});
          return value;
        },
        async (failure: unknown) => {
          await refreshObserved().catch(() => {});
          throw failure;
        },
      );
      operations.set(operation, result);
      return result;
    };
  }
  const afterMember = reconciler<BudgetMemberReceipt>(),
    afterInvitation = reconciler<BudgetInvitationWriteReceipt>(),
    afterCancellation = reconciler<BudgetInvitationCancelReceipt>(),
    afterMode = reconciler<BudgetSharingModeReceipt>();
  function dispose() {
    if (closed) return;
    closed = true;
    parentLifetime.removeEventListener("abort", dispose);
    stopParent();
    stopMembers();
    stopInvitations();
    stopCancellations();
    stopMode();
    lifetime.abort();
    members.dispose();
    invitations.dispose();
    cancellations.dispose();
    mode.dispose();
  }
  parentLifetime.addEventListener("abort", dispose, { once: true });
  if (parentLifetime.aborted) dispose();
  return Object.freeze({
    budgetId,
    mode: Object.freeze({
      getSnapshot: mode.getSnapshot,
      subscribe: mode.subscribe,
      recover: mode.recover,
      dismissConflict: mode.dismissConflict,
      refresh(floor = 0) {
        modeObserved = true;
        return reads({ members: false, invitations: false, mode: true }, floor);
      },
      set(raw: unknown) {
        modeObserved = true;
        if (!closed) observed?.();
        return afterMode(mode.set(raw));
      },
      retry(requestId: string) {
        modeObserved = true;
        if (!closed) observed?.();
        return afterMode(mode.retry(requestId));
      },
    }),
    members: Object.freeze({
      getSnapshot: members.getSnapshot,
      subscribe: members.subscribe,
      recover: members.recover,
      dismissConflict: members.dismissConflict,
      refresh(floor = 0) {
        membersObserved = true;
        return reads({ members: true, invitations: false }, floor);
      },
      mutate(raw: unknown) {
        membersObserved = true;
        if (!closed) observed?.();
        return afterMember(members.mutate(raw));
      },
      retry(requestId: string) {
        membersObserved = true;
        if (!closed) observed?.();
        return afterMember(members.retry(requestId));
      },
    }),
    invitations: Object.freeze({
      getSnapshot: invitations.getSnapshot,
      subscribe: invitations.subscribe,
      recover: invitations.recover,
      dismissConflict: invitations.dismissConflict,
      refresh(floor = 0) {
        invitationsObserved = true;
        return reads({ members: false, invitations: true }, floor);
      },
      mutate(raw: unknown) {
        invitationsObserved = true;
        if (!closed) observed?.();
        return afterInvitation(invitations.mutate(raw));
      },
      retry(requestId: string) {
        invitationsObserved = true;
        if (!closed) observed?.();
        return afterInvitation(invitations.retry(requestId));
      },
    }),
    cancellations: Object.freeze({
      getSnapshot: cancellations.getSnapshot,
      subscribe: cancellations.subscribe,
      recover: cancellations.recover,
      dismissConflict: cancellations.dismissConflict,
      refresh(floor = 0) {
        invitationsObserved = true;
        return reads({ members: false, invitations: true }, floor);
      },
      mutate(raw: unknown) {
        invitationsObserved = true;
        if (!closed) observed?.();
        return afterCancellation(cancellations.cancel(raw));
      },
      retry(requestId: string) {
        invitationsObserved = true;
        if (!closed) observed?.();
        return afterCancellation(cancellations.retry(requestId));
      },
    }),
    refresh(floor = 0) {
      membersObserved = true;
      invitationsObserved = true;
      modeObserved = true;
      return refreshObserved(floor);
    },
    refreshObserved,
    revision,
    invalidate(error: PlatformError) {
      mode.invalidate(error);
      members.invalidate(error);
      invitations.invalidate(error);
      cancellations.invalidate(error);
    },
    dispose,
  });
}
export type BudgetSharingOwner = ReturnType<typeof createBudgetSharingOwner>;
