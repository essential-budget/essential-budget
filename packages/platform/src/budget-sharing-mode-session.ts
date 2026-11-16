import {
  budgetSharingModeCommandSchema,
  budgetSharingModeReceiptSchema,
  matchesBudgetSharingModeReceipt,
  matchesBudgetSharingModeReview,
  optimisticBudgetSharingMode,
  reviewBudgetSharingMode,
  countSchema,
  sessionContextSchema,
  uuidSchema,
  type BudgetSharingModeCommand,
  type BudgetSharingModeReceipt,
  type BudgetSharingModeReview,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { BudgetCollection } from "./budget-collection.js";
import type { BudgetSharingModeJournal } from "./budget-sharing-mode-journal.js";
import type { DataAdapter } from "./data-adapter.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<BudgetSharingModeCommand>;
  status: "saving" | "uncertain";
  optimistic: boolean;
  retryError?: PlatformError;
  promise?: Promise<BudgetSharingModeReceipt>;
};
type Conflict = Readonly<{
  command: Readonly<BudgetSharingModeCommand>;
  error: PlatformError;
}>;
type Reading = {
  epoch: symbol;
  controller: AbortController;
  promise: Promise<void>;
};

/** A receipt confirms the historical write; fresh authorized reads establish current mode. */
export function createBudgetSharingModeSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  budgetId: string;
  data: Pick<
    DataAdapter,
    | "readBudgetMembers"
    | "readBudgetSharingInvitations"
    | "setBudgetSharingMode"
  >;
  budgets: Pick<BudgetCollection, "getSnapshot" | "subscribe" | "refresh">;
  journal: BudgetSharingModeJournal;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const budgetId = uuidSchema.parse(input.budgetId),
    parentLifetime = input.lifetime;
  const lifetime = new AbortController(),
    pipeline = createMutationPipeline(lifetime.signal);
  const data = Object.freeze({
    readBudgetMembers: input.data.readBudgetMembers.bind(input.data),
    readBudgetSharingInvitations: input.data.readBudgetSharingInvitations.bind(
      input.data,
    ),
    setBudgetSharingMode: input.data.setBudgetSharingMode.bind(input.data),
  });
  const budgets = Object.freeze({
    getSnapshot: input.budgets.getSnapshot.bind(input.budgets),
    subscribe: input.budgets.subscribe.bind(input.budgets),
    refresh: input.budgets.refresh.bind(input.budgets),
  });
  const journal = Object.freeze({
    read: input.journal.read.bind(input.journal),
    put: input.journal.put.bind(input.journal),
    remove: input.journal.remove.bind(input.journal),
  });
  const schedule = input.readBatches?.run.bind(input.readBatches);
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const pending = new Map<string, Pending>(),
    cleanup = new Set<string>(),
    conflicts = new Map<string, Conflict>();
  let review: Readonly<BudgetSharingModeReview> | null = null;
  let status: "idle" | "loading" | "ready" | "denied" | "error" = "idle";
  let closed = false,
    recoveryError = false,
    refreshRequired = false,
    minimumRevision = 0;
  let error: PlatformError | null = null,
    refreshError: PlatformError | null = null;
  let epoch = Symbol(),
    reading: Reading | undefined;
  let stopParent = () => {};
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function snapshot() {
    return Object.freeze({
      budgetId,
      status: closed ? ("closed" as const) : status,
      review,
      mode: optimisticBudgetSharingMode(
        review,
        [...pending.values()].find((entry) => entry.optimistic)?.command ??
          null,
      ),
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
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function recover() {
    if (closed) return false;
    const before = pending.size,
      previousError = recoveryError;
    try {
      for (const requestId of cleanup) {
        journal.remove(requestId);
        active();
        cleanup.delete(requestId);
      }
      const commands = journal.read();
      active();
      const present = new Set<string>();
      for (const raw of commands) {
        const command = Object.freeze(
          budgetSharingModeCommandSchema.parse(raw),
        );
        if (command.budgetId !== budgetId) throw platformError("invalid_input");
        const previous = pending.get(command.requestId);
        if (
          previous &&
          JSON.stringify(previous.command) !== JSON.stringify(command)
        )
          throw platformError("invalid_input");
        present.add(command.requestId);
        if (!previous)
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: false,
          });
      }
      // Missing local storage is not proof that an uncertain remote write failed.
      for (const entry of pending.values())
        if (!present.has(entry.command.requestId)) {
          journal.put(entry.command);
          active();
        }
      recoveryError = false;
    } catch {
      if (!closed) recoveryError = true;
    }
    return before !== pending.size || previousError !== recoveryError;
  }
  function clearReview() {
    review = null;
  }
  function invalidate(failure: unknown) {
    if (closed) return;
    epoch = Symbol();
    reading?.controller.abort();
    clearReview();
    const parsed = platformErrorSchema.safeParse(failure);
    refreshError = parsed.success ? parsed.data : platformError("retry_later");
    status = ["denied", "unauthenticated", "membership_required"].includes(
      refreshError.code,
    )
      ? "denied"
      : "error";
    refreshRequired = true;
    publish();
  }
  function refresh(floor = 0): Promise<void> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(floor);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const previous = reading;
    if (previous && previous.epoch === epoch) {
      if (review && review.expectedScopeRevision < minimumRevision) {
        clearReview();
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return previous.promise;
    }
    if ([...pending.values()].some((entry) => entry.status === "saving")) {
      if (review && review.expectedScopeRevision < minimumRevision) {
        clearReview();
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return Promise.reject(platformError("retry_later"));
    }
    const captured = epoch,
      controller = new AbortController();
    const abort = () => controller.abort();
    lifetime.signal.addEventListener("abort", abort, { once: true });
    const current = () => {
      active();
      if (captured !== epoch || controller.signal.aborted)
        throw platformError("cancelled");
    };
    const read = async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        current();
        const replies = await interruptible(
          Promise.allSettled([
            Promise.resolve().then(() => budgets.refresh()),
            Promise.resolve().then(() =>
              data.readBudgetMembers(
                context,
                { budgetId },
                { signal: controller.signal },
              ),
            ),
            Promise.resolve().then(() =>
              data.readBudgetSharingInvitations(
                context,
                { budgetId },
                { signal: controller.signal },
              ),
            ),
          ]),
          controller.signal,
        );
        current();
        const [parent, members, invitations] = replies;
        if (parent.status === "rejected") throw parent.reason;
        if (members.status === "rejected") throw members.reason;
        if (invitations.status === "rejected") throw invitations.reason;
        const parentState = budgets.getSnapshot();
        if (parentState.error) throw parentState.error;
        const row = parentState.rows.find((value) => value.id === budgetId);
        if (!row || row.permission !== "owner") throw platformError("denied");
        const budget = parentState.details[budgetId];
        if (!budget) throw platformError("retry_later");
        const result = reviewBudgetSharingMode({
          actorId: context.userId,
          budget,
          members: members.value,
          invitations: invitations.value,
          minimumRevision,
        });
        minimumRevision = Math.max(
          minimumRevision,
          members.value.scopeRevision,
          invitations.value.scopeRevision,
        );
        if (result.state === "denied") throw platformError("denied");
        if (result.state === "changed") continue;
        review = result.review;
        status = "ready";
        refreshRequired = false;
        refreshError = null;
        for (const entry of pending.values()) entry.optimistic = false;
        publish();
        current();
        if (result.review.expectedScopeRevision < minimumRevision)
          throw platformError("retry_later");
        return;
      }
      throw platformError("retry_later");
    };
    const promise = Promise.resolve()
      .then(async () => {
        if (previous) await previous.promise.catch(() => {});
        current();
        await (schedule ? schedule(read, controller.signal) : read());
      })
      .catch((failure: unknown) => {
        current();
        const parsed = platformErrorSchema.safeParse(failure);
        refreshError = parsed.success
          ? parsed.data
          : platformError("retry_later");
        clearReview();
        status = ["denied", "unauthenticated", "membership_required"].includes(
          refreshError.code,
        )
          ? "denied"
          : "error";
        refreshRequired = true;
        throw refreshError;
      })
      .finally(() => {
        controller.abort();
        lifetime.signal.removeEventListener("abort", abort);
        if (reading === operation) reading = undefined;
        if (!closed) publish();
      });
    const operation: Reading = { epoch: captured, controller, promise };
    reading = operation;
    clearReview();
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
  function dispatch(entry: Pending): Promise<BudgetSharingModeReceipt> {
    active();
    const command = entry.command,
      uncertain = entry.status === "uncertain";
    epoch = Symbol();
    reading?.controller.abort();
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation("budget-sharing-mode", budgetId, {
          operation: command.command,
          optimisticUpdate: () => {},
          rollback: () => {},
          apiCall: ({ signal }) =>
            data.setBudgetSharingMode(context, command, { signal }),
        });
      })
      .then(async (raw) => {
        active();
        if (!matchesBudgetSharingModeReceipt(command, raw, context.userId))
          throw platformError("transport_outcome_unknown");
        const receipt = budgetSharingModeReceiptSchema.parse(raw);
        retire(command.requestId);
        minimumRevision = Math.max(minimumRevision, receipt.scopeRevision);
        error = null;
        refreshRequired = true;
        clearReview();
        publish();
        await refreshAfterMutation().catch(() => {});
        active();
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
        clearReview();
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
    refreshRequired = true;
    publish();
    return operation;
  }
  function recoverBeforeWrite() {
    active();
    if (recover()) publish();
    active();
    if (recoveryError) throw platformError("retry_later");
  }
  function store(command: BudgetSharingModeCommand) {
    try {
      journal.put(command);
      active();
    } catch (failure) {
      if (closed) throw failure;
      recoveryError = true;
      publish();
      throw platformError("retry_later");
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    epoch = Symbol();
    reading?.controller.abort();
    lifetime.abort();
    parentLifetime.removeEventListener("abort", dispose);
    stopParent();
    clearReview();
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
  parentLifetime.addEventListener("abort", dispose, { once: true });
  if (parentLifetime.aborted) dispose();
  else {
    recover();
    if (!closed) {
      const stop = budgets.subscribe(() => {
        if (closed || !review) return;
        const parent = budgets.getSnapshot(),
          row = parent.rows.find((value) => value.id === budgetId),
          detail = parent.details[budgetId];
        if (parent.error) invalidate(parent.error);
        else if (!row || row.permission !== "owner")
          invalidate(platformError("denied"));
        else if (
          !detail ||
          detail.version !== review.expectedVersion ||
          detail.sharingMode !== review.currentMode
        )
          invalidate(platformError("retry_later"));
      });
      if (closed) stop();
      else stopParent = stop;
    }
    if (!closed) publish();
  }
  return Object.freeze({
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
      if (!closed) publish();
    },
    set(raw: unknown): Promise<BudgetSharingModeReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = budgetSharingModeCommandSchema.safeParse(raw);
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
        if ([...pending.values()].length) throw platformError("retry_later");
        if (status === "denied") throw platformError("denied");
        if (!review || status !== "ready") throw platformError("retry_later");
        if (!matchesBudgetSharingModeReview(command, review))
          throw platformError("version_conflict", command.requestId);
        store(command);
        conflicts.delete(command.requestId);
        return dispatch({ command, status: "saving", optimistic: true });
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestId: string): Promise<BudgetSharingModeReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = uuidSchema.safeParse(requestId);
        if (!parsed.success) throw platformError("invalid_input");
        const entry = pending.get(parsed.data);
        if (!entry) throw platformError("invalid_input");
        if (entry.promise) return entry.promise;
        if ([...pending.values()].some((value) => value.status === "saving"))
          throw platformError("retry_later");
        store(entry.command);
        return dispatch(entry);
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
    invalidate,
    dispose,
  });
}
export type BudgetSharingModeSession = ReturnType<
  typeof createBudgetSharingModeSession
>;
