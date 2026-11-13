import {
  reportWorkerStartSchema,
  reportWorkerCancelSchema,
  type ReportWorkerNotice,
} from "@essential-budget/core/report-export-worker";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { openReportCsvDocument } from "./report-csv.js";
import { openReportWorkbookDocument } from "./report-workbook.js";
import { openBrowserReportArchive } from "./browser-report-archive.js";
import { serveArchiveDelivery } from "./archive-delivery-source.js";
import type { ArchiveDeliveryPort } from "./archive-delivery-ports.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Disposable report Worker. The parent owns feature read permission and session
 * lifetime; this owner creates documents, stages only ciphertext, verifies every
 * byte and retains the archive until its one-use delivery ends. */
export async function runReportExportWorker(input: {
  command: unknown;
  environment: ArchiveJobEnvironment;
  control: ArchiveDeliveryPort;
  signal: AbortSignal;
  createChannel(): { port1: ArchiveDeliveryPort; port2: ArchiveDeliveryPort };
  post(
    notice: ReportWorkerNotice,
    ports?: readonly ArchiveDeliveryPort[],
  ): void;
  now(): number;
}) {
  const command = reportWorkerStartSchema.parse(input.command);
  const controller = new AbortController();
  let failure: PlatformError | undefined;
  let owned: Awaited<ReturnType<typeof openBrowserReportArchive>> | undefined;
  let channel: ReturnType<typeof input.createChannel> | undefined;
  let cleanup: "complete" | "pending" | "foreign" = "pending";
  let sequence = 0,
    lastProgress = -Infinity;
  function stop(error: unknown) {
    failure ??= archiveIndexFailure(error);
    controller.abort();
  }
  const cancel = () => stop(platformError("cancelled"));
  const messageError = () => stop(platformError("recovery_failed"));
  function message(event: Event) {
    const parsed = reportWorkerCancelSchema.safeParse(
      "data" in event ? event.data : undefined,
    );
    if (parsed.success && parsed.data.jobId === command.job.id) cancel();
    else stop(platformError("recovery_invalid"));
  }
  function active() {
    if (controller.signal.aborted) throw failure ?? platformError("cancelled");
  }
  function progress() {
    active();
    const now = input.now();
    if (now - lastProgress < 500) return;
    lastProgress = now;
    input.post({
      jobId: command.job.id,
      state: "progress",
      sequence: ++sequence,
    });
  }
  input.control.addEventListener("message", message);
  input.control.addEventListener("messageerror", messageError);
  input.signal.addEventListener("abort", cancel, { once: true });
  try {
    if (input.signal.aborted) cancel();
    active();
    input.control.start();
    const captured = command.input;
    const document =
      captured.kind === "csv"
        ? openReportCsvDocument({
            table: captured.table,
            signal: controller.signal,
          })
        : await openReportWorkbookDocument({
            table: captured.table,
            labels: captured.labels,
            signal: controller.signal,
            progress,
          });
    try {
      active();
      owned = await openBrowserReportArchive(
        input.environment,
        command.job,
        {
          key: command.key,
          createdAt: command.createdAt,
          document: { kind: captured.kind, title: captured.table.title },
          read: document.read,
          progress,
        },
        controller.signal,
      );
    } finally {
      document.dispose();
    }
    active();
    channel = input.createChannel();
    const source = owned.source;
    const offer = {
      id: command.job.id,
      kind: "report" as const,
      bytes: owned.byteLength,
    };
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
    void serving.catch(() => {});
    input.post(
      {
        jobId: command.job.id,
        state: "ready",
        kind: captured.kind,
        offer,
        receipt: owned.receipt,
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
    input.signal.removeEventListener("abort", cancel);
    input.control.removeEventListener("message", message);
    input.control.removeEventListener("messageerror", messageError);
    input.control.close();
    channel?.port1.close();
    channel?.port2.close();
    if (owned && cleanup === "pending") await owned.dispose();
  }
}
