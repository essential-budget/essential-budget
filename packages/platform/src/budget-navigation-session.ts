import type { SessionContext } from "@essential-budget/core";
import {
  budgetNavigationCommandSchema,
  type BudgetNavigationReceipt,
} from "@essential-budget/core/budget-navigation";
import {
  applyBudgetNavigationRead,
  applyBudgetNavigationReceipt,
  optimisticBudgetNavigation,
  type BudgetNavigationPending,
  type BudgetNavigationState,
} from "@essential-budget/core/budget-navigation-state";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { BudgetNavigationJournal } from "./budget-navigation-journal.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";

type Pending = BudgetNavigationPending & {
  promise?: Promise<BudgetNavigationReceipt>;
};

/** One current-user navigation lifetime; a read cannot retire an uncertain write. */
export function createBudgetNavigationSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readBudgetNavigation" | "mutateBudgetNavigation">;
  journal?: BudgetNavigationJournal;
}) {
  const lifetime = new AbortController();
  const pipeline = createMutationPipeline(lifetime.signal);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const pending = new Map<string, Pending>();
  const cleanup = new Set<string>();
  let confirmed: BudgetNavigationState | null = null;
  let reading: Promise<void> | undefined;
  let epoch = Symbol();
  let error: PlatformError | null = null;
  let recoveryError = false;
  let closed = false;

  function recover() {
    try {
      for (const requestId of cleanup) {
        input.journal?.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const command of input.journal?.read() ?? []) {
        const parsed = budgetNavigationCommandSchema.parse(command);
        if (!pending.has(parsed.requestId))
          pending.set(parsed.requestId, {
            command: parsed,
            status: "uncertain",
            optimistic: false,
          });
      }
      recoveryError = false;
    } catch {
      recoveryError = true;
    }
  }
  function snapshot() {
    return Object.freeze({
      navigation: optimisticBudgetNavigation(confirmed, [...pending.values()]),
      confirmed,
      pending: Object.freeze(
        [...pending.values()].map(({ command, status }) =>
          Object.freeze({
            requestId: command.requestId,
            operation: command.command,
            status,
          }),
        ),
      ),
      refreshing: reading !== undefined,
      recoveryError,
      error,
      closed,
    });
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
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort();
    input.lifetime.removeEventListener("abort", dispose);
    confirmed = null;
    pending.clear();
    reading = undefined;
    error = null;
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
    if ([...pending.values()].some((entry) => entry.status === "saving"))
      return Promise.reject(platformError("retry_later"));
    const captured = epoch;
    const operation = Promise.resolve()
      .then(async () => {
        active();
        const result = await interruptible(
          input.data.readBudgetNavigation(input.context, {
            signal: lifetime.signal,
          }),
          lifetime.signal,
        );
        active();
        if (captured !== epoch) return;
        confirmed = applyBudgetNavigationRead(confirmed, result);
        for (const [requestId, entry] of pending)
          pending.set(requestId, { ...entry, optimistic: false });
        error = null;
      })
      .catch((failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = parsed.success
          ? parsed.data
          : platformError("retry_later");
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
      input.journal?.remove(requestId);
    } catch {
      cleanup.add(requestId);
      recoveryError = true;
    }
  }
  function dispatch(entry: Pending): Promise<BudgetNavigationReceipt> {
    const command = entry.command;
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation(
          "budget-navigation",
          input.context.userId,
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) =>
              input.data.mutateBudgetNavigation(input.context, command, {
                signal,
              }),
          },
        );
      })
      .then((receipt) => {
        active();
        confirmed = applyBudgetNavigationReceipt(confirmed, command, receipt);
        retire(command.requestId);
        error = null;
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
            optimistic: entry.optimistic,
          });
        else retire(command.requestId);
        error = safe;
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
    error = null;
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
    recover() {
      active();
      recover();
      publish();
    },
    mutate(raw: unknown): Promise<BudgetNavigationReceipt> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const parsed = budgetNavigationCommandSchema.safeParse(raw);
        if (!parsed.success) throw platformError("invalid_input");
        const command = parsed.data;
        const previous = pending.get(command.requestId);
        if (previous) {
          if (JSON.stringify(previous.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          if (previous.promise) return previous.promise;
          throw platformError("transport_outcome_unknown");
        }
        if (pending.size) throw platformError("retry_later");
        try {
          input.journal?.put(command);
        } catch {
          recoveryError = true;
          publish();
          throw platformError("retry_later");
        }
        return dispatch({ command, status: "saving", optimistic: true });
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestId: string): Promise<BudgetNavigationReceipt> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const entry = pending.get(requestId);
        if (!entry) throw platformError("invalid_input");
        if (entry.promise) return entry.promise;
        if ([...pending.values()].some((value) => value.status === "saving"))
          throw platformError("retry_later");
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    dispose,
  };
}
export type BudgetNavigationSession = ReturnType<
  typeof createBudgetNavigationSession
>;
