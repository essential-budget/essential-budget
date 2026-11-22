import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { instantSchema } from "@essential-budget/core/primitives";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { recoveryKeyMaterialSchema } from "@essential-budget/core/recovery-keys";
import { reportDocumentMetadataSchema } from "@essential-budget/core/report-archive";
import { openBrowserArchiveJob } from "./browser-archive-job.js";
import { encryptReportDocument } from "./report-encryption.js";
import { writeReportArchive } from "./report-archive-write.js";
import { verifyReportArchive } from "./report-archive-read.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Dedicated disposable Worker only. Keep the returned owner alive through
 * separately authorized delivery; dispose and terminate the Worker afterward.
 * The only staged document bytes are encrypted. A report is not a recovery set. */
export async function openBrowserReportArchive(
  environment: ArchiveJobEnvironment,
  jobInput: unknown,
  input: {
    key: unknown;
    createdAt: unknown;
    document: unknown;
    read(signal: AbortSignal): Promise<unknown>;
    progress?(): void;
  },
  lifetime: AbortSignal,
) {
  if (lifetime.aborted) throw platformError("cancelled");
  let key: ReturnType<typeof recoveryKeyMaterialSchema.parse>;
  let document: ReturnType<typeof reportDocumentMetadataSchema.parse>;
  let createdAt: string;
  try {
    key = recoveryKeyMaterialSchema.parse(input.key);
    document = reportDocumentMetadataSchema.parse(input.document);
    createdAt = instantSchema.parse(input.createdAt);
  } catch {
    throw platformError("invalid_input");
  }
  const read = input.read.bind(input);
  const progress = input.progress?.bind(input);
  const job = await openBrowserArchiveJob(environment, jobInput, lifetime);
  try {
    const staging = await job.openWriter("parts.bin");
    const encrypted = await encryptReportDocument({
      recipient: key.recipient,
      signal: job.signal,
      read,
      async emit(bytes, signal) {
        await staging.append(bytes, signal);
        progress?.();
      },
    });
    if ((await staging.seal(job.signal)) !== encrypted.ciphertextBytes)
      throw platformError("recovery_failed");
    const source = await job.openSource("parts.bin");
    const archive = await job.openWriter("archive.zip");
    let receipt: Awaited<ReturnType<typeof writeReportArchive>>;
    let closed: boolean;
    try {
      receipt = await writeReportArchive({
        key,
        document: { ...document, ...encrypted },
        createdAt,
        source,
        signal: job.signal,
        async emit(bytes, signal) {
          await archive.append(bytes, signal);
          progress?.();
        },
      });
    } finally {
      closed = (await source.dispose()) === "confirmed";
    }
    if (!closed) throw platformError("retry_later");
    if ((await archive.seal(job.signal)) !== receipt.bytes)
      throw platformError("recovery_failed");
    const complete = await job.openSource("archive.zip");
    await verifyReportArchive({
      source: {
        byteLength: complete.byteLength,
        async read(range, signal) {
          const bytes = await complete.read(range, signal);
          progress?.();
          return bytes;
        },
      },
      receipt,
      signal: job.signal,
    });
    if (lifetime.aborted || job.signal.aborted)
      throw platformError("cancelled");
    return Object.freeze({
      byteLength: receipt.bytes,
      receipt,
      source: complete,
      get signal(): AbortSignal {
        return job.signal;
      },
      dispose: job.dispose,
    });
  } catch (error) {
    // Native I/O invalidates the job before a streaming layer can observe the
    // concrete failure. Preserve only the validated internal reason.
    const native = platformErrorSchema.safeParse(job.signal.reason);
    const failure = archiveIndexFailure(native.success ? native.data : error);
    await job.dispose();
    throw lifetime.aborted ? platformError("cancelled") : failure;
  }
}
