import { archiveStorageChunkBytes } from "@essential-budget/core/archive-storage";
import { countSchema } from "@essential-budget/core/primitives";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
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
    directory: Awaited<ReturnType<typeof job.openWriter>>;
  try {
    [archive, directory] = await Promise.all([
      job.openWriter("archive.zip"),
      job.openWriter("directory.bin"),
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
        const result = await writePortableZipEntry(
          { name, bytes, offset: archive.bytes },
          async (chunk) => {
            await archive.append(chunk, signal);
          },
          signal,
        );
        await directory.append(result.central, signal);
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
        const offset = archive.bytes,
          bytes = await directory.seal(signal);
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
        const archiveSource = await job.openSource("archive.zip");
        if (archiveSource.byteLength !== byteLength)
          throw platformError("recovery_failed");
        if (signal.aborted || job.signal.aborted)
          throw platformError("cancelled");
        finished = true;
        return Object.freeze({
          entries,
          byteLength,
          source: archiveSource,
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
