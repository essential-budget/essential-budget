import {
  sameSession,
  sessionContextSchema,
  type SessionContext,
} from "@essential-budget/core";
import {
  matchesTimezoneReceipt,
  timezoneCommandSchema,
  timezoneReceiptSchema,
  type TimezoneCommand,
  type TimezoneReceipt,
} from "@essential-budget/core/timezone";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { SessionBootstrap } from "./session-bootstrap.js";
import type { TimezoneJournal } from "./timezone-journal.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";

type Pending = {
  command: Readonly<TimezoneCommand>;
  status: "saving" | "uncertain";
  promise?: Promise<TimezoneReceipt>;
};

/** Owns exact account writes; only bootstrap supplies the current timezone. */
export function createTimezoneSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "setTimezone">;
  bootstrap: Pick<SessionBootstrap, "getSnapshot" | "subscribe" | "refresh">;
  journal?: TimezoneJournal;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  const lifetime = new AbortController();
  const pipeline = createMutationPipeline(lifetime.signal);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  const pending = new Map<string, Pending>();
  const cleanup = new Set<string>();
  let reading: Promise<void> | undefined;
  let error: PlatformError | null = null;
  let refreshError: PlatformError | null = null;
  let recoveryError = false;
  let refreshRequired = false;
  let minimumVersion = 0;
  let minimumRevision = 0;
  let closed = false;

  function current() {
    if (closed) return null;
    const value = input.bootstrap.getSnapshot();
    if (value.status !== "ready") return null;
    if (!sameSession(context, value.context)) return null;
    return value.bootstrap;
  }
  function recover() {
    const previousError = recoveryError;
    let changed = false;
    try {
      for (const requestId of cleanup) {
        input.journal?.remove(requestId);
        cleanup.delete(requestId);
      }
      for (const raw of input.journal?.read() ?? []) {
        const command = Object.freeze(timezoneCommandSchema.parse(raw));
        const previous = pending.get(command.requestId);
        if (
          previous &&
          JSON.stringify(previous.command) !== JSON.stringify(command)
        )
          throw platformError("invalid_input");
        if (!previous) {
          pending.set(command.requestId, { command, status: "uncertain" });
          changed = true;
        }
      }
      recoveryError = false;
    } catch {
      recoveryError = true;
    }
    return changed || previousError !== recoveryError;
  }
  function snapshot() {
    const value = current();
    return Object.freeze({
      timezone: value?.timezone ?? null,
      settingsVersion: value?.settingsVersion ?? null,
      available:
        context.mode === "hosted" &&
        value?.settingsVersion !== undefined &&
        !!input.journal,
      pending: Object.freeze(
        [...pending.values()].map(({ command, status }) =>
          Object.freeze({ command, status }),
        ),
      ),
      refreshing: reading !== undefined,
      refreshRequired,
      recoveryError,
      error,
      refreshError,
      closed,
    });
  }
  if (!input.lifetime.aborted) recover();
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function available() {
    active();
    if (!current()) throw platformError("cancelled");
    if (!snapshot().available) throw platformError("capability_unavailable");
  }
  const unsubscribeBootstrap = input.bootstrap.subscribe(() => {
    if (!closed) publish();
  });
  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort();
    unsubscribeBootstrap();
    input.lifetime.removeEventListener("abort", dispose);
    pending.clear();
    cleanup.clear();
    reading = undefined;
    error = null;
    refreshError = null;
    refreshRequired = false;
    recoveryError = false;
    minimumVersion = 0;
    minimumRevision = 0;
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
    const operation = Promise.resolve()
      .then(async () => {
        // An existing bootstrap read may have started before the receipt committed.
        // One additional read crosses that boundary; recurring stale data needs Retry.
        for (let attempt = 0; attempt < 2; attempt++) {
          active();
          await interruptible(
            input.bootstrap.refresh({ signal: lifetime.signal }),
            lifetime.signal,
          );
          active();
          const value = current();
          if (!value) throw platformError("cancelled");
          if (
            (value.settingsVersion ?? 0) >= minimumVersion &&
            value.scopeRevision >= minimumRevision
          ) {
            refreshRequired = false;
            refreshError = null;
            return;
          }
        }
        throw platformError("retry_later");
      })
      .catch((failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        refreshError = parsed.success
          ? parsed.data
          : platformError("retry_later");
        throw refreshError;
      })
      .finally(() => {
        if (reading === operation) reading = undefined;
        if (!closed) publish();
      });
    reading = operation;
    refreshRequired = true;
    refreshError = null;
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
  function dispatch(entry: Pending): Promise<TimezoneReceipt> {
    const command = entry.command;
    const operation = Promise.resolve()
      .then(() => {
        active();
        return pipeline.executeMutation("timezone", context.userId, {
          operation: command.command,
          optimisticUpdate: () => {},
          rollback: () => {},
          apiCall: ({ signal }) =>
            input.data.setTimezone(context, command, { signal }),
        });
      })
      .then(async (raw) => {
        active();
        if (!matchesTimezoneReceipt(command, raw, context.userId))
          throw platformError("transport_outcome_unknown");
        const receipt = timezoneReceiptSchema.parse(raw);
        retire(command.requestId);
        error = null;
        minimumVersion = Math.max(minimumVersion, receipt.settingsVersion);
        minimumRevision = Math.max(minimumRevision, receipt.scopeRevision);
        refreshRequired = true;
        publish();
        // A confirmed write remains confirmed if the subsequent read fails or retires
        // this lifetime. Its receipt is never replaced by a new request on read retry.
        await refresh().catch(() => {});
        return receipt;
      })
      .catch(async (failure: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = parsed.success
          ? parsed.data
          : platformError("transport_outcome_unknown");
        if (safe.code === "transport_outcome_unknown")
          pending.set(command.requestId, { command, status: "uncertain" });
        else retire(command.requestId);
        error = safe;
        if (safe.code === "version_conflict") {
          refreshRequired = true;
          publish();
          await refresh().catch(() => {});
        }
        throw safe;
      })
      .finally(() => {
        if (!closed) publish();
      });
    pending.set(command.requestId, {
      command,
      status: "saving",
      promise: operation,
    });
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
    mutate(raw: unknown): Promise<TimezoneReceipt> {
      try {
        available();
        const parsed = timezoneCommandSchema.safeParse(raw);
        if (!parsed.success) throw platformError("invalid_input");
        const command = Object.freeze(parsed.data);
        if (recover()) publish();
        if (recoveryError) {
          publish();
          throw platformError("retry_later");
        }
        const previous = pending.get(command.requestId);
        if (previous) {
          if (JSON.stringify(previous.command) !== JSON.stringify(command))
            throw platformError("invalid_input");
          if (previous.promise) return previous.promise;
          throw platformError("transport_outcome_unknown");
        }
        if (pending.size || reading || refreshRequired)
          throw platformError("retry_later");
        try {
          input.journal!.put(command);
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
    retry(requestId: string): Promise<TimezoneReceipt> {
      try {
        available();
        if (recover()) publish();
        if (recoveryError) {
          publish();
          throw platformError("retry_later");
        }
        const entry = pending.get(requestId);
        if (!entry) throw platformError("invalid_input");
        if (entry.promise) return entry.promise;
        if (
          reading ||
          refreshRequired ||
          [...pending.values()].some((value) => value.status === "saving")
        )
          throw platformError("retry_later");
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    dispose,
  };
}
export type TimezoneSession = ReturnType<typeof createTimezoneSession>;
