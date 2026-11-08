import { platformError } from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import {
  mutationFailure,
  mutationResourceKey,
  nextMutationPending,
} from "./mutation-policy.js";

export interface MutationOptions<T, Optimistic = unknown> {
  operation: string;
  optimisticUpdate(): Optimistic;
  validate?: (value: Optimistic) => boolean;
  apiCall(options: { signal: AbortSignal }): Promise<T>;
  rollback(): void;
  onSettled?: () => void;
  signal?: AbortSignal;
}

/** One instance belongs to one established instance/user generation. */
export function createMutationPipeline(lifetime: AbortSignal) {
  const tails = new Map<string, Promise<void>>();
  const latest = new Map<string, symbol>();
  const counts = new Map<string, number>();
  let pendingCount = 0;
  return {
    async executeMutation<T, Optimistic = unknown>(
      entityType: string,
      entityKey: string,
      options: MutationOptions<T, Optimistic>,
    ): Promise<T> {
      const controller = new AbortController();
      const signals = [lifetime, ...(options.signal ? [options.signal] : [])];
      const abort = () => controller.abort();
      let key: string | undefined;
      let version: symbol | undefined;
      let registered = false;
      let optimistic = false;
      let started = false;
      let tail: Promise<void> | undefined;
      let deny: (error: unknown) => void = () => {};
      try {
        key = mutationResourceKey(entityType, entityKey);
        for (const signal of signals) {
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) abort();
        }
        if (controller.signal.aborted) throw platformError("cancelled");
        pendingCount = nextMutationPending(pendingCount);
        registered = true;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        version = Symbol(options.operation);
        latest.set(key, version);
        let approve: () => void = () => {};
        const admission = new Promise<void>((resolve, reject) => {
          approve = resolve;
          deny = reject;
        });
        // Observe an early validation rejection while an older API call still runs.
        void admission.catch(() => {});
        const previous = tails.get(key) ?? Promise.resolve();
        const execution = previous
          .then(() => admission)
          .then(() => {
            if (controller.signal.aborted) throw platformError("cancelled");
            started = true;
            return options.apiCall({ signal: controller.signal });
          });
        tail = execution.then(
          () => {},
          () => {},
        );
        tails.set(key, tail);
        const queuedKey = key;
        const queuedTail = tail;
        void tail.then(() => {
          if (tails.get(queuedKey) === queuedTail) tails.delete(queuedKey);
        });
        // Install the queue slot before notifying optimistic consumers, including
        // consumers that submit another mutation synchronously during notification.
        optimistic = true;
        const value = options.optimisticUpdate();
        if (options.validate && !options.validate(value))
          throw platformError("invalid_input");
        approve();
        return await interruptible(execution, controller.signal);
      } catch (error) {
        const failure = mutationFailure(
          error,
          started,
          controller.signal.aborted,
        );
        deny(failure);
        if (
          optimistic &&
          key &&
          latest.get(key) === version &&
          failure.code !== "transport_outcome_unknown" &&
          !lifetime.aborted
        ) {
          try {
            options.rollback();
          } catch {
            /* Cleanup cannot replace the original failure. */
          }
        }
        throw failure;
      } finally {
        controller.abort();
        for (const signal of signals)
          signal.removeEventListener("abort", abort);
        if (registered && key) {
          pendingCount -= 1;
          const remaining = (counts.get(key) ?? 1) - 1;
          if (remaining) counts.set(key, remaining);
          else {
            counts.delete(key);
            latest.delete(key);
          }
        }
        try {
          options.onSettled?.();
        } catch {
          /* Settled observers cannot turn committed success into failure. */
        }
      }
    },
    isPending(entityType: string, entityKey: string): boolean {
      return counts.has(mutationResourceKey(entityType, entityKey));
    },
    getPendingCount: () => pendingCount,
  };
}
export type MutationPipeline = ReturnType<typeof createMutationPipeline>;
