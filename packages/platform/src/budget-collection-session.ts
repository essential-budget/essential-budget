import type { ReadBatches } from "./read-batches.js";
import { interruptible } from "./async-request.js";
import {
  budgetEntryNeedsReload,
  type BudgetEntry,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { BudgetEntrySession } from "./budget-entry-session.js";
import {
  createCollectionConvergence,
  type CollectionConvergence,
} from "./collection-convergence.js";
import type { DataAdapter } from "./data-adapter.js";
import type { SubscriptionCapability } from "./capability-contracts.js";

interface FinancialCollection {
  getSnapshot(): Readonly<{
    permission: BudgetEntry["permission"] | null;
    closed: boolean;
    error: PlatformError | null;
    pending: readonly Readonly<{ status: "saving" | "uncertain" }>[];
    scopeRevision: number;
  }>;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  settled(): Promise<void>;
  dispose(): void;
}
type Active<Collection extends FinancialCollection> = {
  entry: BudgetEntry;
  controller: AbortController;
  collection: Collection;
  convergence?: CollectionConvergence;
  stop: () => void;
  reading?: Promise<unknown>;
};
export interface BudgetCollectionSessionOptions {
  context: SessionContext;
  lifetime: AbortSignal;
  entry: BudgetEntrySession;
  data: Pick<DataAdapter, "readChanges">;
  subscriptions?: SubscriptionCapability;
  foreground?(listener: () => void): () => void;
  invalidated?(error: PlatformError): void;
  readBatches?: ReadBatches;
}
/** Own a financial collection beyond page mount, following budget and session lifetime. */
export function createBudgetCollectionSession<
  Collection extends FinancialCollection,
>(
  input: BudgetCollectionSessionOptions & {
    createCollection(entry: BudgetEntry, lifetime: AbortSignal): Collection;
  },
) {
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const resets = new Map<string, number | null>();
  let active: Active<Collection> | undefined;
  let closed = false;
  let draining = Promise.resolve();
  let stopEntry = () => {};
  function snapshot() {
    return Object.freeze({
      budgetId: active?.entry.budgetId ?? null,
      collection: active?.collection ?? null,
      convergence: active?.convergence ?? null,
      closed,
    });
  }
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function clear() {
    const previous = active;
    active = undefined;
    if (!previous) return;
    draining = Promise.allSettled([
      draining,
      previous.collection.settled(),
      ...(previous.reading ? [previous.reading] : []),
    ]).then(() => {});
    previous.stop();
    previous.controller.abort();
    previous.convergence?.dispose();
    previous.collection.dispose();
  }
  function update() {
    if (closed) return;
    const current = input.entry.getSnapshot();
    if (current.status !== "ready" || current.entry === null) {
      clear();
      publish();
      if (
        current.status === "denied" &&
        current.error &&
        (current.error.code === "unauthenticated" ||
          current.error.code === "membership_required")
      )
        input.invalidated?.(current.error);
      return;
    }
    const entry = current.entry;
    if (active?.entry === entry) return;
    clear();
    const controller = new AbortController();
    try {
      const created = input.createCollection(entry, controller.signal);
      const batches = input.readBatches;
      let refreshing: Promise<void> | undefined;
      const collection: Collection = batches
        ? {
            ...created,
            refresh() {
              if (refreshing) return refreshing;
              const operation = batches
                .run(created.refresh, controller.signal, {
                  interruptRunning: false,
                })
                .finally(() => {
                  if (refreshing === operation) refreshing = undefined;
                });
              refreshing = operation;
              return operation;
            },
            settled: () =>
              Promise.allSettled([
                created.settled(),
                ...(refreshing ? [refreshing] : []),
              ]).then(() => {}),
          }
        : created;
      if (closed || input.entry.getSnapshot().entry !== entry) {
        controller.abort();
        collection.dispose();
        return;
      }
      const owner: Active<Collection> = {
        entry,
        controller,
        collection,
        stop: () => {},
      };
      active = owner;
      let saving = false;
      owner.stop = collection.subscribe(() => {
        if (closed || active !== owner) return;
        const next = collection.getSnapshot();
        if (!next.closed && next.permission === null) {
          input.entry.invalidate(next.error ?? platformError("denied"));
          return;
        }
        const wasSaving = saving;
        saving = next.pending.some((pending) => pending.status === "saving");
        if (wasSaving && !saving) owner.convergence?.retry();
      });
      // Collection reads can pass a change that the cursor has not reported yet,
      // so the next cursor read starts from the last one.
      let cursorRevision = entry.scopeRevision;
      owner.convergence = createCollectionConvergence({
        context: input.context,
        lifetime: controller.signal,
        scope: { kind: "budget", id: entry.budgetId },
        revision: cursorRevision,
        subscriptions: input.subscriptions ?? {
          async subscribe() {
            throw platformError("capability_unavailable");
          },
        },
        refresh: async () => {
          const readCursor = () =>
            input.data.readChanges(
              input.context,
              {
                scope: { kind: "budget", id: entry.budgetId },
                afterRevision: cursorRevision,
              },
              { signal: controller.signal },
            );
          const reading = interruptible(
            batches ? batches.run(readCursor, controller.signal) : readCursor(),
            controller.signal,
          );
          owner.reading = reading;
          const cursor = await reading.finally(() => {
            if (owner.reading === reading) delete owner.reading;
          });
          if (closed || active !== owner) throw platformError("cancelled");
          if (budgetEntryNeedsReload(cursor)) {
            const resetRevision =
              cursor.state === "resync" ? null : cursor.scopeRevision;
            if (
              resets.has(entry.budgetId) &&
              resets.get(entry.budgetId) === resetRevision
            )
              input.entry.invalidate(platformError("retry_later"));
            else {
              resets.set(entry.budgetId, resetRevision);
              void input.entry.refresh().catch(() => {});
            }
            throw platformError("cancelled");
          }
          // Release the cursor batch before joining the collection's shared read.
          // Manual refresh and convergence use the same coalesced admission.
          if (saving) return cursorRevision;
          await collection.refresh();
          if (closed || active !== owner) throw platformError("cancelled");
          // A shared read can also be older than the cursor; advance only to both.
          cursorRevision = Math.min(
            cursor.scopeRevision,
            collection.getSnapshot().scopeRevision,
          );
          return cursorRevision;
        },
        invalidated: (error) => {
          if (!closed && active === owner) input.entry.invalidate(error);
        },
        ...(input.foreground ? { foreground: input.foreground } : {}),
      });
      if (closed || active !== owner) owner.convergence.dispose();
      else publish();
    } catch (failure) {
      controller.abort();
      if (active?.controller === controller) clear();
      if (closed || input.entry.getSnapshot().entry !== entry) return;
      const parsed = platformErrorSchema.safeParse(failure);
      input.entry.invalidate(
        parsed.success ? parsed.data : platformError("retry_later"),
      );
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    stopEntry();
    input.lifetime.removeEventListener("abort", dispose);
    clear();
    resets.clear();
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  stopEntry = input.entry.subscribe(update);
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  else update();
  return {
    getSnapshot: () => state,
    settled: () => draining,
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
