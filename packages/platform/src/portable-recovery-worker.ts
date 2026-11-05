import {
  recoveryWorkerStartSchema,
  recoveryWorkerCancelSchema,
  recoveryWorkerRequestSchema,
  requireRecoveryWorkerReply,
  requireSameRecoveryManifest,
  type RecoveryWorkerRequest,
  type RecoveryWorkerReply,
  type RecoveryWorkerNotice,
} from "@essential-budget/core/portable-recovery-worker";
import { restoreAppendRequests } from "@essential-budget/core/restore-staging";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  openBrowserArchiveSelection,
  type ArchiveSelectionEnvironment,
} from "./browser-archive-selection.js";
import { indexBrowserArchiveSelection } from "./browser-archive-catalog.js";
import { recoverPortableArchive } from "./portable-recovery.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";

type Action<T> = T extends { operation: string }
  ? Omit<T, "jobId" | "sequence">
  : never;
type ProgressPhase = Extract<
  RecoveryWorkerNotice,
  { state: "progress" }
>["phase"];
/** A disposable Worker verifies one selected file. Auth and SQL stay in its parent;
 * only the image pass can transfer verified image copies for scoped publication. */
export async function runPortableRecoveryWorker(input: {
  command: unknown;
  file: unknown;
  environment: ArchiveSelectionEnvironment;
  rpc: ArchiveDeliveryPort;
  signal: AbortSignal;
  validateImage(bytes: Uint8Array, mime: string): Promise<unknown>;
  post(notice: RecoveryWorkerNotice): void;
  now(): number;
}) {
  const parsed = recoveryWorkerStartSchema.safeParse(input.command);
  if (!parsed.success) throw platformError("invalid_input");
  const command = parsed.data,
    owner = new AbortController();
  let failure: PlatformError | undefined;
  let sequence = 0,
    progressSequence = 0,
    lastProgress = -Infinity;
  let lastPhase: ProgressPhase | undefined, stageId: string | undefined;
  let pending:
    | {
        request: Pick<
          RecoveryWorkerRequest,
          "operation" | "jobId" | "sequence"
        >;
        resolve(value: RecoveryWorkerReply): void;
        reject(error: PlatformError): void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let selected:
    Awaited<ReturnType<typeof openBrowserArchiveSelection>> | undefined;
  const cleanup: { state: "complete" | "pending" | "foreign" } = {
    state: "pending",
  };
  function stop(error: unknown) {
    failure ??= archiveIndexFailure(error);
    owner.abort();
    const current = pending;
    pending = undefined;
    clearTimeout(current?.timer);
    current?.reject(failure);
  }
  function active() {
    if (owner.signal.aborted) throw failure ?? platformError("cancelled");
  }
  const cancel = () => stop(platformError("cancelled"));
  const messageError = () => stop(platformError("recovery_failed"));
  function message(event: Event) {
    try {
      if (
        "ports" in event &&
        Array.isArray(event.ports) &&
        event.ports.length
      ) {
        for (const port of event.ports) port.close();
        throw platformError("recovery_invalid");
      }
      const value: unknown = "data" in event ? event.data : undefined;
      const cancelled = recoveryWorkerCancelSchema.safeParse(value);
      if (cancelled.success && cancelled.data.jobId === command.job.id) {
        cancel();
        return;
      }
      const current = pending;
      if (!current || owner.signal.aborted)
        throw platformError("recovery_invalid");
      const reply = requireRecoveryWorkerReply(value, current.request, command);
      clearTimeout(current.timer);
      pending = undefined;
      if (reply.state === "failed") current.reject(reply.error);
      else current.resolve(reply);
    } catch {
      stop(platformError("recovery_invalid"));
    }
  }
  function exchange(
    action: Action<RecoveryWorkerRequest>,
    transfer: readonly ArrayBuffer[] = [],
  ) {
    active();
    if (pending) throw platformError("recovery_invalid");
    const request = recoveryWorkerRequestSchema.parse({
      ...action,
      jobId: command.job.id,
      sequence: ++sequence,
    });
    return new Promise<RecoveryWorkerReply>((resolve, reject) => {
      pending = {
        request: {
          operation: request.operation,
          jobId: request.jobId,
          sequence: request.sequence,
        },
        resolve,
        reject,
        timer: setTimeout(() => stop(platformError("retry_later")), 10000),
      };
      try {
        input.rpc.postMessage(request, [...transfer]);
      } catch (error) {
        stop(error);
      }
    });
  }
  function progress(phase: ProgressPhase) {
    active();
    const now = input.now();
    if (phase === lastPhase && now - lastProgress < 500) return;
    lastProgress = now;
    lastPhase = phase;
    input.post({
      jobId: command.job.id,
      state: "progress",
      sequence: ++progressSequence,
      phase,
    });
  }
  input.rpc.addEventListener("message", message);
  input.rpc.addEventListener("messageerror", messageError);
  input.signal.addEventListener("abort", cancel, { once: true });
  if (input.signal.aborted) cancel();
  input.rpc.start();
  try {
    active();
    selected = await openBrowserArchiveSelection(
      input.environment,
      command.job,
      input.file,
      owner.signal,
      (value) => progress(value.phase),
    );
    progress("indexing");
    const source = selected.source;
    let indexing = true;
    const catalog = await indexBrowserArchiveSelection({
      ...selected,
      source: {
        ...source,
        async read(range, signal) {
          const bytes = await source.read(range, signal);
          if (indexing) progress("indexing");
          return bytes;
        },
      },
    });
    indexing = false;
    progress("unlocking");
    const result = await recoverPortableArchive({
      catalog: {
        ...catalog,
        async dispose() {
          cleanup.state = await catalog.dispose();
          return cleanup.state;
        },
      },
      passphrase: command.passphrase,
      signal: owner.signal,
      validateImage: input.validateImage,
      async manifest(manifest) {
        if (command.phase === "images")
          requireSameRecoveryManifest(command.expected, manifest);
        const reply = await exchange({ operation: "manifest", manifest });
        if (reply.state !== "accepted") throw platformError("recovery_invalid");
        stageId = reply.stageId;
        progress("rows");
      },
      async *part({ part, plaintext }) {
        active();
        if (!stageId) throw platformError("recovery_invalid");
        if (part.kind === "data") {
          progress("rows");
          if (command.phase === "stage")
            for (const request of restoreAppendRequests(
              stageId,
              part,
              plaintext,
            )) {
              if (request.operation !== "append")
                throw platformError("recovery_invalid");
              const reply = await exchange({ operation: "append", request });
              if (reply.state !== "acknowledged")
                throw platformError("recovery_invalid");
              progress("rows");
              yield;
            }
        } else {
          progress("images");
          if (command.phase === "images") {
            const bytes = plaintext.slice();
            try {
              const reply = await exchange(
                { operation: "image", part, bytes },
                [bytes.buffer],
              );
              if (reply.state !== "acknowledged")
                throw platformError("recovery_invalid");
            } finally {
              if (bytes.byteLength) bytes.fill(0);
            }
          }
        }
        yield;
      },
      async *rowsReady() {
        const reply = await exchange({ operation: "rows-ready" });
        if (reply.state !== "acknowledged")
          throw platformError("recovery_invalid");
        progress("images");
        yield;
      },
    });
    active();
    input.post({
      jobId: command.job.id,
      state: "complete",
      ...result,
      cleanup: cleanup.state,
    });
    return { ...result, cleanup: cleanup.state };
  } catch (error) {
    stop(error);
    throw failure;
  } finally {
    owner.abort();
    clearTimeout(pending?.timer);
    pending?.reject(failure ?? platformError("cancelled"));
    pending = undefined;
    input.signal.removeEventListener("abort", cancel);
    input.rpc.removeEventListener("message", message);
    input.rpc.removeEventListener("messageerror", messageError);
    input.rpc.close();
    if (selected && cleanup.state !== "complete") await selected.dispose();
  }
}
