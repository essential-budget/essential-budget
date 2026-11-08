import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import {
  recoveryWorkerStartSchema,
  recoveryWorkerNoticeSchema,
  requireRecoveryWorkerRequest,
  requireRecoveryWorkerReply,
  requireRecoveryWorkerComplete,
  type RecoveryWorkerStart,
  type RecoveryWorkerRequest,
  type RecoveryWorkerNotice,
} from "@essential-budget/core/portable-recovery-worker";
import type { PortableManifest } from "@essential-budget/core/portable-manifest";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { AdapterScope } from "./adapter-scope.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import type { CapabilityOptions } from "./capability-contracts.js";
import type { HeldRestoreStage } from "./restore-stage-session.js";
import { interruptible } from "./async-request.js";

export interface PortableRecoveryWorkerPort {
  post(
    command: RecoveryWorkerStart,
    file: File,
    ports: readonly ArchiveDeliveryPort[],
  ): void;
  listen(observer: {
    message(value: unknown, ports: readonly ArchiveDeliveryPort[]): void;
    error(): void;
  }): () => void;
  terminate(): void;
}
export interface PortableRecoveryConsumer {
  manifest(
    value: PortableManifest,
    signal: AbortSignal,
  ): Promise<HeldRestoreStage>;
  append(
    request: Extract<RecoveryWorkerRequest, { operation: "append" }>["request"],
    signal: AbortSignal,
  ): Promise<void>;
  rowsReady(signal: AbortSignal): Promise<void>;
  image(
    request: Extract<RecoveryWorkerRequest, { operation: "image" }>,
    signal: AbortSignal,
  ): Promise<void>;
}
type RecoveryInput = {
  file: unknown;
  passphrase: unknown;
} & (
  | { phase: "stage" }
  | { phase: "images"; stageId: string; expected: PortableManifest }
);
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: PlatformError) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

/** One selected File per disposable Worker. The current session owns all effects;
 * passphrases stay in this invocation and the Worker start message only. */
export function createBrowserPortableRecoveryWorker(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  createWorker(): PortableRecoveryWorkerPort;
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
      value: RecoveryInput,
      consumer: PortableRecoveryConsumer,
      options: CapabilityOptions = {},
    ) {
      input.scope.captureConnection(bound);
      const lifetime = input.scope.captureSession(context).signal;
      if (lifetime.aborted || options.signal?.aborted)
        throw platformError("cancelled");
      if (!(value.file instanceof File)) throw platformError("invalid_input");
      const command = recoveryWorkerStartSchema.safeParse({
        operation: "start",
        job: {
          id: input.createId(),
          owner: context,
          createdAt: input.now(),
          state: "active",
        },
        passphrase: value.passphrase,
        phase: value.phase,
        ...(value.phase === "images"
          ? { stageId: value.stageId, expected: value.expected }
          : {}),
      });
      if (!command.success) throw platformError("invalid_input");
      if (busy) throw platformError("retry_later");
      busy = true;
      const owner = new AbortController(),
        complete =
          deferred<Extract<RecoveryWorkerNotice, { state: "complete" }>>(),
        stopped = deferred<void>();
      let failure: PlatformError | undefined,
        held: HeldRestoreStage | undefined,
        manifest: PortableManifest | undefined;
      let worker: PortableRecoveryWorkerPort | undefined,
        channel: ReturnType<typeof input.createChannel> | undefined,
        remove: (() => void) | undefined;
      let idle: ReturnType<typeof setTimeout> | undefined,
        requesting = false,
        terminal = false,
        images = 0,
        sequence = 1,
        progressSequence = 0;
      let phase: "manifest" | "rows" | "images" = "manifest";
      const signals = options.signal ? [lifetime, options.signal] : [lifetime];
      function cancelPeer() {
        try {
          channel?.port1.postMessage({
            operation: "cancel",
            jobId: command.data!.job.id,
          });
        } catch {
          /* Final termination owns a lost peer. */
        }
      }
      function fail(error: unknown) {
        failure ??= archiveIndexFailure(error);
        owner.abort();
        clearTimeout(idle);
        complete.reject(failure);
        cancelPeer();
      }
      const cancel = () => fail(platformError("cancelled"));
      const rpcError = () => fail(platformError("recovery_failed"));
      function active() {
        input.scope.captureConnection(bound);
        input.scope.captureSession(context);
        if (owner.signal.aborted) throw failure ?? platformError("cancelled");
        held?.assertActive();
      }
      function touch(unlocking = false) {
        clearTimeout(idle);
        // The existing key-unlock bound covers synchronous scrypt. All other
        // deadlines are idle/per-effect bounds, never total archive quotas.
        idle = setTimeout(
          () => fail(platformError("retry_later")),
          unlocking ? 120000 : 10000,
        );
      }
      function rpcMessage(event: Event) {
        let bytes: Uint8Array | undefined;
        try {
          const value: unknown = "data" in event ? event.data : undefined;
          // Take ownership before every validation, including port rejection.
          if (
            typeof value === "object" &&
            value !== null &&
            "bytes" in value &&
            value.bytes instanceof Uint8Array
          )
            bytes = value.bytes;
          if (
            "ports" in event &&
            Array.isArray(event.ports) &&
            event.ports.length
          ) {
            for (const port of event.ports) port.close();
            throw platformError("recovery_invalid");
          }
          active();
          if (terminal || requesting) throw platformError("recovery_invalid");
          const request = requireRecoveryWorkerRequest(
            value,
            command.data!,
            sequence,
            phase,
            held?.stageId,
          );
          requesting = true;
          touch();
          const owned = bytes;
          bytes = undefined;
          void (async () => {
            const timer = setTimeout(
              () => fail(platformError("retry_later")),
              10000,
            );
            const erase = () => {
              if (owned?.byteLength) owned.fill(0);
            };
            owner.signal.addEventListener("abort", erase, { once: true });
            try {
              let stageId: string | undefined;
              if (request.operation === "manifest") {
                const admitted = await interruptible(
                  consumer.manifest(request.manifest, owner.signal),
                  owner.signal,
                );
                active();
                admitted.assertActive();
                if (admitted.signal.aborted) throw platformError("cancelled");
                held = admitted;
                held.signal.addEventListener("abort", cancel, { once: true });
                stageId = admitted.stageId;
                manifest = request.manifest;
                phase = "rows";
              } else if (request.operation === "append") {
                await interruptible(
                  consumer.append(request.request, owner.signal),
                  owner.signal,
                );
              } else if (request.operation === "rows-ready") {
                await interruptible(
                  consumer.rowsReady(owner.signal),
                  owner.signal,
                );
                phase = "images";
              } else {
                if (!manifest || images >= manifest.imageCount)
                  throw platformError("recovery_invalid");
                await interruptible(
                  consumer.image(request, owner.signal),
                  owner.signal,
                );
                images++;
              }
              active();
              const reply = requireRecoveryWorkerReply(
                {
                  jobId: request.jobId,
                  sequence: request.sequence,
                  ...(stageId
                    ? { state: "accepted", stageId }
                    : { state: "acknowledged" }),
                },
                request,
                command.data!,
              );
              channel!.port1.postMessage(reply);
              sequence++;
              requesting = false;
              touch();
            } catch (error) {
              fail(error);
            } finally {
              clearTimeout(timer);
              owner.signal.removeEventListener("abort", erase);
              erase();
            }
          })();
        } catch (error) {
          if (bytes?.byteLength) bytes.fill(0);
          fail(error);
        }
      }
      try {
        for (const signal of signals) {
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        }
        active();
        channel = input.createChannel();
        channel.port1.addEventListener("message", rpcMessage);
        channel.port1.addEventListener("messageerror", rpcError);
        channel.port1.start();
        worker = input.createWorker();
        remove = worker.listen({
          message(value, ports) {
            try {
              if (ports.length) throw platformError("recovery_invalid");
              const notice = recoveryWorkerNoticeSchema.parse(value);
              if (notice.jobId !== command.data!.job.id || terminal)
                throw platformError("recovery_invalid");
              if (notice.state === "failed") {
                terminal = true;
                stopped.resolve();
                fail(notice.error);
                return;
              }
              if (owner.signal.aborted) {
                if (notice.state === "complete") {
                  terminal = true;
                  stopped.resolve();
                }
                return;
              }
              active();
              if (notice.state === "progress") {
                if (notice.sequence !== progressSequence + 1)
                  throw platformError("recovery_invalid");
                progressSequence = notice.sequence;
                touch(notice.phase === "unlocking");
                return;
              }
              if (requesting || phase !== "images" || !manifest)
                throw platformError("recovery_invalid");
              if (
                command.data!.phase === "images" &&
                images !== manifest.imageCount
              )
                throw platformError("recovery_invalid");
              const checked = requireRecoveryWorkerComplete(
                notice,
                command.data!.job.id,
                manifest,
              );
              terminal = true;
              stopped.resolve();
              clearTimeout(idle);
              complete.resolve(checked);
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
        worker.post(command.data, value.file, [channel.port2]);
        const result = await complete.promise;
        active();
        return result;
      } catch (error) {
        fail(error);
        throw failure;
      } finally {
        clearTimeout(idle);
        for (const signal of signals)
          signal.removeEventListener("abort", cancel);
        held?.signal.removeEventListener("abort", cancel);
        owner.abort();
        if (worker && !terminal) {
          cancelPeer();
          const deadline = new AbortController(),
            timer = setTimeout(() => deadline.abort(), 10000);
          try {
            await interruptible(stopped.promise, deadline.signal);
          } catch {
            /* Interrupted disk cleanup remains discoverable by the owned-job sweep. */
          } finally {
            clearTimeout(timer);
            deadline.abort();
          }
        }
        try {
          remove?.();
        } finally {
          try {
            worker?.terminate();
          } finally {
            channel?.port1.removeEventListener("message", rpcMessage);
            channel?.port1.removeEventListener("messageerror", rpcError);
            channel?.port1.close();
            channel?.port2.close();
            busy = false;
          }
        }
      }
    },
  };
}
