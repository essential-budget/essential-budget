import {
  budgetWorkerStartSchema,
  budgetWorkerCancelSchema,
  requireBudgetWorkerReply,
  type BudgetWorkerNotice,
  type BudgetWorkerRequest,
  type BudgetWorkerReply,
} from "@essential-budget/core/budget-export-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { openBrowserPortableExport } from "./browser-portable-export.js";
import { serveArchiveDelivery } from "./archive-delivery-source.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** One disposable archive Worker. The parent owns current Auth and the generation hold;
 * this side owns ciphertext storage, full verification and download lifetime. */
export async function runBudgetExportWorker(input: {
  command: unknown;
  environment: ArchiveJobEnvironment;
  rpc: ArchiveDeliveryPort;
  signal: AbortSignal;
  createChannel(): { port1: ArchiveDeliveryPort; port2: ArchiveDeliveryPort };
  post(
    notice: BudgetWorkerNotice,
    ports?: readonly ArchiveDeliveryPort[],
  ): void;
  createId(): string;
  now(): number;
}) {
  const command = budgetWorkerStartSchema.parse(input.command),
    controller = new AbortController();
  let failure: PlatformError | undefined;
  let sequence = 0,
    progressSequence = 0,
    lastProgress = -Infinity;
  let pending:
    | {
        request: BudgetWorkerRequest;
        resolve(reply: BudgetWorkerReply): void;
        reject(error: PlatformError): void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  function erase(value: unknown) {
    if (
      typeof value === "object" &&
      value !== null &&
      "bytes" in value &&
      value.bytes instanceof Uint8Array &&
      value.bytes.buffer instanceof ArrayBuffer
    )
      value.bytes.fill(0);
  }
  function stop(error: unknown) {
    failure ??= archiveIndexFailure(error);
    controller.abort();
    const current = pending;
    pending = undefined;
    clearTimeout(current?.timer);
    current?.reject(failure);
  }
  const cancel = () => stop(platformError("cancelled"));
  const messageError = () => stop(platformError("recovery_failed"));
  function message(event: Event) {
    const value: unknown = "data" in event ? event.data : undefined;
    const cancellation = budgetWorkerCancelSchema.safeParse(value);
    if (cancellation.success && cancellation.data.jobId === command.job.id) {
      cancel();
      return;
    }
    const current = pending;
    if (!current || controller.signal.aborted) {
      erase(value);
      stop(platformError("recovery_invalid"));
      return;
    }
    try {
      const reply = requireBudgetWorkerReply(value, current.request);
      clearTimeout(current.timer);
      pending = undefined;
      if (reply.state === "failed") current.reject(reply.error);
      else current.resolve(reply);
    } catch (error) {
      erase(value);
      stop(error);
    }
  }
  function exchange(
    action:
      | Omit<
          Extract<BudgetWorkerRequest, { operation: "metadata" }>,
          "jobId" | "sequence"
        >
      | Omit<
          Extract<BudgetWorkerRequest, { operation: "download" }>,
          "jobId" | "sequence"
        >,
  ) {
    if (controller.signal.aborted)
      return Promise.reject(failure ?? platformError("cancelled"));
    if (pending) return Promise.reject(platformError("recovery_invalid"));
    const request = { ...action, jobId: command.job.id, sequence: ++sequence };
    return new Promise<BudgetWorkerReply>((resolve, reject) => {
      pending = {
        request,
        resolve,
        reject,
        timer: setTimeout(() => stop(platformError("retry_later")), 10000),
      };
      try {
        input.rpc.postMessage(request);
      } catch (error) {
        stop(error);
      }
    });
  }
  function progress() {
    const now = input.now();
    if (now - lastProgress < 500) return;
    lastProgress = now;
    input.post({
      jobId: command.job.id,
      state: "progress",
      sequence: ++progressSequence,
    });
  }
  input.rpc.addEventListener("message", message);
  input.rpc.addEventListener("messageerror", messageError);
  input.signal.addEventListener("abort", cancel, { once: true });
  if (input.signal.aborted) cancel();
  input.rpc.start();
  let owned: Awaited<ReturnType<typeof openBrowserPortableExport>> | undefined;
  let channel: ReturnType<typeof input.createChannel> | undefined;
  let cleanup: "complete" | "pending" | "foreign" = "pending";
  try {
    const held = {
      lease: command.lease,
      signal: controller.signal,
      assertActive() {
        if (controller.signal.aborted)
          throw failure ?? platformError("cancelled");
      },
    };
    held.assertActive();
    owned = await openBrowserPortableExport(
      input.environment,
      command.job,
      {
        held,
        createId: input.createId,
        progress,
        async metadata(request) {
          if (request.operation === "context") return command.context;
          const reply = await exchange({ operation: "metadata", request });
          if (reply.state !== "metadata")
            throw platformError("recovery_invalid");
          return reply.result;
        },
        async download(reference) {
          const reply = await exchange({ operation: "download", reference });
          if (reply.state !== "download")
            throw platformError("recovery_invalid");
          return reply.bytes;
        },
      },
      controller.signal,
    );
    held.assertActive();
    channel = input.createChannel();
    const offer = { id: command.job.id, bytes: owned.byteLength };
    const source = owned.source;
    const serving = serveArchiveDelivery({
      offer,
      source: {
        byteLength: source.byteLength,
        async read(range, signal) {
          const bytes = await source.read(range, signal);
          progress();
          return bytes;
        },
      },
      port: channel.port1,
      signal: controller.signal,
    });
    // Attach rejection immediately, including if transferring the port fails.
    void serving.catch(() => {});
    input.post(
      {
        jobId: command.job.id,
        state: "ready",
        offer,
        manifest: owned.manifest,
      },
      [channel.port2],
    );
    const delivery = await serving;
    cleanup = await owned.dispose();
    input.post({ jobId: command.job.id, state: "complete", delivery, cleanup });
  } catch (error) {
    stop(error);
    throw failure;
  } finally {
    controller.abort();
    clearTimeout(pending?.timer);
    pending?.reject(failure ?? platformError("cancelled"));
    pending = undefined;
    input.signal.removeEventListener("abort", cancel);
    input.rpc.removeEventListener("message", message);
    input.rpc.removeEventListener("messageerror", messageError);
    input.rpc.close();
    channel?.port1.close();
    channel?.port2.close();
    if (owned && cleanup === "pending") await owned.dispose();
  }
}
