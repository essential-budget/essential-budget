import type { z } from "zod";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";

type CommandScope = { command: string; requestId: string; budgetId: string };
interface RecordScope<Row> {
  readonly budgetId: string;
  readonly permission: "view" | "edit" | "owner" | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  readonly rows: readonly Row[];
}
interface FinancialMutationJournal<Command> {
  read(): Command[];
  put(command: Command): void;
  remove(requestId: string): void;
}

/** Own scoped journal, requests, authorization invalidation and committed reconciliation. */
export function createFinancialCollection<
  Row,
  Records extends RecordScope<Row>,
  Command extends CommandScope,
  Receipt,
  View,
>(input: {
  kind: string;
  lifetime: AbortSignal;
  initial: unknown;
  journal: FinancialMutationJournal<Command>;
  read(budgetId: string, signal: AbortSignal): Promise<unknown>;
  write(command: Command, signal: AbortSignal): Promise<Receipt>;
  domain: {
    command: z.ZodType<Command>;
    initial(input: unknown): Records;
    read(state: Records, input: unknown): Records;
    receipt(state: Records, input: unknown): Records;
    revoke(state: Records): Records;
    optimistic(
      state: Records,
      pending: readonly Readonly<{
        command: Command;
        status: "saving" | "uncertain";
      }>[],
    ): readonly View[];
    resource(command: Command): string;
    overlaps(first: Command, second: Command): boolean;
    matches(command: unknown, receipt: unknown): boolean;
  };
}) {
  type Pending = {
    command: Command;
    status: "saving" | "uncertain";
    promise?: Promise<Receipt>;
    optimistic?: boolean;
  };
  let confirmed = input.domain.initial(input.initial);
  const budgetId = confirmed.budgetId;
  const controller = new AbortController();
  const pipeline = createMutationPipeline(controller.signal);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const committedListeners = new Set<(receipt: Receipt) => void>();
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
      rows: input.domain.optimistic(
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
        [...pending.values()].map(
          (
            value,
          ): Readonly<{
            requestId: string;
            resource: string;
            operation: Command["command"];
            status: "saving" | "uncertain";
          }> =>
            Object.freeze({
              requestId: value.command.requestId,
              resource: input.domain.resource(value.command),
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
        const command = input.domain.command.parse(raw);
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
    confirmed = input.domain.revoke(confirmed);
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
    committedListeners.clear();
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
          input.read(budgetId, controller.signal),
          controller.signal,
        );
        active();
        if (captured !== epoch) return;
        const next = input.domain.read(confirmed, result);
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
        ) {
          error = safe;
          revoke();
        }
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
  function dispatch(entry: Pending): Promise<Receipt> {
    const command = entry.command;
    let committed: { receipt: Receipt } | undefined;
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation(
          input.kind,
          input.domain.resource(command),
          {
            operation: command.command,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) => input.write(command, signal),
          },
        );
      })
      .then((receipt) => {
        active();
        if (!input.domain.matches(command, receipt))
          throw platformError("transport_outcome_unknown");
        confirmed = input.domain.receipt(confirmed, receipt);
        retire(command.requestId);
        committed = { receipt };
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
          ) {
            error = safe;
            revoke();
          }
        }
        throw safe;
      })
      .finally(() => {
        epoch = Symbol();
        if (!closed) publish();
        if (committed && !closed && confirmed.permission !== null) {
          for (const listener of [...committedListeners]) {
            if (closed || !committedListeners.has(listener)) continue;
            try {
              listener(structuredClone(committed.receipt));
            } catch {
              /* Feedback observers cannot change a committed mutation outcome. */
            }
          }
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
    getPendingIntent(requestId: string): Command | null {
      if (closed || confirmed.permission === null) return null;
      const entry = pending.get(requestId);
      // Recovery UI needs the original semantic target even after a newer read
      // suppresses its optimistic projection. Never expose the journal's object.
      return entry ? input.domain.command.parse(entry.command) : null;
    },
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    subscribeCommitted(listener: (receipt: Receipt) => void) {
      if (closed) return () => {};
      committedListeners.add(listener);
      return () => {
        committedListeners.delete(listener);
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
    mutate(raw: unknown): Promise<Receipt> {
      try {
        active();
        if (recoveryError) throw platformError("retry_later");
        const parsed = input.domain.command.safeParse(raw);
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
          [...pending.values()].some((value) =>
            input.domain.overlaps(value.command, command),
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
    retry(requestId: string): Promise<Receipt> {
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
