import type { ReadBatches } from "./read-batches.js";
import {
  combineBudgetContents,
  type BudgetEntry,
  type SessionContext,
} from "@essential-budget/core";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import { interruptible } from "./async-request.js";

type EntryState = Readonly<{
  status: "idle" | "loading" | "ready" | "denied" | "error" | "closed";
  budgetId: string | null;
  entry: BudgetEntry | null;
  error: PlatformError | null;
}>;
type Opening = {
  budgetId: string;
  controller: AbortController;
  promise: Promise<BudgetEntry>;
};

/** Own one active budget opening for one instance/person lifetime. */
export function createBudgetEntrySession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "listAccounts" | "listCategories" | "listFlows">;
  beforeRead?(): Promise<void>;
  readBatches?: ReadBatches;
}) {
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: EntryState = Object.freeze({
    status: "idle",
    budgetId: null,
    entry: null,
    error: null,
  });
  let opening: Opening | undefined;
  let closed = false;
  const publish = (next: EntryState) => {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  };
  const current = (operation: Opening) =>
    !closed && opening === operation && !operation.controller.signal.aborted;
  async function load(operation: Opening): Promise<BudgetEntry> {
    try {
      if (!current(operation)) throw platformError("cancelled");
      if (input.beforeRead)
        await interruptible(input.beforeRead(), operation.controller.signal);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!current(operation)) throw platformError("cancelled");
        const request = { budgetId: operation.budgetId },
          options = { signal: operation.controller.signal };
        const [accounts, categories, flows] = await interruptible(
          Promise.all([
            input.data.listAccounts(input.context, request, options),
            input.data.listCategories(input.context, request, options),
            input.data.listFlows(input.context, request, options),
          ]),
          options.signal,
        );
        if (!current(operation)) throw platformError("cancelled");
        const entry = combineBudgetContents(
          operation.budgetId,
          accounts,
          categories,
          flows,
        );
        if (entry) {
          publish({
            status: "ready",
            budgetId: operation.budgetId,
            entry,
            error: null,
          });
          if (!current(operation)) throw platformError("cancelled");
          return entry;
        }
      }
      throw platformError("retry_later");
    } catch (failure) {
      if (!current(operation)) throw platformError("cancelled");
      const parsed = platformErrorSchema.safeParse(failure);
      const error = parsed.success ? parsed.data : platformError("retry_later");
      operation.controller.abort();
      publish({
        status: ["denied", "unauthenticated", "membership_required"].includes(
          error.code,
        )
          ? "denied"
          : "error",
        budgetId: operation.budgetId,
        entry: null,
        error,
      });
      throw error;
    } finally {
      if (opening === operation) opening = undefined;
    }
  }
  function open(value: unknown): Promise<BudgetEntry> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    if (opening?.budgetId === parsed.data && !opening.controller.signal.aborted)
      return opening.promise;
    const previous = opening;
    previous?.controller.abort();
    let resolve!: (entry: BudgetEntry) => void,
      reject!: (error: unknown) => void;
    const promise = new Promise<BudgetEntry>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const operation = {
      budgetId: parsed.data,
      controller: new AbortController(),
      promise,
    };
    opening = operation;
    publish({
      status: "loading",
      budgetId: operation.budgetId,
      entry: null,
      error: null,
    });
    // Aborted adapter reads must release their shared slots before replacement work.
    const start = async () => {
      if (previous) await previous.promise.catch(() => {});
      return input.readBatches
        ? input.readBatches.run(
            () => load(operation),
            operation.controller.signal,
          )
        : load(operation);
    };
    void start().then(resolve, reject);
    return promise;
  }
  function close() {
    if (closed) return;
    opening?.controller.abort();
    // Keep the canceled opening until cleanup so an immediate reopen can await it.
    publish({ status: "idle", budgetId: null, entry: null, error: null });
  }
  function invalidate(value: unknown) {
    if (closed || state.budgetId === null) return;
    const parsed = platformErrorSchema.safeParse(value);
    const error = parsed.success ? parsed.data : platformError("retry_later");
    opening?.controller.abort();
    publish({
      status: ["denied", "unauthenticated", "membership_required"].includes(
        error.code,
      )
        ? "denied"
        : "error",
      budgetId: state.budgetId,
      entry: null,
      error,
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    opening?.controller.abort();
    opening = undefined;
    input.lifetime.removeEventListener("abort", dispose);
    publish({ status: "closed", budgetId: null, entry: null, error: null });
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
    open,
    refresh: () => open(state.budgetId),
    close,
    invalidate,
    dispose,
  };
}
export type BudgetEntrySession = ReturnType<typeof createBudgetEntrySession>;
