import {
  advanceReconciliation,
  initialReconciliation,
  queueReconciliation,
  type ResourceScope,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type {
  SubscriptionCapability,
  ChangeSubscription,
} from "./capability-contracts.js";
import { interruptible } from "./async-request.js";

/** Realtime accelerates scoped reads. A periodic read also repairs silent event loss. */
export function createCollectionConvergence(input: {
  context: SessionContext;
  scope: ResourceScope;
  revision: number;
  lifetime: AbortSignal;
  subscriptions: SubscriptionCapability;
  refresh(signal: AbortSignal): Promise<number>;
  invalidated(error: PlatformError): void;
  foreground?(listener: () => void): () => void;
}) {
  const lifetime = new AbortController();
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  let queue = initialReconciliation(input.scope, input.revision);
  let connection: "connecting" | "connected" | "unavailable" = "connecting";
  let error: PlatformError | null = null;
  let closed = false;
  let reading = false;
  let requested = false;
  let readAttempts = 0;
  let joinAttempts = 0;
  let joining: AbortController | undefined;
  let subscription: ChangeSubscription | undefined;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let joinTimer: ReturnType<typeof setTimeout> | undefined;
  let stopForeground = () => {};
  let state = snapshot();
  function snapshot() {
    return Object.freeze({
      connection,
      error,
      revision: queue.appliedRevision,
    });
  }
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function failure(value: unknown) {
    const parsed = platformErrorSchema.safeParse(value);
    const safe = parsed.success ? parsed.data : platformError("retry_later");
    if (
      ["unauthenticated", "membership_required", "denied"].includes(safe.code)
    ) {
      dispose();
      input.invalidated(safe);
    }
    return safe;
  }
  function scheduleRead(delay = 100) {
    if (closed || reading || readTimer !== undefined) return;
    readTimer = setTimeout(() => {
      readTimer = undefined;
      void read();
    }, delay);
  }
  function request() {
    if (closed) return;
    requested = true;
    readAttempts = 0;
    scheduleRead();
  }
  async function read() {
    if (closed || reading) return;
    reading = true;
    requested = false;
    try {
      const revision = await interruptible(
        input.refresh(lifetime.signal),
        lifetime.signal,
      );
      if (closed) return;
      queue = advanceReconciliation(queue, revision);
      if (connection === "connected") error = null;
      // A read racing a write or a later event may not yet include the queued revision.
      if (queue.changes.length || queue.full) readAttempts += 1;
      else readAttempts = 0;
    } catch (value) {
      if (closed) return;
      error = failure(value);
      readAttempts += 1;
    } finally {
      reading = false;
      if (!closed) {
        publish();
        if (requested) scheduleRead();
        else if (readAttempts > 0 && readAttempts <= 3)
          scheduleRead([1000, 3000, 10000][readAttempts - 1]);
      }
    }
  }
  function stopSubscription() {
    const previous = joining;
    joining = undefined;
    previous?.abort();
    const admitted = subscription;
    subscription = undefined;
    void admitted?.dispose().catch(() => {});
  }
  function join() {
    if (closed || joining || subscription || joinAttempts >= 3) return;
    joinAttempts += 1;
    const attempt = new AbortController();
    joining = attempt;
    connection = "connecting";
    publish();
    const rejected = (value: unknown) => {
      if (closed || joining !== attempt) return;
      stopSubscription();
      error = failure(value);
      if (closed) return;
      connection = "unavailable";
      publish();
      if (joinAttempts < 3) {
        joinTimer = setTimeout(
          () => {
            joinTimer = undefined;
            join();
          },
          joinAttempts === 1 ? 1000 : 3000,
        );
      }
    };
    void input.subscriptions
      .subscribe(
        input.context,
        {
          scope: input.scope,
          afterRevision: queue.appliedRevision,
        },
        {
          change(envelope) {
            if (closed || joining !== attempt) return;
            const next = queueReconciliation(queue, envelope);
            if (next !== queue) {
              queue = next;
              if (queue.changes.length || queue.full) request();
            }
          },
          reconcile() {
            if (closed || joining !== attempt) return;
            request();
          },
          error: rejected,
        },
        { signal: attempt.signal },
      )
      .then((admitted) => {
        if (closed || joining !== attempt) {
          void admitted.dispose().catch(() => {});
          return;
        }
        subscription = admitted;
        connection = "connected";
        error = null;
        publish();
      }, rejected);
  }
  const periodic = setInterval(request, 30000);
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort();
    input.lifetime.removeEventListener("abort", dispose);
    clearInterval(periodic);
    clearTimeout(readTimer);
    clearTimeout(joinTimer);
    stopForeground();
    stopSubscription();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  function retry() {
    if (closed) return;
    if (!subscription) {
      clearTimeout(joinTimer);
      joinTimer = undefined;
      joinAttempts = 0;
      join();
    }
    request();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
  else {
    stopForeground = input.foreground?.(retry) ?? (() => {});
    join();
    request();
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
    retry,
    dispose,
  };
}
export type CollectionConvergence = ReturnType<
  typeof createCollectionConvergence
>;
