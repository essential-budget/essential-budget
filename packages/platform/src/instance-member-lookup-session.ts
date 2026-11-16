import {
  instanceMemberLookupRequestSchema,
  instanceMemberLookupResultSchema,
  matchesInstanceMemberLookupResult,
  type InstanceMemberLookupRequest,
  type InstanceMemberLookupResult,
} from "@essential-budget/core/instance-member-lookup";
import {
  sessionContextSchema,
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
  request: InstanceMemberLookupRequest | null;
  result: InstanceMemberLookupResult | null;
  error: Readonly<PlatformError> | null;
}>;
type Reading = {
  epoch: number;
  request: InstanceMemberLookupRequest;
  controller: AbortController;
  promise: Promise<InstanceMemberLookupResult>;
};

/** One transient administrator selection; every credential change needs fresh authorization. */
export function createInstanceMemberLookupSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "lookupInstanceMember">;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime;
  const read = input.data.lookupInstanceMember.bind(input.data);
  const schedule = input.readBatches?.run.bind(input.readBatches);
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    request: null,
    result: null,
    error: null,
  });
  let reading: Reading | undefined;
  let epoch = 0;
  let closed = false;
  function publish(next: State) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  const current = (operation: Reading) =>
    !closed &&
    reading === operation &&
    epoch === operation.epoch &&
    !operation.controller.signal.aborted;
  function invalidate(failure: unknown) {
    if (closed) return;
    const ticket = ++epoch,
      prior = reading;
    reading = undefined;
    prior?.controller.abort();
    if (closed || ticket !== epoch) return;
    const parsed = platformErrorSchema.safeParse(failure);
    const error = parsed.success ? parsed.data : platformError("retry_later");
    Object.freeze(error.parameters);
    Object.freeze(error);
    publish({
      status: ["denied", "unauthenticated", "membership_required"].includes(
        error.code,
      )
        ? "denied"
        : "error",
      request: null,
      result: null,
      error,
    });
  }
  function lookup(raw: unknown): Promise<InstanceMemberLookupResult> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = instanceMemberLookupRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const error = platformError("invalid_input");
      invalidate(error);
      return Promise.reject(error);
    }
    const request = parsed.data,
      prior = reading;
    if (prior && current(prior) && prior.request.email === request.email)
      return prior.promise;
    const ticket = ++epoch;
    async function load() {
      if (!current(operation)) throw platformError("cancelled");
      const raw = await interruptible(
        read(context, request, { signal: operation.controller.signal }),
        operation.controller.signal,
      );
      if (!current(operation)) throw platformError("cancelled");
      if (
        !matchesInstanceMemberLookupResult(
          request,
          raw,
          context.userId,
          context.instanceId,
        )
      )
        throw platformError("retry_later");
      const result = instanceMemberLookupResultSchema.parse(raw);
      publish({ status: "ready", request, result, error: null });
      if (!current(operation)) throw platformError("cancelled");
      return result;
    }
    const promise = Promise.resolve()
      .then(async () => {
        if (prior) await prior.promise.catch(() => {});
        if (!current(operation)) throw platformError("cancelled");
        return schedule ? schedule(load, operation.controller.signal) : load();
      })
      .catch((failure: unknown) => {
        if (!current(operation)) throw platformError("cancelled");
        // Retire this selection before notifying subscribers; reentrant work owns a new epoch.
        invalidate(failure);
        if (closed || epoch !== ticket + 1) throw platformError("cancelled");
        throw state.error ?? platformError("cancelled");
      })
      .finally(() => {
        if (reading === operation) reading = undefined;
        operation.controller.abort();
      })
      .then((result) => {
        // Cleanup callbacks and queued retirement must settle before returning selection.
        if (closed || epoch !== ticket) throw platformError("cancelled");
        return result;
      });
    const operation: Reading = {
      epoch: ticket,
      request,
      controller: new AbortController(),
      promise,
    };
    reading = operation;
    prior?.controller.abort();
    if (current(operation))
      publish({ status: "loading", request, result: null, error: null });
    return promise;
  }
  function close() {
    if (closed) return;
    const ticket = ++epoch,
      prior = reading;
    reading = undefined;
    prior?.controller.abort();
    if (closed || ticket !== epoch) return;
    publish({ status: "idle", request: null, result: null, error: null });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    ++epoch;
    const prior = reading;
    reading = undefined;
    prior?.controller.abort();
    parent.removeEventListener("abort", dispose);
    publish({ status: "closed", request: null, result: null, error: null });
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
    lookup,
    close,
    invalidate,
    dispose,
  };
}
export type InstanceMemberLookupSession = ReturnType<
  typeof createInstanceMemberLookupSession
>;
