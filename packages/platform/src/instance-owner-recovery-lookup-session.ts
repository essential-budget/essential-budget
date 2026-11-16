import {
  parseInstanceOwnerRecoveryRequest,
  parseInstanceOwnerRecoveryLookupResult,
  matchesInstanceOwnerRecoveryLookup,
  type InstanceOwnerRecoveryLookupResult,
} from "@essential-budget/core/instance-owner-recovery";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import {
  DomainError,
  domainErrorCodeSchema,
} from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { InstanceOwnerRecoveryTransport } from "./hosted-instance-owner-recovery.js";
import type { ReadBatches } from "./read-batches.js";
import { interruptible } from "./async-request.js";

type State = Readonly<{
  status: "idle" | "loading" | "ready" | "denied" | "error" | "closed";
  result: InstanceOwnerRecoveryLookupResult | null;
  error: Readonly<PlatformError> | null;
}>;
type Reading = {
  epoch: number;
  controller: AbortController;
  promise: Promise<InstanceOwnerRecoveryLookupResult>;
};

/** Current target selection contains no credential or retained credential-bearing request. */
export function createInstanceOwnerRecoveryLookupSession(input: {
  projectReference: string;
  lifetime: AbortSignal;
  transport: Pick<InstanceOwnerRecoveryTransport, "lookup">;
  readBatches?: ReadBatches;
}) {
  const parsedProject = hostedConnectionSchema.shape.projectReference.safeParse(
    input.projectReference,
  );
  if (!parsedProject.success) throw platformError("invalid_input");
  const projectReference = parsedProject.data,
    parent = input.lifetime,
    read = input.transport.lookup.bind(input.transport),
    schedule = input.readBatches?.run.bind(input.readBatches),
    events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: State = Object.freeze({
      status: "idle",
      result: null,
      error: null,
    }),
    reading: Reading | undefined,
    epoch = 0,
    closed = false;
  function publish(next: State) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  const current = (operation: Reading) =>
    !closed &&
    reading === operation &&
    epoch === operation.epoch &&
    !operation.controller.signal.aborted;
  function invalidate(cause: unknown) {
    if (closed) return;
    const ticket = ++epoch,
      prior = reading;
    reading = undefined;
    prior?.controller.abort();
    if (closed || ticket !== epoch) return;
    const parsed = platformErrorSchema.safeParse(cause),
      domain = domainErrorCodeSchema.safeParse(
        cause instanceof DomainError ? cause.code : undefined,
      ),
      failure = platformError(
        parsed.success
          ? parsed.data.code
          : domain.success
            ? domain.data
            : "retry_later",
      );
    Object.freeze(failure.parameters);
    Object.freeze(failure);
    publish({
      status:
        failure.code === "denied" || failure.code === "unauthenticated"
          ? "denied"
          : "error",
      result: null,
      error: failure,
    });
  }
  function lookup(
    raw: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<InstanceOwnerRecoveryLookupResult> {
    if (closed) return Promise.reject(platformError("cancelled"));
    let request;
    try {
      request = parseInstanceOwnerRecoveryRequest(raw, projectReference);
      if (request.command !== "instance-owner-recovery.lookup")
        throw platformError("invalid_input");
    } catch (cause) {
      invalidate(cause);
      return Promise.reject(platformError("invalid_input"));
    }
    const caller = options.signal;
    if (caller?.aborted) {
      close();
      return Promise.reject(platformError("cancelled"));
    }
    const captured = request,
      prior = reading,
      ticket = ++epoch;
    async function load() {
      if (!current(operation)) throw platformError("cancelled");
      const raw = await interruptible(
        read(captured, { signal: operation.controller.signal }),
        operation.controller.signal,
      );
      if (!current(operation)) throw platformError("cancelled");
      if (!matchesInstanceOwnerRecoveryLookup(captured, raw))
        throw platformError("retry_later");
      const result = parseInstanceOwnerRecoveryLookupResult(raw);
      publish({ status: "ready", result, error: null });
      if (!current(operation)) throw platformError("cancelled");
      return result;
    }
    const promise = Promise.resolve()
      .then(async () => {
        if (prior) await prior.promise.catch(() => {});
        if (!current(operation)) throw platformError("cancelled");
        return interruptible(
          schedule ? schedule(load, operation.controller.signal) : load(),
          operation.controller.signal,
        );
      })
      .catch((cause: unknown) => {
        if (!current(operation)) throw platformError("cancelled");
        invalidate(cause);
        if (closed || epoch !== ticket + 1) throw platformError("cancelled");
        throw state.error ?? platformError("cancelled");
      })
      .finally(() => {
        caller?.removeEventListener("abort", abort);
        if (reading === operation) reading = undefined;
        operation.controller.abort();
      })
      .then((result) => {
        if (closed || epoch !== ticket) throw platformError("cancelled");
        return result;
      });
    const operation: Reading = {
      epoch: ticket,
      controller: new AbortController(),
      promise,
    };
    const abort = () => {
      if (reading === operation) close();
      else operation.controller.abort();
    };
    reading = operation;
    caller?.addEventListener("abort", abort, { once: true });
    prior?.controller.abort();
    if (caller?.aborted) abort();
    if (current(operation))
      publish({ status: "loading", result: null, error: null });
    return promise;
  }
  function close() {
    if (closed) return;
    const ticket = ++epoch,
      prior = reading;
    reading = undefined;
    prior?.controller.abort();
    if (closed || ticket !== epoch) return;
    publish({ status: "idle", result: null, error: null });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    ++epoch;
    const prior = reading;
    reading = undefined;
    prior?.controller.abort();
    parent.removeEventListener("abort", dispose);
    publish({ status: "closed", result: null, error: null });
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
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
    dispose,
  });
}
