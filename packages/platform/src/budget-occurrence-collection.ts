import {
  initialBudgetOccurrenceRecords,
  applyBudgetOccurrenceRead,
  revokeBudgetOccurrenceRecords,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { DataAdapter } from "./data-adapter.js";

/** Retain only complete reads for one authorized budget lifetime. */
export function createBudgetOccurrenceCollection(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  initial: unknown;
  data: Pick<DataAdapter, "readBudgetOccurrences">;
}) {
  let confirmed = initialBudgetOccurrenceRecords(input.initial);
  const controller = new AbortController();
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const pending = Object.freeze([]);
  let reading: Promise<void> | undefined;
  let error: PlatformError | null = null;
  let closed = false;
  function snapshot() {
    return Object.freeze({
      ...confirmed,
      status: closed
        ? ("closed" as const)
        : confirmed.permission === null
          ? ("denied" as const)
          : error
            ? ("error" as const)
            : confirmed.data
              ? ("ready" as const)
              : ("loading" as const),
      refreshing: !closed && reading !== undefined,
      pending,
      error,
      closed,
    });
  }
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed) throw platformError("cancelled");
    if (confirmed.permission === null) throw error ?? platformError("denied");
  }
  function refresh(): Promise<void> {
    try {
      active();
    } catch (failure) {
      return Promise.reject(failure);
    }
    if (reading) return reading;
    const operation = Promise.resolve()
      .then(async () => {
        active();
        const result = await interruptible(
          input.data.readBudgetOccurrences(
            input.context,
            { budgetId: confirmed.budgetId },
            { signal: controller.signal },
          ),
          controller.signal,
        );
        active();
        confirmed = applyBudgetOccurrenceRead(confirmed, result);
        error = null;
      })
      .catch((failure: unknown) => {
        if (closed) throw platformError("cancelled");
        const parsed = platformErrorSchema.safeParse(failure);
        error = parsed.success ? parsed.data : platformError("retry_later");
        if (
          ["denied", "unauthenticated", "membership_required"].includes(
            error.code,
          )
        )
          confirmed = revokeBudgetOccurrenceRecords(confirmed);
        throw error;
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
  function dispose() {
    if (closed) return;
    closed = true;
    controller.abort();
    input.lifetime.removeEventListener("abort", dispose);
    confirmed = revokeBudgetOccurrenceRecords(confirmed);
    error = null;
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  return {
    getSnapshot: () => state,
    refresh,
    settled: () => Promise.allSettled(reading ? [reading] : []).then(() => {}),
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    dispose,
  };
}
export type BudgetOccurrenceCollection = ReturnType<
  typeof createBudgetOccurrenceCollection
>;
