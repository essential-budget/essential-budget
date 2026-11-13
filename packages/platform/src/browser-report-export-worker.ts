import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import {
  reportExportInputSchema,
  reportWorkerStartSchema,
  reportWorkerNoticeSchema,
  requireReportWorkerReady,
  type ReportExportInput,
  type ReportWorkerStart,
  type ReportWorkerNotice,
} from "@essential-budget/core/report-export-worker";
import { recoveryKeyMaterialSchema } from "@essential-budget/core/recovery-keys";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { ArchiveDeliveryOffer } from "@essential-budget/core/archive-delivery";
import type { AdapterScope } from "./adapter-scope.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import type { CapabilityOptions } from "./capability-contracts.js";
import type { captureReportReadScope } from "./report-read-scope.js";
import { interruptible } from "./async-request.js";

export interface ReportExportWorkerPort {
  post(command: ReportWorkerStart, ports: readonly ArchiveDeliveryPort[]): void;
  listen(observer: {
    message(value: unknown, ports: readonly ArchiveDeliveryPort[]): void;
    error(): void;
  }): () => void;
  terminate(): void;
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: PlatformError) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

/** One current committed feature capture and fresh Worker per export. Read scope
 * survives preparation and delivery; no credentials or passphrases enter here. */
export function createBrowserReportExportWorker(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  captureRead(
    context: SessionContext,
    request: ReportExportInput,
  ): ReturnType<typeof captureReportReadScope>;
  createWorker(): ReportExportWorkerPort;
  createChannel(): { port1: ArchiveDeliveryPort; port2: ArchiveDeliveryPort };
  createId(): string;
  now(): number;
}) {
  const bound = Object.freeze({ ...input.connection });
  input.scope.captureConnection(bound);
  let busy = false;
  return {
    async run(
      context: SessionContext,
      value: unknown,
      material: unknown,
      deliver: (
        offer: ArchiveDeliveryOffer,
        port: ArchiveDeliveryPort,
        signal: AbortSignal,
      ) => Promise<void>,
      options: CapabilityOptions = {},
    ) {
      const request = reportExportInputSchema.safeParse(value),
        key = recoveryKeyMaterialSchema.safeParse(material);
      if (!request.success || !key.success)
        throw platformError("invalid_input");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      busy = true;
      const controller = new AbortController();
      const ready = deferred<{
        notice: ReturnType<typeof requireReportWorkerReady>;
        port: ArchiveDeliveryPort;
      }>();
      const complete =
        deferred<Extract<ReportWorkerNotice, { state: "complete" }>>();
      const stopped = deferred<void>();
      let failure: PlatformError | undefined;
      let command: ReportWorkerStart | undefined;
      let worker: ReportExportWorkerPort | undefined;
      let channel: ReturnType<typeof input.createChannel> | undefined;
      let readScope: ReturnType<typeof captureReportReadScope> | undefined;
      let removeListener: (() => void) | undefined;
      let offeredPort: ArchiveDeliveryPort | undefined;
      let idle: ReturnType<typeof setTimeout> | undefined;
      let progressSequence = 0,
        offered = false,
        deliveryStarted = false,
        terminal = false;
      function requestCancellation() {
        if (!command) return;
        try {
          channel?.port1.postMessage({
            operation: "cancel",
            jobId: command.job.id,
          });
        } catch {
          /* Final termination also closes a lost peer. */
        }
      }
      function fail(error: unknown) {
        failure ??= archiveIndexFailure(error);
        controller.abort();
        ready.reject(failure);
        complete.reject(failure);
        requestCancellation();
      }
      const cancel = () => fail(platformError("cancelled"));
      function invalidateRead() {
        try {
          readScope?.assertActive();
        } catch (error) {
          fail(error);
        }
      }
      function active() {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (controller.signal.aborted)
          throw failure ?? platformError("cancelled");
        readScope?.assertActive();
      }
      function touch() {
        clearTimeout(idle);
        // Bound absence of real progress, not total report size or elapsed time.
        idle = setTimeout(() => fail(platformError("retry_later")), 120000);
      }
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        active();
        readScope = input.captureRead(context, request.data);
        readScope.signal.addEventListener("abort", invalidateRead, {
          once: true,
        });
        active();
        command = reportWorkerStartSchema.parse({
          operation: "start",
          job: {
            id: input.createId(),
            owner: context,
            createdAt: input.now(),
            state: "active",
          },
          input: request.data,
          key: key.data,
          createdAt: new Date(input.now()).toISOString(),
        });
        channel = input.createChannel();
        channel.port1.start();
        worker = input.createWorker();
        removeListener = worker.listen({
          message(value, ports) {
            try {
              const notice = reportWorkerNoticeSchema.parse(value);
              if (notice.jobId !== command!.job.id || terminal)
                throw platformError("recovery_invalid");
              if (notice.state === "failed") {
                if (ports.length) throw platformError("recovery_invalid");
                terminal = true;
                stopped.resolve();
                fail(notice.error);
                return;
              }
              if (controller.signal.aborted) {
                for (const port of ports) port.close();
                if (notice.state === "complete") {
                  terminal = true;
                  stopped.resolve();
                }
                return;
              }
              active();
              if (notice.state === "progress") {
                if (ports.length || notice.sequence !== progressSequence + 1)
                  throw platformError("recovery_invalid");
                progressSequence = notice.sequence;
                touch();
                return;
              }
              if (notice.state === "ready") {
                if (offered || ports.length !== 1)
                  throw platformError("recovery_invalid");
                const checked = requireReportWorkerReady(notice, command!);
                offered = true;
                offeredPort = ports[0]!;
                touch();
                ready.resolve({ notice: checked, port: offeredPort });
                return;
              }
              if (!offered || !deliveryStarted || ports.length)
                throw platformError("recovery_invalid");
              terminal = true;
              stopped.resolve();
              complete.resolve(notice);
              clearTimeout(idle);
            } catch (error) {
              for (const port of ports) port.close();
              fail(error);
            }
          },
          error() {
            terminal = true;
            stopped.resolve();
            fail(platformError("recovery_failed"));
          },
        });
        touch();
        worker.post(command, [channel.port2]);
        const result = await ready.promise;
        active();
        const registration = new AbortController(),
          timer = setTimeout(() => registration.abort(), 10000);
        const abortRegistration = () => registration.abort();
        controller.signal.addEventListener("abort", abortRegistration, {
          once: true,
        });
        try {
          deliveryStarted = true;
          await interruptible(
            deliver(result.notice.offer, result.port, controller.signal),
            registration.signal,
          );
          active();
        } catch (error) {
          throw controller.signal.aborted
            ? failure
            : registration.signal.aborted
              ? platformError("retry_later")
              : error;
        } finally {
          clearTimeout(timer);
          controller.signal.removeEventListener("abort", abortRegistration);
          registration.abort();
        }
        const finished = await complete.promise;
        active();
        return {
          delivery: finished.delivery,
          cleanup: finished.cleanup,
          bytes: result.notice.offer.bytes,
        };
      } catch (error) {
        fail(error);
        throw failure;
      } finally {
        clearTimeout(idle);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        readScope?.signal.removeEventListener("abort", invalidateRead);
        controller.abort();
        if (worker && !terminal) {
          requestCancellation();
          const deadline = new AbortController(),
            timer = setTimeout(() => deadline.abort(), 10000);
          try {
            await interruptible(stopped.promise, deadline.signal);
          } catch {
            /* Any pending native job is reclaimed after Worker termination. */
          } finally {
            clearTimeout(timer);
            deadline.abort();
          }
        }
        try {
          removeListener?.();
        } finally {
          try {
            worker?.terminate();
          } finally {
            try {
              channel?.port1.close();
              channel?.port2.close();
              offeredPort?.close();
            } finally {
              try {
                readScope?.dispose();
              } finally {
                busy = false;
              }
            }
          }
        }
      }
    },
  };
}
