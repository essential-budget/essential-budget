import { archiveStorageChunkBytes } from "@essential-budget/core/archive-storage";
import { countSchema } from "@essential-budget/core/primitives";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import {
  encodePortableZipEnd,
  capturePortableZipInput,
} from "@essential-budget/core/portable-zip";
import {
  archiveReceiptBytesFor,
  encodeArchiveReceipt,
} from "@essential-budget/core/archive-receipt";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import { openBrowserArchiveJob } from "./browser-archive-job.js";
import { writePortableZipEntry } from "./portable-zip.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Dedicated-Worker-only provisional archive assembly. Directory records go
 * directly to disk. finish supplies an exclusive source for complete validation;
 * it does not authenticate contents or authorize publication/download. */
export async function openBrowserArchiveWriter(
  environment: ArchiveJobEnvironment,
  jobInput: unknown,
  lifetime: AbortSignal,
) {
  const job = await openBrowserArchiveJob(environment, jobInput, lifetime);
  return createBrowserArchiveWriter(job, lifetime);
}

/** Compose over an already owned job so encrypted personal descriptor storage and
 * ZIP assembly share the same exclusive lifetime and cleanup responsibility. */
export async function createBrowserArchiveWriter(
  job: Awaited<ReturnType<typeof openBrowserArchiveJob>>,
  lifetime: AbortSignal,
) {
  let entries = 0,
    busy = false,
    finished = false,
    failed = false;
  async function fail(error: unknown, signal: AbortSignal): Promise<never> {
    failed = true;
    const failure =
      signal.aborted || lifetime.aborted
        ? platformError("cancelled")
        : archiveIndexFailure(error);
    await job.dispose();
    throw failure;
  }
  function admit(signal: AbortSignal) {
    if (failed || signal.aborted || job.signal.aborted)
      throw platformError("cancelled");
    if (busy) throw platformError("retry_later");
    if (finished) throw platformError("file_in_use");
    busy = true;
  }
  let archive: Awaited<ReturnType<typeof job.openWriter>>,
    directory: Awaited<ReturnType<typeof job.openWriter>>,
    receipts: Awaited<ReturnType<typeof job.openWriter>>;
  try {
    [archive, directory, receipts] = await Promise.all([
      job.openWriter("archive.zip"),
      job.openWriter("directory.bin"),
      job.openWriter("receipts.bin"),
    ]);
  } catch (error) {
    return fail(error, lifetime);
  }
  return Object.freeze({
    get signal(): AbortSignal {
      return job.signal;
    },
    dispose: job.dispose,
    async append(name: unknown, bytes: unknown, signal: AbortSignal) {
      admit(signal);
      try {
        const next = countSchema.parse(entries + 1);
        let captured: ReturnType<typeof capturePortableZipInput>;
        try {
          captured = capturePortableZipInput({
            name,
            bytes,
            offset: archive.bytes,
          });
        } catch {
          throw platformError("invalid_input");
        }
        const sha256 = await portableBytesSha256(captured.bytes);
        const result = await writePortableZipEntry(
          {
            name: captured.name,
            bytes: captured.bytes,
            offset: captured.offset,
          },
          async (chunk) => {
            await archive.append(chunk, signal);
          },
          signal,
        );
        await directory.append(result.central, signal);
        await receipts.append(
          encodeArchiveReceipt({
            name: captured.name,
            bytes: captured.bytes.length,
            sha256,
          }),
          signal,
        );
        entries = next;
      } catch (error) {
        return fail(error, signal);
      } finally {
        busy = false;
      }
    },
    async finish(signal: AbortSignal) {
      admit(signal);
      try {
        if (entries === 0) throw platformError("invalid_input");
        const offset = archive.bytes;
        const [bytes, receiptBytes] = await Promise.all([
          directory.seal(signal),
          receipts.seal(signal),
        ]);
        if (receiptBytes !== archiveReceiptBytesFor(entries))
          throw platformError("recovery_failed");
        const source = await job.openSource("directory.bin");
        let closed: boolean;
        try {
          if (source.byteLength !== bytes)
            throw platformError("recovery_failed");
          for (let at = 0; at < bytes;) {
            const length = Math.min(archiveStorageChunkBytes, bytes - at);
            await archive.append(
              await source.read(
                {
                  offset: at,
                  length,
                },
                signal,
              ),
              signal,
            );
            at += length;
          }
        } finally {
          closed = (await source.dispose()) === "confirmed";
        }
        if (!closed) throw platformError("retry_later");
        await archive.append(
          encodePortableZipEnd({ entries, offset, bytes }),
          signal,
        );
        const byteLength = await archive.seal(signal);
        const [archiveSource, receiptSource] = await Promise.all([
          job.openSource("archive.zip"),
          job.openSource("receipts.bin"),
        ]);
        if (
          archiveSource.byteLength !== byteLength ||
          receiptSource.byteLength !== receiptBytes
        )
          throw platformError("recovery_failed");
        if (signal.aborted || job.signal.aborted)
          throw platformError("cancelled");
        finished = true;
        return Object.freeze({
          entries,
          byteLength,
          source: archiveSource,
          receipts: receiptSource,
          reserveName: job.reserve,
        });
      } catch (error) {
        return fail(error, signal);
      } finally {
        busy = false;
      }
    },
  });
}
