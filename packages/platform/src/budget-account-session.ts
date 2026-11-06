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
import {
  createAccountCollection,
  type AccountCollection,
} from "./account-collection.js";
import type { AccountMutationJournal } from "./account-journal.js";
import type { BudgetEntrySession } from "./budget-entry-session.js";
import {
  createCollectionConvergence,
  type CollectionConvergence,
} from "./collection-convergence.js";
import type { DataAdapter } from "./data-adapter.js";
import type { SubscriptionCapability } from "./capability-contracts.js";

type Active = {
  entry: BudgetEntry;
  controller: AbortController;
  collection: AccountCollection;
  convergence?: CollectionConvergence;
  stop: () => void;
  reading?: Promise<unknown>;
};
/** Own financial accounts beyond page mount, following the active budget and session. */
export function createBudgetAccountSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  entry: BudgetEntrySession;
  data: Pick<DataAdapter, "listAccounts" | "mutateAccount" | "readChanges">;
  journal?(budgetId: string): AccountMutationJournal;
  subscriptions?: SubscriptionCapability;
  foreground?(listener: () => void): () => void;
  invalidated?(error: PlatformError): void;
}) {
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const resets = new Map<string, number | null>();
  let active: Active | undefined;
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
      const collection = createAccountCollection({
        context: input.context,
        lifetime: controller.signal,
        data: input.data,
        initial: {
          budgetId: entry.budgetId,
          permission: entry.permission,
          scopeRevision: entry.scopeRevision,
          items: [...entry.accounts],
        },
        journal: input.journal?.(entry.budgetId) ?? {
          read() {
            throw platformError("capability_unavailable");
          },
          put() {
            throw platformError("capability_unavailable");
          },
          remove() {
            throw platformError("capability_unavailable");
          },
        },
      });
      if (closed || input.entry.getSnapshot().entry !== entry) {
        controller.abort();
        collection.dispose();
        return;
      }
      const owner: Active = { entry, controller, collection, stop: () => {} };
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
      owner.convergence = createCollectionConvergence({
        context: input.context,
        lifetime: controller.signal,
        scope: { kind: "budget", id: entry.budgetId },
        revision: entry.scopeRevision,
        subscriptions: input.subscriptions ?? {
          async subscribe() {
            throw platformError("capability_unavailable");
          },
        },
        refresh: async () => {
          const reading = interruptible(
            input.data.readChanges(
              input.context,
              {
                scope: { kind: "budget", id: entry.budgetId },
                afterRevision: collection.getSnapshot().scopeRevision,
              },
              { signal: controller.signal },
            ),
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
          await collection.refresh();
          if (closed || active !== owner) throw platformError("cancelled");
          return collection.getSnapshot().scopeRevision;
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
export type BudgetAccountSession = ReturnType<
  typeof createBudgetAccountSession
>;
