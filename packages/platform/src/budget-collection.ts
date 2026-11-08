import {
  applyBudgetRead,
  applyBudgetReceipt,
  initialBudgetRecords,
  optimisticBudgetRows,
  budgetMutationResource,
  budgetCommandSchema,
  budgetListResultSchema,
  matchesBudgetReceipt,
  type BudgetMutationResult,
  type BudgetPending,
  type BudgetSummary,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";

import type { BudgetMutationJournal } from "./budget-journal.js";

type Pending = BudgetPending & {
  promise?: Promise<BudgetMutationResult>;
  optimistic?: boolean;
};
export function createBudgetCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listBudgets" | "mutateBudget">;
  initial: readonly BudgetSummary[];
  scopeRevision: number;
  journal?: BudgetMutationJournal;
}) {
  const controller = new AbortController();
  const pipeline = createMutationPipeline(controller.signal);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const pending = new Map<string, Pending>();
  let confirmed = initialBudgetRecords(input.initial);
  let revision = input.scopeRevision;
  let readGeneration = 0;
  let epoch = Symbol();
  let reading: Promise<void> | undefined;
  let error: PlatformError | null = null;
  let closed = false;
  let recoveryError = false;
  const cleanup = new Set<string>();
  function snapshot() {
    return Object.freeze({
      rows: optimisticBudgetRows(
        confirmed,
        [...pending.values()].filter((value) => value.optimistic !== false),
      ),
      details: confirmed.details,
      pending: Object.freeze(
        [...pending.values()].map((value) =>
          Object.freeze({
            requestId: value.command.requestId,
            resource: budgetMutationResource(value.command),
            operation: value.command.command,
            status: value.status,
          }),
        ),
      ),
      scopeRevision: revision,
      readGeneration,
      refreshing: reading !== undefined,
      error,
      recoveryError,
    });
  }
  function recover() {
    try {
      for (const requestId of cleanup) {
        input.journal?.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const command of input.journal?.read() ?? []) {
        if (!pending.has(command.requestId))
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
  function dispose() {
    if (closed) return;
    closed = true;
    controller.abort();
    input.lifetime.removeEventListener("abort", dispose);
    pending.clear();
    confirmed = initialBudgetRecords([]);
    reading = undefined;
    error = null;
    recoveryError = false;
    cleanup.clear();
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
    } catch (error) {
      return Promise.reject(error);
    }
    if (reading) return reading;
    if ([...pending.values()].some((value) => value.status === "saving"))
      return Promise.reject(platformError("retry_later"));
    const captured = epoch;
    const operation = Promise.resolve()
      .then(async () => {
        active();
        const raw = await interruptible(
          input.data.listBudgets(input.context, { signal: controller.signal }),
          controller.signal,
        );
        active();
        const result = budgetListResultSchema.parse(raw);
        if (
          captured !== epoch ||
          [...pending.values()].some((value) => value.status === "saving") ||
          result.scopeRevision < revision
        )
          return;
        confirmed = applyBudgetRead(confirmed, result);
        revision = result.scopeRevision;
        readGeneration += 1;
        // A read may remove revoked rows while the original write remains uncertain.
        // Only a matching committed receipt can retire its recovery journal entry.
        for (const entry of pending.values()) entry.optimistic = false;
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

  function refreshIncompleteDetails() {
    // A read started before the write is fenced out. Wait for it to finish before
    // requesting the missing current details, rather than reusing that stale read.
    void (reading ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        if (!closed && confirmed.rows.some((row) => !confirmed.details[row.id]))
          return refresh();
      })
      .catch(() => {});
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
  function dispatch(entry: Pending): Promise<BudgetMutationResult> {
    const command = entry.command;
    const resource = budgetMutationResource(command);
    let refreshDetails = false;
    // Defer the pipeline until the promise is installed; subscribers can reenter.
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation("budget", resource, {
          operation: command.command,
          optimisticUpdate: () => {},
          rollback: () => {}, // Remove only this operation's layer after a definite rejection.
          apiCall: ({ signal }) =>
            input.data.mutateBudget(input.context, command, { signal }),
        });
      })
      .then((receipt) => {
        active();
        if (!matchesBudgetReceipt(command, receipt))
          throw platformError("transport_outcome_unknown");
        confirmed = applyBudgetReceipt(confirmed, receipt);
        retire(command.requestId);
        refreshDetails = receipt.entities.some(
          ({ entity }) => !("sharingMode" in entity),
        );
        return receipt;
      })
      .catch((failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = parsed.success
          ? parsed.data
          : platformError("transport_outcome_unknown");
        if (safe.code === "transport_outcome_unknown") {
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: entry.optimistic !== false,
          });
        } else retire(command.requestId);
        throw safe;
      })
      .finally(() => {
        epoch = Symbol();
        if (!closed) {
          publish();
          if (refreshDetails) refreshIncompleteDetails();
        }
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
    recover() {
      active();
      recover();
      publish();
    },
    mutate(raw: unknown): Promise<BudgetMutationResult> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const parsed = budgetCommandSchema.safeParse(raw);
        if (!parsed.success) throw platformError("invalid_input");
        const command = parsed.data;
        const existing = pending.get(command.requestId);
        if (existing) {
          if (JSON.stringify(existing.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          if (existing.promise) return existing.promise;
          throw platformError("transport_outcome_unknown");
        }
        const resource = budgetMutationResource(command);
        if (
          [...pending.values()].some(
            (value) => budgetMutationResource(value.command) === resource,
          )
        )
          throw platformError("retry_later");
        try {
          input.journal?.put(command);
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
    retry(requestId: string): Promise<BudgetMutationResult> {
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
export type BudgetCollection = ReturnType<typeof createBudgetCollection>;
