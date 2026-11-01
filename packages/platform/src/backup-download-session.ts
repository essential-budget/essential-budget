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
import {
  backupDownloadLeaseRequestSchema,
  requireBackupDownloadLease,
  requireBackupDownloadRenewal,
  type BackupDownloadLeaseRequest,
  type BackupDownloadReady,
} from "@essential-budget/core/backup-download-lease";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  BackupDownloadLeaseCapability,
  CapabilityOptions,
} from "./capability-contracts.js";
import { interruptible } from "./async-request.js";

export interface HeldBackupDownload {
  readonly lease: Readonly<Omit<BackupDownloadReady, "material" | "root">> & {
    readonly material: Readonly<BackupDownloadReady["material"]>;
    readonly root: Readonly<BackupDownloadReady["root"]>;
  };
  readonly signal: AbortSignal;
  assertActive(): void;
}

/** Keep a captured generation alive while one cancellable export consumes it. */
export function createBackupDownloadSession(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  leases: BackupDownloadLeaseCapability;
}) {
  const bound = Object.freeze(connectionContextSchema.parse(input.connection));
  input.scope.captureConnection(bound);
  let busy = false;
  return {
    async run<T>(
      context: SessionContext,
      value: unknown,
      work: (held: HeldBackupDownload) => Promise<T>,
      options: CapabilityOptions = {},
    ): Promise<{ value: T; release: "confirmed" | "unconfirmed" }> {
      const parsed = backupDownloadLeaseRequestSchema.safeParse(value);
      if (!parsed.success || parsed.data.operation !== "begin")
        throw platformError("invalid_input");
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
      let held: BackupDownloadReady | undefined;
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
        if (!controller.signal.aborted && elapsed() >= 119000)
          fail(platformError("file_unavailable"));
        if (stopped || controller.signal.aborted) throw failure;
      }
      async function call(
        request: BackupDownloadLeaseRequest,
        parent: AbortSignal,
      ) {
        if (parent.aborted) throw platformError("cancelled");
        const abort = new AbortController();
        const stop = () => abort.abort();
        parent.addEventListener("abort", stop, { once: true });
        const timer = setTimeout(stop, 10000);
        try {
          const reply = await interruptible(
            input.leases.lease(context, request, { signal: abort.signal }),
            abort.signal,
          );
          return requireBackupDownloadLease(request, reply);
        } catch (error) {
          const portable = platformErrorSchema.safeParse(error);
          if (portable.success && !abort.signal.aborted) throw portable.data;
          throw platformError(
            "transport_outcome_unknown",
            request.operation === "begin" ? request.requestId : undefined,
          );
        } finally {
          clearTimeout(timer);
          parent.removeEventListener("abort", stop);
          abort.abort();
        }
      }
      async function renew(): Promise<void> {
        if (!held || stopped || controller.signal.aborted) return;
        if (stamp) assertActive();
        const started = { monotonic: performance.now(), wall: Date.now() };
        const reply = await call(
          { operation: "renew", downloadId: held.downloadId },
          controller.signal,
        );
        if (stopped || controller.signal.aborted) return;
        if (stamp) assertActive();
        if (reply.state !== "download-ready")
          throw platformError("file_unavailable");
        try {
          held = requireBackupDownloadRenewal(held, reply);
        } catch {
          throw platformError("transport_outcome_unknown");
        }
        stamp = started;
        assertActive();
        clearTimeout(expiryTimer);
        expiryTimer = setTimeout(
          () => fail(platformError("file_unavailable")),
          Math.max(0, 119000 - elapsed()),
        );
        renewalTimer = setTimeout(
          () => {
            void renew().catch(fail);
          },
          Math.max(0, 45000 - elapsed()),
        );
      }
      async function release(): Promise<"confirmed" | "unconfirmed"> {
        if (!held) return "unconfirmed";
        const cleanup = new AbortController();
        try {
          input.scope.captureConnection(bound);
          input.scope.captureSession(context);
          const reply = await call(
            { operation: "release", downloadId: held.downloadId },
            cleanup.signal,
          );
          return reply.state === "download-ended" &&
            reply.requestId === held.requestId
            ? "confirmed"
            : "unconfirmed";
        } catch {
          return "unconfirmed";
        } finally {
          cleanup.abort();
        }
      }
      let result: T;
      let cleanupResult: "confirmed" | "unconfirmed";
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        const begun = await call(parsed.data, controller.signal);
        if (begun.state !== "download-ready")
          throw platformError("file_unavailable");
        held = begun;
        // Begin replay preserves its original expiry; renew before assuming any window.
        await renew();
        assertActive();
        const header = Object.freeze({
          ...held,
          material: Object.freeze({ ...held.material }),
          root: Object.freeze({ ...held.root }),
        });
        try {
          result = await interruptible(
            work({ lease: header, signal: controller.signal, assertActive }),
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
