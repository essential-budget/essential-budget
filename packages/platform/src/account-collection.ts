import {
  initialAccountRecords,
  applyAccountRead,
  applyAccountReceipt,
  revokeAccountRecords,
  optimisticAccountRows,
  accountMutationResource,
  accountCommandSchema,
  matchesAccountReceipt,
  type AccountListResult,
  type AccountMutationResult,
  type AccountPending,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { AccountMutationJournal } from "./account-journal.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";

type Pending = AccountPending & {
  promise?: Promise<AccountMutationResult>;
  optimistic?: boolean;
};

/** One financial budget and authenticated lifetime; journal identity survives uncertain delivery. */
export function createAccountCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listAccounts" | "mutateAccount">;
  initial: AccountListResult;
  journal: AccountMutationJournal;
}) {
  let confirmed = initialAccountRecords(input.initial);
  const budgetId = confirmed.budgetId;
  const controller = new AbortController();
  const pipeline = createMutationPipeline(controller.signal);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const pending = new Map<string, Pending>();
  const cleanup = new Set<string>();
  let reading: Promise<void> | undefined;
  let epoch = Symbol();
  let readGeneration = 0;
  let error: PlatformError | null = null;
  let recoveryError = false;
  let closed = false;
  function snapshot() {
    return Object.freeze({
      budgetId,
      permission: confirmed.permission,
      rows: optimisticAccountRows(
        confirmed,
        [...pending.values()].filter((value) => value.optimistic !== false),
      ),
      confirmed: confirmed.rows,
      // Convergence must follow a complete read, not the latest individual write.
      scopeRevision: confirmed.readRevision,
      latestRevision: confirmed.scopeRevision,
      readGeneration,
      refreshing: reading !== undefined,
      pending: Object.freeze(
        [...pending.values()].map((value) =>
          Object.freeze({
            requestId: value.command.requestId,
            resource: accountMutationResource(value.command),
            operation: value.command.command,
            status: value.status,
          }),
        ),
      ),
      error,
      recoveryError,
      closed,
    });
  }
  function recover() {
    try {
      for (const requestId of cleanup) {
        input.journal.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const raw of input.journal.read()) {
        const command = accountCommandSchema.parse(raw);
        if (command.budgetId !== budgetId) throw platformError("invalid_input");
        const known = pending.get(command.requestId);
        if (known && JSON.stringify(known.command) !== JSON.stringify(command))
          throw platformError("invalid_input");
        if (!known)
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
  }
  recover();
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function revoke() {
    confirmed = revokeAccountRecords(confirmed);
    for (const entry of pending.values()) entry.optimistic = false;
  }
  function dispose() {
    if (closed) return;
    closed = true;
    controller.abort();
    input.lifetime.removeEventListener("abort", dispose);
    pending.clear();
    cleanup.clear();
    revoke();
    reading = undefined;
    error = null;
    recoveryError = false;
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  function refresh(): Promise<void> {
    try {
      active();
    } catch (failure) {
      return Promise.reject(failure);
    }
    if (reading) return reading;
    if ([...pending.values()].some((value) => value.status === "saving"))
      return Promise.reject(platformError("retry_later"));
    const captured = epoch;
    const operation = Promise.resolve()
      .then(async () => {
        active();
        const result = await interruptible(
          input.data.listAccounts(
            input.context,
            { budgetId },
            { signal: controller.signal },
          ),
          controller.signal,
        );
        active();
        if (captured !== epoch) return;
        const next = applyAccountRead(confirmed, result);
        if (next === confirmed) return;
        confirmed = next;
        readGeneration += 1;
        for (const entry of pending.values()) entry.optimistic = false;
        error = null;
      })
      .catch((failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = parsed.success
          ? parsed.data
          : platformError("retry_later");
        if (
          safe.code === "denied" ||
          safe.code === "unauthenticated" ||
          safe.code === "membership_required"
        )
          revoke();
        if (captured === epoch) error = safe;
        throw safe;
      })
      .finally(() => {
        if (reading === operation) reading = undefined;
        if (!closed) publish();
      });
    reading = operation;
    error = null;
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
  function dispatch(entry: Pending): Promise<AccountMutationResult> {
    const command = entry.command;
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation(
          "account",
          accountMutationResource(command),
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) =>
              input.data.mutateAccount(input.context, command, { signal }),
          },
        );
      })
      .then((receipt) => {
        active();
        if (!matchesAccountReceipt(command, receipt))
          throw platformError("transport_outcome_unknown");
        confirmed = applyAccountReceipt(confirmed, receipt);
        retire(command.requestId);
        return receipt;
      })
      .catch((failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = parsed.success
          ? parsed.data
          : platformError("transport_outcome_unknown");
        if (safe.code === "transport_outcome_unknown")
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: entry.optimistic !== false,
          });
        else {
          retire(command.requestId);
          if (
            safe.code === "denied" ||
            safe.code === "unauthenticated" ||
            safe.code === "membership_required"
          )
            revoke();
        }
        throw safe;
      })
      .finally(() => {
        epoch = Symbol();
        if (!closed) publish();
      });
    pending.set(command.requestId, {
      ...entry,
      status: "saving",
      promise: operation,
    });
    epoch = Symbol();
    publish();
    return operation;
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
    settled() {
      const writes = [...pending.values()].flatMap((value) =>
        value.promise ? [value.promise] : [],
      );
      return Promise.allSettled([
        ...(reading ? [reading] : []),
        ...writes,
      ]).then(() => {});
    },
    recover() {
      active();
      recover();
      publish();
    },
    mutate(raw: unknown): Promise<AccountMutationResult> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const parsed = accountCommandSchema.safeParse(raw);
        if (!parsed.success || parsed.data.budgetId !== budgetId)
          throw platformError("invalid_input");
        const command = parsed.data;
        const known = pending.get(command.requestId);
        if (known) {
          if (JSON.stringify(known.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          if (known.promise) return known.promise;
          throw platformError("transport_outcome_unknown");
        }
        if (confirmed.permission !== "owner" && confirmed.permission !== "edit")
          throw platformError("denied");
        if (
          [...pending.values()].some(
            (value) =>
              accountMutationResource(value.command) ===
              accountMutationResource(command),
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
        return dispatch({ command, status: "saving" });
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestId: string): Promise<AccountMutationResult> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const entry = pending.get(requestId);
        if (!entry) throw platformError("invalid_input");
        return entry.promise ?? dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    dispose,
  };
}
export type AccountCollection = ReturnType<typeof createAccountCollection>;
