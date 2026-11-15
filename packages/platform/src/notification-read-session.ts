import {
  countSchema,
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
  notificationReadBatchSchema,
  notificationReadBatchResult,
  matchesNotificationReadReceipt,
  notificationReadSelectionError,
  optimisticNotificationReads,
  parseFrozenOccurrenceValue,
  sessionContextSchema,
  uuidSchema,
  type NotificationInboxSnapshot,
  type NotificationReadCommand,
  type NotificationReadReceipt,
  type NotificationReadBatch,
  type NotificationReadBatchResult,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { NotificationReadJournal } from "./notification-read-journal.js";
import { createNotificationInboxSession } from "./notification-inbox-session.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<NotificationReadCommand>;
  status: "saving" | "uncertain";
  optimistic: boolean;
  retryError?: PlatformError;
  promise?: Promise<NotificationReadReceipt>;
};
type Conflict = Readonly<{
  command: Readonly<NotificationReadCommand>;
  error: PlatformError;
}>;
type Reading = {
  kind: "refresh" | "more";
  epoch: symbol;
  promise: Promise<NotificationInboxSnapshot>;
};
type Batch = {
  key: string;
  commands: Readonly<NotificationReadBatch>;
  targets: ReadonlySet<string>;
  requestIds: ReadonlySet<string>;
  completed: number;
  promise: Promise<Readonly<NotificationReadBatchResult>>;
};

/** Original receipts acknowledge intent; fresh paginated reads establish current personal state. */
export function createNotificationReadSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readNotificationInbox" | "markNotificationsRead">;
  journal: NotificationReadJournal;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime;
  const journal = Object.freeze({
    read: input.journal.read.bind(input.journal),
    put: input.journal.put.bind(input.journal),
    remove: input.journal.remove.bind(input.journal),
  });
  const data = Object.freeze({
    readNotificationInbox: input.data.readNotificationInbox.bind(input.data),
    markNotificationsRead: input.data.markNotificationsRead.bind(input.data),
  });
  const lifetime = new AbortController();
  const reader = createNotificationInboxSession({
    context,
    lifetime: lifetime.signal,
    data,
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const pipeline = createMutationPipeline(lifetime.signal);
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  const pending = new Map<string, Pending>(),
    cleanup = new Set<string>(),
    conflicts = new Map<string, Conflict>();
  let inbox: NotificationInboxSnapshot | null = null;
  let status: "idle" | "loading" | "ready" | "denied" | "error" = "idle";
  let closed = false,
    viewing = false,
    recoveryError = false,
    refreshRequired = false,
    journalBusy = false;
  let error: PlatformError | null = null,
    refreshError: PlatformError | null = null;
  let minimumRevision = 0,
    epoch = Symbol();
  let reading: Reading | undefined;
  let batch: Batch | undefined;
  function currentBatch() {
    return batch;
  }
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function recover() {
    if (journalBusy) throw platformError("retry_later");
    journalBusy = true;
    const before = pending.size,
      previousError = recoveryError;
    try {
      for (const requestId of cleanup) {
        journal.remove(requestId);
        active();
        cleanup.delete(requestId);
      }
      const commands = journal
        .read()
        .map((raw) =>
          parseFrozenOccurrenceValue(notificationReadCommandSchema, raw),
        );
      active();
      const staged = new Map<string, Readonly<NotificationReadCommand>>();
      for (const command of commands) {
        const previous =
          staged.get(command.requestId) ??
          pending.get(command.requestId)?.command;
        if (previous && JSON.stringify(previous) !== JSON.stringify(command))
          throw platformError("invalid_input");
        staged.set(command.requestId, command);
      }
      for (const command of staged.values())
        if (!pending.has(command.requestId))
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: false,
          });
      recoveryError = false;
    } catch {
      if (!closed) recoveryError = true;
    } finally {
      journalBusy = false;
    }
    return before !== pending.size || previousError !== recoveryError;
  }
  function snapshot() {
    const view = inbox
      ? optimisticNotificationReads(
          inbox,
          [...pending.values()]
            .filter((entry) => entry.optimistic)
            .map((entry) => entry.command),
        )
      : null;
    return Object.freeze({
      status: closed ? ("closed" as const) : status,
      inbox,
      rows: view?.rows ?? Object.freeze([]),
      unreadCount: view?.unreadCount ?? null,
      pending: Object.freeze(
        [...pending.values()].map(({ command, status, retryError }) =>
          Object.freeze({
            command,
            status,
            ...(retryError ? { retryError } : {}),
          }),
        ),
      ),
      conflicts: Object.freeze([...conflicts.values()]),
      bulk: batch
        ? Object.freeze({
            totalBatches: batch.commands.length,
            completedBatches: batch.completed,
            targetCount: batch.targets.size,
          })
        : null,
      refreshing: reading !== undefined,
      refreshRequired,
      recoveryError,
      error,
      refreshError,
      closed,
    });
  }
  if (!parent.aborted) recover();
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function clear() {
    inbox = null;
    if (status === "ready") status = "loading";
    reader.close();
  }
  function read(
    kind: Reading["kind"],
    revision = 0,
  ): Promise<NotificationInboxSnapshot> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    if (kind === "refresh") viewing = true;
    const previous = reading;
    if (
      previous?.epoch === epoch &&
      (kind === "more" || previous.kind === "refresh")
    ) {
      if (inbox && inbox.scopeRevision < minimumRevision) {
        inbox = null;
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return previous.promise;
    }
    if ([...pending.values()].some((entry) => entry.status === "saving")) {
      if (inbox && inbox.scopeRevision < minimumRevision) {
        inbox = null;
        status = "loading";
        refreshRequired = true;
        publish();
      }
      return Promise.reject(platformError("retry_later"));
    }
    if (kind === "more" && !inbox)
      return Promise.reject(platformError("invalid_input"));
    if (kind === "more" && inbox?.nextAfter === null)
      return Promise.resolve(inbox);
    const captured = (epoch = Symbol());
    const promise = Promise.resolve()
      .then(async () => {
        if (previous) await previous.promise.catch(() => {});
        active();
        if (captured !== epoch) throw platformError("cancelled");
        const current =
          kind === "refresh"
            ? await reader.refresh(minimumRevision)
            : await reader.loadMore();
        active();
        if (captured !== epoch) throw platformError("cancelled");
        if (current.scopeRevision < minimumRevision)
          throw platformError("retry_later");
        minimumRevision = current.scopeRevision;
        inbox = current;
        for (const entry of pending.values()) entry.optimistic = false;
        status = "ready";
        refreshRequired = false;
        refreshError = null;
        publish();
        active();
        if (captured !== epoch) throw platformError("cancelled");
        if (current.scopeRevision < minimumRevision)
          throw platformError("retry_later");
        return current;
      })
      .catch((failure: unknown) => {
        active();
        if (captured !== epoch) throw platformError("cancelled");
        const parsed = platformErrorSchema.safeParse(failure);
        refreshError = parsed.success
          ? parsed.data
          : platformError("retry_later");
        const outcome = refreshError;
        status = ["denied", "unauthenticated", "membership_required"].includes(
          outcome.code,
        )
          ? "denied"
          : "error";
        refreshRequired = true;
        clear();
        publish();
        throw outcome;
      })
      .finally(() => {
        if (reading === operation) {
          reading = undefined;
          if (!closed) publish();
        }
      });
    const operation: Reading = { kind, epoch: captured, promise };
    reading = operation;
    if (kind === "refresh") inbox = null;
    status = "loading";
    refreshRequired = true;
    refreshError = null;
    // Install replacement ownership before cancellation can synchronously reenter.
    if (previous && kind === "refresh") reader.close();
    if (!closed && captured === epoch) publish();
    return promise;
  }
  function retire(requestId: string) {
    pending.delete(requestId);
    journalBusy = true;
    try {
      journal.remove(requestId);
    } catch {
      if (!closed) {
        cleanup.add(requestId);
        recoveryError = true;
      }
    } finally {
      journalBusy = false;
    }
  }
  async function reconcile() {
    if (reading) await reading.promise.catch(() => {});
    if (!closed && viewing) await read("refresh", minimumRevision);
  }
  function dispatch(entry: Pending): Promise<NotificationReadReceipt> {
    active();
    const command = entry.command,
      uncertain = entry.status === "uncertain";
    epoch = Symbol();
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation("notification-read", context.userId, {
          operation: command.command,
          optimisticUpdate: () => {},
          rollback: () => {},
          apiCall: ({ signal }) =>
            data.markNotificationsRead(context, command, { signal }),
        });
      })
      .then(async (raw) => {
        active();
        if (!matchesNotificationReadReceipt(command, raw, context.userId))
          throw platformError("transport_outcome_unknown");
        const receipt = parseFrozenOccurrenceValue(
          notificationReadReceiptSchema,
          raw,
        );
        retire(command.requestId);
        if (!closed) {
          minimumRevision = Math.max(minimumRevision, receipt.scopeRevision);
          error = null;
          refreshRequired = true;
          clear();
          publish();
          await reconcile().catch(() => {});
        }
        return receipt;
      })
      .catch(async (failure: unknown) => {
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = platformError(
          parsed.success ? parsed.data.code : "transport_outcome_unknown",
          command.requestId,
        );
        if (closed) throw safe;
        if (uncertain || safe.code === "transport_outcome_unknown")
          pending.set(command.requestId, {
            command,
            status: "uncertain",
            optimistic: false,
            ...(uncertain ? { retryError: safe } : {}),
          });
        else {
          retire(command.requestId);
          if (!closed && safe.code === "version_conflict")
            conflicts.set(
              command.requestId,
              Object.freeze({ command, error: safe }),
            );
        }
        if (closed) throw safe;
        error = uncertain
          ? platformError("transport_outcome_unknown", command.requestId)
          : safe;
        const outcome = error;
        refreshRequired = true;
        clear();
        publish();
        await reconcile().catch(() => {});
        throw outcome;
      })
      .finally(() => {
        if (!closed) publish();
      });
    pending.set(command.requestId, {
      command,
      status: "saving",
      optimistic: !uncertain,
      promise: operation,
    });
    error = null;
    reader.close();
    if (!closed) publish();
    return operation;
  }
  function recoverBeforeWrite() {
    active();
    if (recover()) publish();
    active();
    if (recoveryError) throw platformError("retry_later");
  }
  function submit(
    raw: unknown,
    admitted?: Batch,
  ): Promise<NotificationReadReceipt> {
    try {
      recoverBeforeWrite();
      const parsed = notificationReadCommandSchema.safeParse(raw);
      if (!parsed.success) throw platformError("invalid_input");
      const command = parseFrozenOccurrenceValue(
          notificationReadCommandSchema,
          parsed.data,
        ),
        previous = pending.get(command.requestId);
      if (previous) {
        if (JSON.stringify(previous.command) !== JSON.stringify(command))
          throw platformError("invalid_input");
        return (
          previous.promise ??
          Promise.reject(
            platformError("transport_outcome_unknown", command.requestId),
          )
        );
      }
      if (admitted) {
        const original = admitted.commands.find(
          (value) => value.requestId === command.requestId,
        );
        if (
          admitted !== batch ||
          !original ||
          JSON.stringify(original) !== JSON.stringify(command)
        )
          throw platformError("invalid_input");
        // Admission binds the original observed selection. Each RPC independently
        // checks current ownership and versions after earlier receipts restart pages.
      } else {
        const reserved = batch;
        if (
          reserved &&
          (reserved.requestIds.has(command.requestId) ||
            command.targets.some((target) =>
              reserved.targets.has(target.notificationId),
            ))
        )
          throw platformError("retry_later");
        const selectionError = notificationReadSelectionError(inbox, command);
        if (selectionError)
          throw platformError(selectionError, command.requestId);
      }
      if (
        [...pending.values()].some((entry) =>
          entry.command.targets.some((target) =>
            command.targets.some(
              (selected) => selected.notificationId === target.notificationId,
            ),
          ),
        )
      )
        throw platformError("retry_later");
      journalBusy = true;
      try {
        journal.put(command);
      } catch {
        if (!closed) {
          recoveryError = true;
          publish();
        }
        throw platformError("retry_later");
      } finally {
        journalBusy = false;
      }
      active();
      conflicts.delete(command.requestId);
      return dispatch({ command, status: "saving", optimistic: true });
    } catch (failure) {
      return Promise.reject(failure);
    }
  }
  function markMany(
    raw: unknown,
  ): Promise<Readonly<NotificationReadBatchResult>> {
    try {
      active();
      const parsed = notificationReadBatchSchema.safeParse(raw);
      if (!parsed.success) throw platformError("invalid_input");
      const commands = parseFrozenOccurrenceValue(
          notificationReadBatchSchema,
          parsed.data,
        ),
        key = JSON.stringify(commands);
      if (batch) {
        if (batch.key !== key) throw platformError("retry_later");
        return batch.promise;
      }
      if (commands.length === 0)
        return Promise.resolve(
          notificationReadBatchResult([], [], context.userId),
        );
      recoverBeforeWrite();
      const newer = currentBatch();
      if (newer) {
        if (newer.key !== key) throw platformError("retry_later");
        return newer.promise;
      }
      const targets = new Set(
        commands.flatMap((command) =>
          command.targets.map((target) => target.notificationId),
        ),
      );
      for (const command of commands) {
        const selectionError = notificationReadSelectionError(inbox, command);
        if (selectionError)
          throw platformError(selectionError, command.requestId);
        if (pending.has(command.requestId)) throw platformError("retry_later");
      }
      if (
        [...pending.values()].some((entry) =>
          entry.command.targets.some((target) =>
            targets.has(target.notificationId),
          ),
        )
      )
        throw platformError("retry_later");
      const promise = Promise.resolve()
        .then(async () => {
          const settlements: PromiseSettledResult<unknown>[] = [];
          let stopped = false;
          for (const command of commands) {
            try {
              if (stopped || closed)
                throw platformError("cancelled", command.requestId);
              const value = await submit(command, operation);
              settlements.push({ status: "fulfilled", value });
            } catch (reason) {
              settlements.push({ status: "rejected", reason });
              const error = platformErrorSchema.safeParse(reason);
              if (
                error.success &&
                ["unauthenticated", "membership_required"].includes(
                  error.data.code,
                )
              )
                stopped = true;
            }
            operation.completed += 1;
            if (!closed && batch === operation) publish();
          }
          return notificationReadBatchResult(
            commands,
            settlements,
            context.userId,
          );
        })
        .finally(() => {
          if (batch === operation) {
            batch = undefined;
            if (!closed) publish();
          }
        });
      const operation: Batch = {
        key,
        commands,
        targets,
        requestIds: new Set(commands.map((command) => command.requestId)),
        completed: 0,
        promise,
      };
      batch = operation;
      publish();
      return promise;
    } catch (failure) {
      return Promise.reject(failure);
    }
  }
  function close() {
    if (closed) return;
    viewing = false;
    epoch = Symbol();
    inbox = null;
    status = "idle";
    refreshError = null;
    reader.close();
    if (!closed) publish();
  }
  function dispose() {
    if (closed) return;
    closed = true;
    viewing = false;
    epoch = Symbol();
    lifetime.abort();
    parent.removeEventListener("abort", dispose);
    reader.dispose();
    inbox = null;
    pending.clear();
    cleanup.clear();
    conflicts.clear();
    reading = undefined;
    batch = undefined;
    error = null;
    refreshError = null;
    recoveryError = false;
    refreshRequired = false;
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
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
    refresh: (revision = 0) => read("refresh", revision),
    loadMore: () => read("more"),
    markRead: (raw: unknown) => submit(raw),
    markMany,
    recover() {
      active();
      recover();
      if (!closed) publish();
    },
    retry(requestId: string): Promise<NotificationReadReceipt> {
      try {
        recoverBeforeWrite();
        const parsed = uuidSchema.safeParse(requestId);
        if (!parsed.success) throw platformError("invalid_input");
        const entry = pending.get(parsed.data);
        if (!entry) throw platformError("invalid_input");
        if (entry.promise) return entry.promise;
        const reserved = batch;
        if (
          reserved &&
          entry.command.targets.some((target) =>
            reserved.targets.has(target.notificationId),
          )
        )
          throw platformError("retry_later");
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    dismissConflict(requestId: string) {
      active();
      const parsed = uuidSchema.safeParse(requestId);
      if (!parsed.success) throw platformError("invalid_input");
      conflicts.delete(parsed.data);
      publish();
    },
    close,
    invalidate(failure: unknown) {
      if (closed) return;
      viewing = false;
      epoch = Symbol();
      inbox = null;
      refreshRequired = true;
      const parsed = platformErrorSchema.safeParse(failure);
      refreshError = parsed.success
        ? parsed.data
        : platformError("retry_later");
      status = ["denied", "unauthenticated", "membership_required"].includes(
        refreshError.code,
      )
        ? "denied"
        : "error";
      reader.invalidate(failure);
      if (!closed) publish();
    },
    dispose,
  };
}
export type NotificationReadSession = ReturnType<
  typeof createNotificationReadSession
>;
