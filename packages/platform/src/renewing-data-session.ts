import {
  connectionContextSchema,
  type ConnectionContext,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { AdapterScope } from "./adapter-scope.js";
import type { CapabilityOptions } from "./capability-contracts.js";
import { interruptible } from "./async-request.js";

export interface HeldData<Value> {
  readonly value: Value;
  readonly signal: AbortSignal;
  assertActive(): void;
}
type Release = "confirmed" | "unconfirmed";

/** Shared session ownership for renewable hosted captures. The concrete adapter
 * validates immutable lease contents and supplies its server's conservative window.
 * Begin replay is always renewed before work; cleanup has its own bounded lifetime. */
export function createRenewingDataSession<
  Request extends { requestId: string },
  Admission,
  Lease,
>(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  parseRequest(value: unknown): Request;
  begin(
    context: SessionContext,
    request: Request,
    signal: AbortSignal,
  ): Promise<Admission>;
  renew(
    context: SessionContext,
    admission: Admission,
    previous: Lease | undefined,
    signal: AbortSignal,
  ): Promise<Lease>;
  release(
    context: SessionContext,
    admission: Admission,
    previous: Lease | undefined,
    signal: AbortSignal,
  ): Promise<Release>;
  capture(lease: Lease): Lease;
  renewalMs: number;
  validForMs: number;
}) {
  const bound = Object.freeze(connectionContextSchema.parse(input.connection));
  input.scope.captureConnection(bound);
  let busy = false;
  return {
    async run<T>(
      context: SessionContext,
      value: unknown,
      work: (held: HeldData<Lease>) => Promise<T>,
      options: CapabilityOptions = {},
    ): Promise<{ value: T; release: Release }> {
      const request = input.parseRequest(value);
      if (bound.mode !== "hosted")
        throw platformError("capability_unavailable");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      busy = true;
      const controller = new AbortController();
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      let failure: PlatformError = platformError("cancelled");
      let admission: { value: Admission } | undefined;
      let held: Lease | undefined;
      let renewalTimer: ReturnType<typeof setTimeout> | undefined;
      let expiryTimer: ReturnType<typeof setTimeout> | undefined;
      let stamp: { monotonic: number; wall: number } | undefined;
      let stopped = false;
      function fail(error: unknown): void {
        if (controller.signal.aborted) return;
        const portable = platformErrorSchema.safeParse(error);
        failure = portable.success
          ? portable.data
          : platformError("file_unavailable");
        controller.abort();
      }
      const cancel = () => fail(platformError("cancelled"));
      function elapsed(): number {
        if (!stamp) return Infinity;
        const monotonic = performance.now() - stamp.monotonic;
        const wall = Date.now() - stamp.wall;
        return monotonic < 0 || wall < 0 ? Infinity : Math.max(monotonic, wall);
      }
      function assertActive(): void {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (!controller.signal.aborted && elapsed() >= input.validForMs)
          fail(platformError("file_unavailable"));
        if (stopped || controller.signal.aborted) throw failure;
      }
      async function call<Result>(
        effect: (signal: AbortSignal) => Promise<Result>,
        parent: AbortSignal,
        requestId?: string,
      ): Promise<Result> {
        if (parent.aborted) throw platformError("cancelled");
        const abort = new AbortController();
        const stop = () => abort.abort();
        parent.addEventListener("abort", stop, { once: true });
        const timer = setTimeout(stop, 10000);
        try {
          return await interruptible(effect(abort.signal), abort.signal);
        } catch (error) {
          const portable = platformErrorSchema.safeParse(error);
          if (portable.success && !abort.signal.aborted) throw portable.data;
          throw platformError("transport_outcome_unknown", requestId);
        } finally {
          clearTimeout(timer);
          parent.removeEventListener("abort", stop);
          abort.abort();
        }
      }
      async function renew(): Promise<void> {
        if (!admission || stopped || controller.signal.aborted) return;
        if (stamp) assertActive();
        const started = { monotonic: performance.now(), wall: Date.now() };
        const admitted = admission.value;
        const next = await call(
          (signal) => input.renew(context, admitted, held, signal),
          controller.signal,
        );
        if (stopped || controller.signal.aborted) return;
        if (stamp) assertActive();
        held = next;
        stamp = started;
        assertActive();
        clearTimeout(expiryTimer);
        expiryTimer = setTimeout(
          () => fail(platformError("file_unavailable")),
          Math.max(0, input.validForMs - elapsed()),
        );
        renewalTimer = setTimeout(
          () => {
            void renew().catch(fail);
          },
          Math.max(0, input.renewalMs - elapsed()),
        );
      }
      async function release(): Promise<Release> {
        if (!admission) return "unconfirmed";
        const cleanup = new AbortController();
        try {
          input.scope.captureConnection(bound);
          input.scope.captureSession(context);
          const admitted = admission.value;
          return await call(
            (signal) => input.release(context, admitted, held, signal),
            cleanup.signal,
          );
        } catch {
          return "unconfirmed";
        } finally {
          cleanup.abort();
        }
      }
      let result: T;
      let cleanupResult: Release;
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        admission = {
          value: await call(
            (signal) => input.begin(context, request, signal),
            controller.signal,
            request.requestId,
          ),
        };
        await renew();
        assertActive();
        // A successful initial renewal establishes held before any callback.
        if (held === undefined) throw platformError("file_unavailable");
        const header = input.capture(held);
        try {
          result = await interruptible(
            work({ value: header, signal: controller.signal, assertActive }),
            controller.signal,
          );
        } catch (error) {
          if (controller.signal.aborted) throw failure;
          throw error;
        }
        assertActive();
      } finally {
        stopped = true;
        clearTimeout(renewalTimer);
        clearTimeout(expiryTimer);
        controller.abort();
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        try {
          cleanupResult = await release();
        } finally {
          busy = false;
        }
      }
      return { value: result, release: cleanupResult };
    },
  };
}
