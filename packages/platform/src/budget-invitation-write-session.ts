import {
  budgetInvitationWriteCommandSchema,
  budgetInvitationWriteReceiptSchema,
  matchesBudgetInvitationWriteReceipt,
  optimisticBudgetInvitationWrites,
  budgetInvitationWritesOverlap,
  countSchema,
  sessionContextSchema,
  uuidSchema,
  type BudgetInvitationWriteCommand,
  type BudgetInvitationWriteReceipt,
  type BudgetSharingInvitationsResult,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type {
  BudgetInvitationIssueJournal,
  BudgetInvitationRoleJournal,
  BudgetInvitationBindJournal,
} from "./budget-invitation-write-journals.js";
import { createBudgetSharingInvitationsSession } from "./budget-sharing-invitations-session.js";
import type { DataAdapter } from "./data-adapter.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<BudgetInvitationWriteCommand>;
  status: "saving" | "uncertain";
  optimistic: boolean;
  retryError?: PlatformError;
  promise?: Promise<BudgetInvitationWriteReceipt>;
};
type Conflict = Readonly<{
  command: Readonly<BudgetInvitationWriteCommand>;
  error: PlatformError;
}>;
type Reading = { epoch: symbol; promise: Promise<void> };

/** Exact receipts confirm intent; fresh authorized reads determine current sharing. */
export function createBudgetInvitationWriteSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  budgetId: string;
  data: Pick<
    DataAdapter,
    | "readBudgetSharingInvitations"
    | "issueBudgetInvitation"
    | "setBudgetInvitationRole"
    | "bindBudgetInvitation"
  >;
  journals: {
    issue: BudgetInvitationIssueJournal;
    role: BudgetInvitationRoleJournal;
    bind: BudgetInvitationBindJournal;
  };
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const budgetId = uuidSchema.parse(input.budgetId);
  const journals = Object.freeze({
    issue: input.journals.issue,
    role: input.journals.role,
    bind: input.journals.bind,
  });
  function removeIntent(command: Readonly<BudgetInvitationWriteCommand>) {
    if (command.command === "budget-invitation.issue")
      journals.issue.remove(command.requestId);
    else if (command.command === "budget-invitation.role.set")
      journals.role.remove(command.requestId);
    else journals.bind.remove(command.requestId);
  }
  function putIntent(command: Readonly<BudgetInvitationWriteCommand>) {
    if (command.command === "budget-invitation.issue")
      journals.issue.put(command);
    else if (command.command === "budget-invitation.role.set")
      journals.role.put(command);
    else journals.bind.put(command);
  }
  const lifetime = new AbortController();
  const pipeline = createMutationPipeline(lifetime.signal);
  const reader = createBudgetSharingInvitationsSession({
    context,
    lifetime: lifetime.signal,
    request: { budgetId },
    data: input.data,
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const pending = new Map<string, Pending>(),
    cleanup = new Map<string, Readonly<BudgetInvitationWriteCommand>>(),
    conflicts = new Map<string, Conflict>();
  let sharing: Readonly<BudgetSharingInvitationsResult> | null = null;
  let status: "idle" | "loading" | "ready" | "denied" | "error" = "idle";
  let closed = false,
    recoveryError = false,
    refreshRequired = false;
  let error: PlatformError | null = null,
    refreshError: PlatformError | null = null;
  let minimumRevision = 0,
    epoch = Symbol();
  let reading: Reading | undefined;
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function recover() {
    const before = pending.size,
      previousError = recoveryError;
    try {
      for (const [requestId, command] of cleanup) {
        removeIntent(command);
        cleanup.delete(requestId);
      }
      const sources = [
        ["budget-invitation.issue", journals.issue],
        ["budget-invitation.role.set", journals.role],
        ["budget-invitation.bind", journals.bind],
      ] as const;
      for (const [kind, journal] of sources)
        for (const raw of journal.read()) {
          const command = Object.freeze(
            budgetInvitationWriteCommandSchema.parse(raw),
          );
          if (command.budgetId !== budgetId || command.command !== kind)
            throw platformError("invalid_input");
          const previous = pending.get(command.requestId);
          if (
            previous &&
            JSON.stringify(previous.command) !== JSON.stringify(command)
          )
            throw platformError("invalid_input");
          if (!previous)
            pending.set(command.requestId, {
              command,
              status: "uncertain",
              optimistic: false,
            });
        }
      recoveryError = false;
    } catch {
      recoveryError = true;
    }
    return before !== pending.size || previousError !== recoveryError;
  }
  function snapshot() {
    return Object.freeze({
      budgetId,
      status: closed ? ("closed" as const) : status,
      sharing,
      rows: sharing
        ? optimisticBudgetInvitationWrites(
            sharing,
            [...pending.values()]
              .filter((entry) => entry.optimistic)
              .map((entry) => entry.command),
          )
        : Object.freeze([]),
      pending: Object.freeze(
        [...pending.values()].map(({ command, status, retryError }) =>
          Object.freeze({
            command,
            status,
            ...(retryError ? { retryError } : {}),
          }),
        ),
      ),
      conflicts: Object.freeze([...conflicts.values()]),
      refreshing: reading !== undefined,
      refreshRequired,
      recoveryError,
      error,
      refreshError,
      closed,
    });
  }
  if (!input.lifetime.aborted) recover();
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function clear() {
    sharing = null;
    reader.close();
  }
  function refresh(revision = 0): Promise<void> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const previous = reading;
    if (previous && previous.epoch === epoch) {
      if (sharing && sharing.scopeRevision < minimumRevision) {
        sharing = null;
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return previous.promise;
    }
    if ([...pending.values()].some((entry) => entry.status === "saving")) {
      if (sharing && sharing.scopeRevision < minimumRevision) {
        sharing = null;
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return Promise.reject(platformError("retry_later"));
    }
    const captured = epoch;
    const promise = Promise.resolve()
      .then(async () => {
        if (previous) await previous.promise.catch(() => {});
        active();
        if (captured !== epoch) throw platformError("cancelled");
        reader.close();
        const current = await reader.refresh(minimumRevision);
        active();
        if (captured !== epoch) throw platformError("cancelled");
        if (current.scopeRevision < minimumRevision)
          throw platformError("retry_later");
        minimumRevision = current.scopeRevision;
        sharing = current;
        for (const entry of pending.values()) entry.optimistic = false;
        status = "ready";
        refreshRequired = false;
        refreshError = null;
        publish();
        active();
        if (captured !== epoch) throw platformError("cancelled");
        if (current.scopeRevision < minimumRevision)
          throw platformError("retry_later");
      })
      .catch((failure: unknown) => {
        active();
        if (captured !== epoch) throw platformError("cancelled");
        const parsed = platformErrorSchema.safeParse(failure);
        refreshError = parsed.success
          ? parsed.data
          : platformError("retry_later");
        clear();
        status = ["denied", "unauthenticated", "membership_required"].includes(
          refreshError.code,
        )
          ? "denied"
          : "error";
        refreshRequired = true;
        throw refreshError;
      })
      .finally(() => {
        if (reading === operation) reading = undefined;
        if (!closed) publish();
      });
    const operation: Reading = { epoch: captured, promise };
    reading = operation;
    clear();
    status = "loading";
    refreshRequired = true;
    refreshError = null;
    publish();
    return promise;
  }
  function retire(command: Readonly<BudgetInvitationWriteCommand>) {
    const requestId = command.requestId;
    pending.delete(requestId);
    try {
      removeIntent(command);
    } catch {
      cleanup.set(requestId, command);
      recoveryError = true;
    }
  }
  async function refreshAfterMutation() {
    if (reading) await reading.promise.catch(() => {});
    active();
    await refresh();
  }
  function dispatch(entry: Pending): Promise<BudgetInvitationWriteReceipt> {
    active();
    const command = entry.command,
      uncertain = entry.status === "uncertain";
    epoch = Symbol();
    reader.close();
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation<BudgetInvitationWriteReceipt>(
          "budget-invitation",
          command.command === "budget-invitation.issue"
            ? "email:" + command.email
            : command.invitationId,
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) =>
              command.command === "budget-invitation.issue"
                ? input.data.issueBudgetInvitation(context, command, { signal })
                : command.command === "budget-invitation.role.set"
                  ? input.data.setBudgetInvitationRole(context, command, {
                      signal,
                    })
                  : input.data.bindBudgetInvitation(context, command, {
                      signal,
                    }),
          },
        );
      })
      .then(async (raw) => {
        active();
        if (!matchesBudgetInvitationWriteReceipt(command, raw, context.userId))
          throw platformError("transport_outcome_unknown");
        const receipt = budgetInvitationWriteReceiptSchema.parse(raw);
        retire(command);
        minimumRevision = Math.max(minimumRevision, receipt.scopeRevision);
        error = null;
        refreshRequired = true;
        clear();
        publish();
        await refreshAfterMutation().catch(() => {});
        return receipt;
      })
      .catch(async (failure: unknown) => {
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = platformError(
          parsed.success ? parsed.data.code : "transport_outcome_unknown",
          command.requestId,
        );
        if (closed) throw safe;
        if (uncertain || safe.code === "transport_outcome_unknown")
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: false,
            ...(uncertain ? { retryError: safe } : {}),
          });
        else {
          retire(command);
          if (safe.code === "version_conflict")
            conflicts.set(
              command.requestId,
              Object.freeze({ command, error: safe }),
            );
        }
        error = uncertain
          ? platformError("transport_outcome_unknown", command.requestId)
          : safe;
        const outcome = error;
        refreshRequired = true;
        clear();
        publish();
        await refreshAfterMutation().catch(() => {});
        throw outcome;
      })
      .finally(() => {
        if (!closed) publish();
      });
    pending.set(command.requestId, {
      command,
      status: "saving",
      optimistic: !uncertain,
      promise: operation,
    });
    error = null;
    publish();
    return operation;
  }
  function recoverBeforeWrite() {
    active();
    if (recover()) publish();
    active();
    if (recoveryError) throw platformError("retry_later");
  }
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort();
    input.lifetime.removeEventListener("abort", dispose);
    reader.dispose();
    sharing = null;
    pending.clear();
    cleanup.clear();
    conflicts.clear();
    reading = undefined;
    error = null;
    refreshError = null;
    recoveryError = false;
    refreshRequired = false;
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    refresh,
    recover() {
      active();
      recover();
      publish();
    },
    mutate(raw: unknown): Promise<BudgetInvitationWriteReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = budgetInvitationWriteCommandSchema.safeParse(raw);
        if (!parsed.success || parsed.data.budgetId !== budgetId)
          throw platformError("invalid_input");
        const command = Object.freeze(parsed.data),
          previous = pending.get(command.requestId);
        if (previous) {
          if (JSON.stringify(previous.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          return (
            previous.promise ??
            Promise.reject(
              platformError("transport_outcome_unknown", command.requestId),
            )
          );
        }
        if (sharing?.permission !== "owner") throw platformError("denied");
        if (
          [...pending.values()].some((entry) =>
            budgetInvitationWritesOverlap(entry.command, command, sharing),
          )
        )
          throw platformError("retry_later");
        try {
          putIntent(command);
        } catch {
          recoveryError = true;
          publish();
          throw platformError("retry_later");
        }
        conflicts.delete(command.requestId);
        return dispatch({ command, status: "saving", optimistic: true });
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestId: string): Promise<BudgetInvitationWriteReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = uuidSchema.safeParse(requestId);
        if (!parsed.success) throw platformError("invalid_input");
        const entry = pending.get(parsed.data);
        if (!entry) throw platformError("invalid_input");
        return entry.promise ?? dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    dismissConflict(requestId: string) {
      active();
      const parsed = uuidSchema.safeParse(requestId);
      if (!parsed.success) throw platformError("invalid_input");
      conflicts.delete(parsed.data);
      publish();
    },
    invalidate(failure: unknown) {
      if (closed) return;
      epoch = Symbol();
      clear();
      reader.invalidate(failure);
      const invalidated = reader.getSnapshot();
      status = invalidated.status === "denied" ? "denied" : "error";
      refreshError = invalidated.error;
      refreshRequired = true;
      publish();
    },
    dispose,
  };
}
export type BudgetInvitationWriteSession = ReturnType<
  typeof createBudgetInvitationWriteSession
>;
