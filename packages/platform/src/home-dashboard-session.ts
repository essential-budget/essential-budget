import {
  homeDashboardRequestSchema,
  homeDashboardSnapshot,
  matchesHomeDashboardRequest,
  sessionContextSchema,
  type HomeDashboardResult,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";

type State = Readonly<{
  status: "idle" | "loading" | "ready" | "denied" | "error" | "closed";
  summary: Readonly<HomeDashboardResult> | null;
  error: PlatformError | null;
}>;
type Reading = {
  controller: AbortController;
  promise: Promise<Readonly<HomeDashboardResult>>;
};

/** One Home read lifetime per instance/person, with explicit retry and no cached authority. */
export function createHomeDashboardSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readHomeDashboard">;
  request?: unknown;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  const request = Object.freeze(
    homeDashboardRequestSchema.parse(
      input.request === undefined ? { recentLimit: 10 } : input.request,
    ),
  );
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    summary: null,
    error: null,
  });
  let reading: Reading | undefined;
  let closed = false;
  function publish(next: State) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  const current = (operation: Reading) =>
    !closed && reading === operation && !operation.controller.signal.aborted;
  async function load(
    operation: Reading,
  ): Promise<Readonly<HomeDashboardResult>> {
    if (!current(operation)) throw platformError("cancelled");
    const result = await interruptible(
      input.data.readHomeDashboard(context, request, {
        signal: operation.controller.signal,
      }),
      operation.controller.signal,
    );
    if (!current(operation)) throw platformError("cancelled");
    if (!matchesHomeDashboardRequest(request, result))
      throw platformError("retry_later");
    const summary = homeDashboardSnapshot(result);
    publish({ status: "ready", summary, error: null });
    if (!current(operation)) throw platformError("cancelled");
    return summary;
  }

  function refresh(): Promise<Readonly<HomeDashboardResult>> {
    if (closed) return Promise.reject(platformError("cancelled"));
    if (reading && !reading.controller.signal.aborted) return reading.promise;
    const previous = reading;
    const promise: Promise<Readonly<HomeDashboardResult>> = Promise.resolve()
      .then(async () => {
        if (previous) await previous.promise.catch(() => {});
        if (!current(operation)) throw platformError("cancelled");
        return input.readBatches
          ? input.readBatches.run(
              () => load(operation),
              operation.controller.signal,
            )
          : load(operation);
      })
      .catch((failure: unknown) => {
        if (!current(operation)) throw platformError("cancelled");
        const parsed = platformErrorSchema.safeParse(failure);
        const error = parsed.success
          ? parsed.data
          : platformError("retry_later");
        publish({
          status: ["denied", "unauthenticated", "membership_required"].includes(
            error.code,
          )
            ? "denied"
            : "error",
          summary: null,
          error,
        });
        throw error;
      })
      .finally(() => {
        operation.controller.abort();
        if (reading === operation) reading = undefined;
      });
    const operation: Reading = { controller: new AbortController(), promise };
    reading = operation;
    publish({ status: "loading", summary: null, error: null });
    return promise;
  }
  function close() {
    if (closed) return;
    reading?.controller.abort();
    publish({ status: "idle", summary: null, error: null });
  }
  function invalidate(failure: unknown) {
    if (closed) return;
    reading?.controller.abort();
    const parsed = platformErrorSchema.safeParse(failure);
    const error = parsed.success ? parsed.data : platformError("retry_later");
    publish({
      status: ["denied", "unauthenticated", "membership_required"].includes(
        error.code,
      )
        ? "denied"
        : "error",
      summary: null,
      error,
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    reading?.controller.abort();
    input.lifetime.removeEventListener("abort", dispose);
    publish({ status: "closed", summary: null, error: null });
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
    refresh,
    close,
    invalidate,
    dispose,
  };
}
export type HomeDashboardSession = ReturnType<
  typeof createHomeDashboardSession
>;
