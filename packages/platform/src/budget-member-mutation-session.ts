import {
  budgetMemberCommandSchema,
  countSchema,
  budgetMemberReceiptSchema,
  budgetMemberSubject,
  matchesBudgetMemberReceipt,
  optimisticBudgetMembers,
  sessionContextSchema,
  uuidSchema,
  type BudgetMemberCommand,
  type BudgetMemberReceipt,
  type BudgetMembersResult,
  type BudgetEntity,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { BudgetCollection } from "./budget-collection.js";
import type { BudgetMemberMutationJournal } from "./budget-member-journal.js";
import { createBudgetMembersSession } from "./budget-members-session.js";
import type { DataAdapter } from "./data-adapter.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<BudgetMemberCommand>;
  status: "saving" | "uncertain";
  optimistic: boolean;
  retryError?: PlatformError;
  promise?: Promise<BudgetMemberReceipt>;
};
type Conflict = Readonly<{
  command: Readonly<BudgetMemberCommand>;
  error: PlatformError;
}>;
type Status = "idle" | "loading" | "ready" | "denied" | "error";

/** A receipt confirms past intent; only fresh authorized reads supply current membership. */
export function createBudgetMemberMutationSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  budgetId: string;
  data: Pick<DataAdapter, "readBudgetMembers" | "mutateBudgetMember">;
  budgets: Pick<BudgetCollection, "getSnapshot" | "subscribe" | "refresh">;
  journal: BudgetMemberMutationJournal;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const budgetId = uuidSchema.parse(input.budgetId);
  const lifetime = new AbortController(),
    pipeline = createMutationPipeline(lifetime.signal);
  const roster = createBudgetMembersSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    request: { budgetId },
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const pending = new Map<string, Pending>(),
    cleanup = new Set<string>(),
    conflicts = new Map<string, Conflict>();
  let confirmed: Readonly<BudgetMembersResult> | null = null;
  let status: Status = "idle",
    closed = false,
    recoveryError = false,
    refreshRequired = false;
  let error: PlatformError | null = null,
    refreshError: PlatformError | null = null;
  let minimumRevision = 0,
    epoch = Symbol();
  let reading: Promise<void> | undefined;
  function parentPermission(): BudgetEntity["permission"] | null {
    const parent = input.budgets.getSnapshot();
    return parent.error
      ? null
      : (parent.rows.find((row) => row.id === budgetId)?.permission ?? null);
  }
  let permission = parentPermission(),
    previousParentPermission = permission;
  let previousParentVisibility =
    input.budgets.getSnapshot().details[budgetId]?.shareDetailsVisibleToAll;
  function selfPending() {
    return [...pending.values()].some(
      ({ command }) =>
        budgetMemberSubject(command, context.userId) === context.userId,
    );
  }
  function clear() {
    confirmed = null;
    roster.close();
  }
  function recover() {
    const before = pending.size,
      previousError = recoveryError;
    try {
      for (const requestId of cleanup) {
        input.journal.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const raw of input.journal.read()) {
        const command = Object.freeze(budgetMemberCommandSchema.parse(raw));
        if (command.budgetId !== budgetId) throw platformError("invalid_input");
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
    if (selfPending()) clear();
    return before !== pending.size || previousError !== recoveryError;
  }
  function snapshot() {
    const hidden = selfPending();
    return Object.freeze({
      budgetId,
      permission,
      status: closed
        ? ("closed" as const)
        : hidden
          ? ("recovering" as const)
          : status,
      roster: hidden ? null : confirmed,
      rows:
        confirmed && !hidden
          ? optimisticBudgetMembers(
              confirmed,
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
  function active() {
    if (closed) throw platformError("cancelled");
  }
  const stopParent = input.budgets.subscribe(() => {
    if (closed) return;
    const current = parentPermission();
    const visible =
      input.budgets.getSnapshot().details[budgetId]?.shareDetailsVisibleToAll;
    if (
      current !== previousParentPermission ||
      (current !== "owner" &&
        visible === false &&
        previousParentVisibility !== false)
    ) {
      permission = current;
      previousParentPermission = current;
      confirmed = null;
      // A concurrent refresh owns its unexposed read and checks the two results
      // together before publishing. Avoid canceling that same fresh snapshot.
      if (!reading) roster.close();
      refreshRequired = true;
      status = current === null ? "denied" : "idle";
    }
    previousParentVisibility = visible;
    publish();
  });
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort();
    stopParent();
    input.lifetime.removeEventListener("abort", dispose);
    roster.dispose();
    confirmed = null;
    permission = null;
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

  function refresh(revision = 0): Promise<void> {
    try {
      active();
      const parsed = countSchema.safeParse(revision);
      if (!parsed.success) throw platformError("invalid_input");
      minimumRevision = Math.max(minimumRevision, parsed.data);
      if (confirmed && confirmed.scopeRevision < minimumRevision) {
        confirmed = null;
        refreshRequired = true;
        publish();
      }
    } catch (failure) {
      return Promise.reject(failure);
    }
    if (reading) return reading;
    if ([...pending.values()].some((entry) => entry.status === "saving"))
      return Promise.reject(platformError("retry_later"));
    const captured = epoch;
    const operation = Promise.resolve()
      .then(async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          active();
          if (captured !== epoch) throw platformError("cancelled");
          const before = input.budgets.getSnapshot();
          roster.close();
          const [parentRead, memberRead] = await Promise.allSettled([
            interruptible(input.budgets.refresh(), lifetime.signal),
            roster.refresh(minimumRevision),
          ]);
          active();
          if (captured !== epoch) throw platformError("cancelled");
          if (parentRead.status === "rejected") throw parentRead.reason;
          const parent = input.budgets.getSnapshot();
          if (parent.error) throw parent.error;
          if (
            before.refreshing ||
            parent.readGeneration <= before.readGeneration
          )
            continue;
          permission = parentPermission();
          if (memberRead.status === "rejected") {
            const parsed = platformErrorSchema.safeParse(memberRead.reason);
            if (
              parsed.success &&
              parsed.data.code === "denied" &&
              permission !== "owner"
            ) {
              clear();
              status = "denied";
              refreshRequired = false;
              refreshError = null;
              return;
            }
            if (
              parsed.success &&
              ["cancelled", "retry_later", "denied"].includes(parsed.data.code)
            )
              continue;
            throw memberRead.reason;
          }
          const current = memberRead.value;
          if (
            current.scopeRevision < minimumRevision ||
            current.members.find((member) => member.userId === context.userId)
              ?.role !== permission ||
            parent.details[budgetId]?.version !== current.budgetVersion ||
            parent.details[budgetId]?.shareDetailsVisibleToAll !==
              current.shareDetailsVisibleToAll
          )
            continue;
          confirmed = current;
          minimumRevision = Math.max(minimumRevision, current.scopeRevision);
          for (const entry of pending.values()) entry.optimistic = false;
          status = "ready";
          refreshRequired = false;
          refreshError = null;
          return;
        }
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
        if (
          ["denied", "unauthenticated", "membership_required"].includes(
            refreshError.code,
          )
        ) {
          permission = null;
          status = "denied";
        } else status = "error";
        throw refreshError;
      })
      .finally(() => {
        if (reading === operation) reading = undefined;
        if (!closed) publish();
      });
    reading = operation;
    clear();
    status = "loading";
    refreshRequired = true;
    refreshError = null;
    publish();
    return operation;
  }
  function retire(requestId: string) {
    pending.delete(requestId);
    try {
      input.journal.remove(requestId);
    } catch {
      cleanup.add(requestId);
      recoveryError = true;
    }
  }
  async function refreshAfterMutation() {
    // A read already in flight can predate the committed response.
    // Drain that read, then start a new bounded reconciliation.
    if (reading) await reading.catch(() => {});
    active();
    await refresh();
  }
  function dispatch(entry: Pending): Promise<BudgetMemberReceipt> {
    active();
    const command = entry.command,
      uncertain = entry.status === "uncertain";
    epoch = Symbol();
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation(
          "budget-member",
          budgetMemberSubject(command, context.userId),
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) =>
              input.data.mutateBudgetMember(context, command, { signal }),
          },
        );
      })
      .then(async (raw) => {
        active();
        if (!matchesBudgetMemberReceipt(command, raw, context.userId))
          throw platformError("transport_outcome_unknown");
        const receipt = budgetMemberReceiptSchema.parse(raw);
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
    if (budgetMemberSubject(command, context.userId) === context.userId)
      clear();
    error = null;
    publish();
    return operation;
  }
  function recoverBeforeWrite() {
    active();
    if (recover()) publish();
    active();
    if (recoveryError) {
      publish();
      throw platformError("retry_later");
    }
  }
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
    mutate(raw: unknown): Promise<BudgetMemberReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = budgetMemberCommandSchema.safeParse(raw);
        if (!parsed.success || parsed.data.budgetId !== budgetId)
          throw platformError("invalid_input");
        const command = Object.freeze(parsed.data),
          previous = pending.get(command.requestId);
        if (previous) {
          if (JSON.stringify(previous.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          return (
            previous.promise ??
            Promise.reject(platformError("transport_outcome_unknown"))
          );
        }
        if (
          command.command === "budget-member.leave"
            ? permission !== "view" && permission !== "edit"
            : permission !== "owner" || !confirmed
        )
          throw platformError("denied");
        if (
          selfPending() ||
          [...pending.values()].some(
            (entry) =>
              budgetMemberSubject(entry.command, context.userId) ===
              budgetMemberSubject(command, context.userId),
          )
        )
          throw platformError("retry_later");
        try {
          input.journal.put(command);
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
    retry(requestId: string): Promise<BudgetMemberReceipt> {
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
      const parsed = platformErrorSchema.safeParse(failure);
      refreshError = parsed.success
        ? parsed.data
        : platformError("retry_later");
      permission = parentPermission();
      status = ["denied", "unauthenticated", "membership_required"].includes(
        refreshError.code,
      )
        ? "denied"
        : "error";
      refreshRequired = true;
      publish();
    },
    dispose,
  };
}
export type BudgetMemberMutationSession = ReturnType<
  typeof createBudgetMemberMutationSession
>;
