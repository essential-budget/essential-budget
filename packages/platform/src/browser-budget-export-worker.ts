import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import {
  budgetExportInputSchema,
  budgetWorkerStartSchema,
  budgetWorkerNoticeSchema,
  requireBudgetWorkerRequest,
  requireBudgetWorkerReady,
  type BudgetWorkerStart,
  type BudgetWorkerNotice,
} from "@essential-budget/core/budget-export-worker";
import type { ArchiveDeliveryOffer } from "@essential-budget/core/archive-delivery";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { AdapterScope } from "./adapter-scope.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import type {
  BackupDownloadLeaseCapability,
  BackupExportMetadataCapability,
  CapabilityOptions,
} from "./capability-contracts.js";
import {
  createBackupDownloadSession,
  type HeldBackupDownload,
} from "./backup-download-session.js";
import { requireBackupExportContext } from "@essential-budget/core/backup-export-metadata";
import type { createHostedBackupDownload } from "./hosted-backup-download.js";
import { interruptible } from "./async-request.js";

export interface BudgetExportWorkerPort {
  post(command: BudgetWorkerStart, ports: readonly ArchiveDeliveryPort[]): void;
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
  // Errors can precede the consumer's next await during capture cleanup.
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

/** Parent-side generation-hold/Auth owner. One fresh Worker per export; no credentials or
 * passphrases cross its boundary. The caller starts delivery only after release. */
export function createBrowserBudgetExportWorker(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  leases: BackupDownloadLeaseCapability;
  metadata: BackupExportMetadataCapability;
  download: ReturnType<typeof createHostedBackupDownload>;
  createWorker(): BudgetExportWorkerPort;
  createChannel(): { port1: ArchiveDeliveryPort; port2: ArchiveDeliveryPort };
  createId(): string;
  now(): number;
}) {
  const captures = createBackupDownloadSession(input);
  const bound = Object.freeze({ ...input.connection });
  input.scope.captureConnection(bound);
  let busy = false;
  return {
    async run(
      context: SessionContext,
      value: unknown,
      deliver: (
        offer: ArchiveDeliveryOffer,
        port: ArchiveDeliveryPort,
        signal: AbortSignal,
      ) => Promise<void>,
      options: CapabilityOptions = {},
    ) {
      const request = budgetExportInputSchema.safeParse(value);
      if (!request.success) throw platformError("invalid_input");
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      busy = true;
      const controller = new AbortController(),
        ready = deferred<{
          notice: ReturnType<typeof requireBudgetWorkerReady>;
          port: ArchiveDeliveryPort;
        }>(),
        complete =
          deferred<Extract<BudgetWorkerNotice, { state: "complete" }>>(),
        stopped = deferred<void>();
      let failure: PlatformError | undefined,
        command: BudgetWorkerStart | undefined;
      let worker: BudgetExportWorkerPort | undefined;
      let channel: ReturnType<typeof input.createChannel> | undefined;
      let removeListener: (() => void) | undefined;
      let idle: ReturnType<typeof setTimeout> | undefined;
      let held: HeldBackupDownload | undefined;
      let requestSequence = 1,
        progressSequence = 0,
        requesting = false,
        offered = false,
        deliveryStarted = false,
        terminal = false;
      let offeredPort: ArchiveDeliveryPort | undefined;
      function fail(error: unknown) {
        failure ??= archiveIndexFailure(error);
        controller.abort();
        ready.reject(failure);
        complete.reject(failure);
        if (command) {
          try {
            channel?.port1.postMessage({
              operation: "cancel",
              jobId: command.job.id,
            });
          } catch {
            /* Final termination also closes a lost peer. */
          }
        }
      }
      const cancel = () => fail(platformError("cancelled"));
      function active() {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (controller.signal.aborted)
          throw failure ?? platformError("cancelled");
      }
      function touch() {
        clearTimeout(idle);
        // Idle bound only: real source, verification and delivery progress renew it.
        idle = setTimeout(() => fail(platformError("retry_later")), 120000);
      }
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      const rpcError = () => fail(platformError("recovery_failed"));
      function rpcMessage(event: Event) {
        if (controller.signal.aborted) return;
        try {
          active();
          if (!command || !held || offered || requesting)
            throw platformError("recovery_invalid");
          held.assertActive();
          const call = requireBudgetWorkerRequest(
            "data" in event ? event.data : undefined,
            command,
            requestSequence,
          );
          requesting = true;
          touch();
          void (async () => {
            let bytes: Uint8Array<ArrayBuffer> | undefined;
            try {
              if (call.operation === "metadata") {
                const result = await input.metadata.read(
                  context,
                  call.request,
                  { signal: controller.signal },
                );
                active();
                held?.assertActive();
                channel!.port1.postMessage({
                  jobId: call.jobId,
                  sequence: call.sequence,
                  state: "metadata",
                  result,
                });
              } else {
                bytes = await input.download.read(context, call.reference, {
                  signal: controller.signal,
                });
                active();
                held?.assertActive();
                channel!.port1.postMessage(
                  {
                    jobId: call.jobId,
                    sequence: call.sequence,
                    state: "download",
                    bytes,
                  },
                  [bytes.buffer],
                );
              }
              requestSequence++;
              requesting = false;
              touch();
            } catch (error) {
              fail(error);
            } finally {
              if (bytes?.byteLength) bytes.fill(0);
            }
          })();
        } catch (error) {
          fail(error);
        }
      }
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        active();
        const result = await captures.run(
          context,
          {
            operation: "begin",
            requestId: input.createId(),
            budgetId: request.data.budgetId,
            generationId: request.data.generationId,
          },
          async (capture) => {
            held = capture;
            const deadline = new AbortController(),
              timer = setTimeout(() => deadline.abort(), 10000),
              cancelRead = () => deadline.abort();
            capture.signal.addEventListener("abort", cancelRead, {
              once: true,
            });
            let captured;
            try {
              capture.assertActive();
              captured = requireBackupExportContext(
                capture.lease,
                await interruptible(
                  input.metadata.read(
                    context,
                    {
                      operation: "context",
                      downloadId: capture.lease.downloadId,
                      generationId: capture.lease.generationId,
                    },
                    { signal: deadline.signal },
                  ),
                  deadline.signal,
                ),
              );
              capture.assertActive();
            } catch (error) {
              capture.assertActive();
              throw deadline.signal.aborted
                ? platformError("retry_later")
                : error;
            } finally {
              clearTimeout(timer);
              capture.signal.removeEventListener("abort", cancelRead);
              deadline.abort();
            }
            capture.assertActive();
            command = budgetWorkerStartSchema.parse({
              operation: "start",
              job: {
                id: input.createId(),
                owner: context,
                createdAt: input.now(),
                state: "active",
              },
              lease: capture.lease,
              context: captured,
            });
            capture.signal.addEventListener("abort", cancel, { once: true });
            try {
              active();
              capture.assertActive();
              channel = input.createChannel();
              channel.port1.addEventListener("message", rpcMessage);
              channel.port1.addEventListener("messageerror", rpcError);
              channel.port1.start();
              worker = input.createWorker();
              removeListener = worker.listen({
                message(value, ports) {
                  try {
                    const notice = budgetWorkerNoticeSchema.parse(value);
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
                      if (
                        ports.length ||
                        notice.sequence !== progressSequence + 1
                      )
                        throw platformError("recovery_invalid");
                      progressSequence = notice.sequence;
                      touch();
                      return;
                    }
                    if (notice.state === "ready") {
                      if (offered || requesting || ports.length !== 1)
                        throw platformError("recovery_invalid");
                      const checked = requireBudgetWorkerReady(
                        notice,
                        command!,
                      );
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
              return await ready.promise;
            } finally {
              capture.signal.removeEventListener("abort", cancel);
              held = undefined;
            }
          },
          { signal: controller.signal },
        );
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
            deliver(
              result.value.notice.offer,
              result.value.port,
              controller.signal,
            ),
            registration.signal,
          );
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
          holdRelease: result.release,
        };
      } catch (error) {
        fail(error);
        throw failure;
      } finally {
        clearTimeout(idle);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        controller.abort();
        if (worker && !terminal) {
          if (command) {
            try {
              channel?.port1.postMessage({
                operation: "cancel",
                jobId: command.job.id,
              });
            } catch {
              /* Final termination owns the lost peer. */
            }
          }
          const deadline = new AbortController(),
            timer = setTimeout(() => deadline.abort(), 10000);
          try {
            await interruptible(stopped.promise, deadline.signal);
          } catch {
            /* Pending disk work is discoverable by the next owned-job sweep. */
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
            channel?.port1.removeEventListener("message", rpcMessage);
            channel?.port1.removeEventListener("messageerror", rpcError);
            channel?.port1.close();
            channel?.port2.close();
            offeredPort?.close();
            busy = false;
          }
        }
      }
    },
  };
}
