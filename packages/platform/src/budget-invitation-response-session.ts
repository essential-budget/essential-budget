import {
  budgetInvitationResponseBatchSchema,
  budgetInvitationResponseBatchResult,
  type BudgetInvitationResponseBatchResult,
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  matchesBudgetInvitationResponseReceipt,
  optimisticBudgetInvitationResponses,
  countSchema,
  sessionContextSchema,
  uuidSchema,
  type BudgetInvitationResponseCommand,
  type BudgetInvitationResponseReceipt,
  type PendingBudgetInvitationsResult,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { BudgetInvitationResponseJournal } from "./budget-invitation-response-journal.js";
import { createPendingBudgetInvitationsSession } from "./pending-budget-invitations-session.js";
import type { DataAdapter } from "./data-adapter.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<BudgetInvitationResponseCommand>;
  status: "saving" | "uncertain";
  optimistic: boolean;
  retryError?: PlatformError;
  promise?: Promise<BudgetInvitationResponseReceipt>;
};
type Conflict = Readonly<{
  command: Readonly<BudgetInvitationResponseCommand>;
  error: PlatformError;
}>;
type Reading = { epoch: symbol; promise: Promise<void> };

/** Exact receipts confirm intent; fresh personal reads determine current pending offers. */
export function createBudgetInvitationResponseSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<
    DataAdapter,
    "readPendingBudgetInvitations" | "respondBudgetInvitation"
  >;
  journal: BudgetInvitationResponseJournal;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parentLifetime = input.lifetime;
  const journal = Object.freeze({
    read: input.journal.read.bind(input.journal),
    put: input.journal.put.bind(input.journal),
    remove: input.journal.remove.bind(input.journal),
  });
  const data = Object.freeze({
    readPendingBudgetInvitations: input.data.readPendingBudgetInvitations.bind(
      input.data,
    ),
    respondBudgetInvitation: input.data.respondBudgetInvitation.bind(
      input.data,
    ),
  });
  const lifetime = new AbortController();
  const pipeline = createMutationPipeline(lifetime.signal);
  const reader = createPendingBudgetInvitationsSession({
    context,
    lifetime: lifetime.signal,
    data,
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const pending = new Map<string, Pending>(),
    cleanup = new Set<string>(),
    conflicts = new Map<string, Conflict>();
  let inbox: Readonly<PendingBudgetInvitationsResult> | null = null;
  let status: "idle" | "loading" | "ready" | "denied" | "error" = "idle";
  let closed = false,
    recoveryError = false,
    refreshRequired = false;
  let error: PlatformError | null = null,
    refreshError: PlatformError | null = null;
  let minimumRevision = 0,
    epoch = Symbol();
  let reading: Reading | undefined;
  let batch:
    | { key: string; promise: Promise<BudgetInvitationResponseBatchResult> }
    | undefined;
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function recover() {
    const before = pending.size,
      previousError = recoveryError;
    try {
      for (const requestId of cleanup) {
        journal.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const raw of journal.read()) {
        const command = Object.freeze(
          budgetInvitationResponseCommandSchema.parse(raw),
        );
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
      status: closed ? ("closed" as const) : status,
      inbox,
      rows: inbox
        ? optimisticBudgetInvitationResponses(
            inbox,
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
  if (!parentLifetime.aborted) recover();
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function clear() {
    inbox = null;
    reader.close();
  }
  function refresh(revision = 0): Promise<void> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const previous = reading;
    if (previous && previous.epoch === epoch) {
      if (inbox && inbox.scopeRevision < minimumRevision) {
        inbox = null;
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return previous.promise;
    }
    if ([...pending.values()].some((entry) => entry.status === "saving")) {
      if (inbox && inbox.scopeRevision < minimumRevision) {
        inbox = null;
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
        inbox = current;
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
  function retire(requestId: string) {
    pending.delete(requestId);
    try {
      journal.remove(requestId);
    } catch {
      cleanup.add(requestId);
      recoveryError = true;
    }
  }
  async function refreshAfterMutation() {
    if (reading) await reading.promise.catch(() => {});
    active();
    await refresh();
  }
  function dispatch(entry: Pending): Promise<BudgetInvitationResponseReceipt> {
    active();
    const command = entry.command,
      uncertain = entry.status === "uncertain";
    epoch = Symbol();
    reader.close();
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation(
          "budget-invitation",
          command.invitationId,
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) =>
              data.respondBudgetInvitation(context, command, { signal }),
          },
        );
      })
      .then(async (raw) => {
        active();
        if (
          !matchesBudgetInvitationResponseReceipt(command, raw, context.userId)
        )
          throw platformError("transport_outcome_unknown");
        const receipt = budgetInvitationResponseReceiptSchema.parse(raw);
        retire(command.requestId);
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
          retire(command.requestId);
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
    parentLifetime.removeEventListener("abort", dispose);
    reader.dispose();
    inbox = null;
    pending.clear();
    cleanup.clear();
    conflicts.clear();
    reading = undefined;
    batch = undefined;
    error = null;
    refreshError = null;
    recoveryError = false;
    refreshRequired = false;
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  function respond(raw: unknown): Promise<BudgetInvitationResponseReceipt> {
    try {
      recoverBeforeWrite();
      const parsed = budgetInvitationResponseCommandSchema.safeParse(raw);
      if (!parsed.success) throw platformError("invalid_input");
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
      if (
        !inbox?.invitations.some(
          (row) =>
            row.budgetId === command.budgetId &&
            row.id === command.invitationId,
        )
      )
        throw platformError("denied");
      if (
        [...pending.values()].some(
          (entry) => entry.command.invitationId === command.invitationId,
        )
      )
        throw platformError("retry_later");
      try {
        journal.put(command);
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
  }
  parentLifetime.addEventListener("abort", dispose, { once: true });
  if (parentLifetime.aborted) dispose();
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
    respond,
    respondMany(raw: unknown): Promise<BudgetInvitationResponseBatchResult> {
      try {
        active();
        const parsed = budgetInvitationResponseBatchSchema.safeParse(raw);
        if (!parsed.success) throw platformError("invalid_input");
        const commands = parsed.data,
          key = JSON.stringify(commands);
        if (batch) {
          if (batch.key !== key) throw platformError("retry_later");
          return batch.promise;
        }
        const promise = Promise.resolve()
          .then(async () => {
            const settlements: PromiseSettledResult<unknown>[] = [];
            // Reconcile each bounded group before admitting the next current offer.
            for (let offset = 0; offset < commands.length; offset += 2) {
              const group = commands.slice(offset, offset + 2);
              settlements.push(
                ...(await Promise.allSettled(
                  group.map((command) => respond(command)),
                )),
              );
            }
            return budgetInvitationResponseBatchResult(
              commands,
              settlements,
              context.userId,
            );
          })
          .finally(() => {
            if (batch === operation) batch = undefined;
          });
        const operation = { key, promise };
        batch = operation;
        return promise;
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestId: string): Promise<BudgetInvitationResponseReceipt> {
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
export type BudgetInvitationResponseSession = ReturnType<
  typeof createBudgetInvitationResponseSession
>;
