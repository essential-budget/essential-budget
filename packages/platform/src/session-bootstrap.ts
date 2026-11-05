import {
  connectionContextSchema,
  type Bootstrap,
  type ConnectionContext,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { AdapterScope } from "./adapter-scope.js";
import type { DataAdapter } from "./data-adapter.js";
import type { CapabilityOptions } from "./capability-contracts.js";
import { interruptible } from "./async-request.js";
import { bootstrapSnapshot } from "./bootstrap-snapshot.js";

export type SessionBootstrapState = Readonly<
  | { status: "unknown" | "checking" }
  | { status: "signed-out" }
  | {
      status: "ready";
      context: Readonly<SessionContext>;
      bootstrap: Readonly<Extract<Bootstrap, { state: "ready" }>>;
    }
  | {
      status: "required";
      bootstrap: Readonly<Exclude<Bootstrap, { state: "ready" }>>;
    }
  | { status: "error"; error: Readonly<PlatformError> }
>;

/** One owner per selected connection; features share its prerequisites. */
export function createSessionBootstrap(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  data: Pick<DataAdapter, "bootstrap" | "refreshBootstrap">;
}) {
  const connection = Object.freeze(
    connectionContextSchema.parse(input.connection),
  );
  const { scope, data } = input;
  const lifetime = scope.captureConnection(connection).signal;
  const controller = new AbortController();
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  let state: SessionBootstrapState = Object.freeze({ status: "unknown" });
  let cached: Readonly<Bootstrap> | undefined;
  let pending: Promise<Readonly<Bootstrap>> | undefined;
  let closed = false;

  function publish(next: SessionBootstrapState): void {
    state = Object.freeze(next);
    // EventTarget reports observer errors without converting a committed read
    // into a transport failure or preventing the other observers from running.
    events.dispatchEvent(new Event("change"));
  }
  function active(): void {
    if (closed) throw platformError("cancelled");
    scope.captureConnection(connection);
  }
  function close(): void {
    if (closed) return;
    closed = true;
    cached = undefined;
    controller.abort();
    lifetime.removeEventListener("abort", close);
    publish({ status: "signed-out" });
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  lifetime.addEventListener("abort", close, { once: true });

  function retain(value: Readonly<Bootstrap>): void {
    active();
    if (value.mode !== connection.mode)
      throw platformError("capability_unavailable");
    const next: SessionBootstrapState =
      value.state === "ready"
        ? {
            status: "ready",
            context: scope.bind(connection, value),
            bootstrap: value,
          }
        : { status: "required", bootstrap: value };
    cached = value;
    publish(next);
  }

  function start(keepReady = false): Promise<Readonly<Bootstrap>> {
    const current =
      keepReady && state.status === "ready" ? state.context : null;
    const operation = Promise.resolve()
      .then(() => {
        active();
        return interruptible(
          current && connection.mode === "hosted"
            ? data.refreshBootstrap(current, { signal: controller.signal })
            : data.bootstrap(connection, { signal: controller.signal }),
          controller.signal,
        );
      })
      .then((raw) => {
        active();
        const value = bootstrapSnapshot(raw);
        retain(value);
        active();
        return value;
      })
      .catch((error: unknown) => {
        active();
        const parsed = platformErrorSchema.safeParse(error);
        const failure = parsed.success
          ? parsed.data
          : platformError("retry_later");
        if (pending === operation) pending = undefined;
        if (failure.code === "unauthenticated") scope.clear();
        else {
          Object.freeze(failure.parameters);
          publish({ status: "error", error: Object.freeze(failure) });
        }
        throw failure;
      })
      .finally(() => {
        if (pending === operation) pending = undefined;
      });
    // Publish after installing the pending operation so reentrant callers share it.
    pending = operation;
    if (!keepReady) publish({ status: "checking" });
    return operation;
  }

  async function ensure(
    options: CapabilityOptions = {},
  ): Promise<Readonly<Bootstrap>> {
    active();
    if (options.signal?.aborted) throw platformError("cancelled");
    if (state.status === "error") throw state.error;
    const operation = cached ? Promise.resolve(cached) : (pending ?? start());
    try {
      const value = options.signal
        ? await interruptible(operation, options.signal)
        : await operation;
      active();
      return value;
    } catch (error) {
      const failure = platformErrorSchema.safeParse(error);
      if (
        options.signal?.aborted ||
        (closed &&
          (!failure.success || failure.data.code !== "unauthenticated"))
      )
        throw platformError("cancelled");
      throw error;
    }
  }

  return {
    getSnapshot: (): SessionBootstrapState => state,
    subscribe(listener: () => void): () => void {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    hydrate(raw: unknown): void {
      active();
      if (state.status !== "unknown") throw platformError("invalid_input");
      let value: Readonly<Bootstrap>;
      try {
        value = bootstrapSnapshot(raw);
      } catch {
        throw platformError("invalid_input");
      }
      retain(value);
    },
    ensure,
    async refresh(
      options: CapabilityOptions = {},
    ): Promise<Readonly<Bootstrap>> {
      active();
      if (options.signal?.aborted) throw platformError("cancelled");
      if (state.status !== "ready") throw platformError("invalid_input");
      // Keep current prerequisites mounted while one bounded authoritative read runs.
      // The existing failure path replaces ready state, so stale data cannot look current.
      cached = undefined;
      if (!pending) start(true);
      return ensure(options);
    },
    async retry(options: CapabilityOptions = {}): Promise<Readonly<Bootstrap>> {
      active();
      if (options.signal?.aborted) throw platformError("cancelled");
      if (state.status === "error" && state.error.retryable) {
        // No automatic retries. Each explicit retry still uses adapter deadlines.
        state = Object.freeze({ status: "unknown" });
      }
      return ensure(options);
    },
    dispose(): void {
      if (!closed) scope.clear();
    },
  };
}
export type SessionBootstrap = ReturnType<typeof createSessionBootstrap>;
