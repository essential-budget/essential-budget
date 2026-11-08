import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import type { PortableManifest } from "@essential-budget/core/portable-manifest";
import { openBrowserArchiveJob } from "./browser-archive-job.js";
import { createBrowserArchiveWriter } from "./browser-archive-writer.js";
import { verifyPortableArchive } from "./portable-archive-verify.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";
import type { PortableZipSource } from "./portable-zip-read.js";

interface HeldSource {
  readonly signal: AbortSignal;
  assertActive(): void;
}
/** One Worker owns assembly, full receipt verification and the retained source.
 * User-session lifetime survives capture release and ends access during delivery. */
export async function openBrowserExportArchive<T extends HeldSource>(input: {
  environment: ArchiveJobEnvironment;
  job: unknown;
  held: T;
  lifetime: AbortSignal;
  progress?(): void;
  compose(
    held: T,
    writer: Awaited<ReturnType<typeof createBrowserArchiveWriter>>,
    job: Awaited<ReturnType<typeof openBrowserArchiveJob>>,
  ): Promise<PortableManifest>;
}) {
  input.held.assertActive();
  const job = await openBrowserArchiveJob(
    input.environment,
    input.job,
    input.lifetime,
  );
  const work = new AbortController(),
    cancel = () => work.abort();
  const signals = [input.held.signal, job.signal];
  for (const signal of signals) {
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  }
  const held = {
    ...input.held,
    signal: work.signal,
    assertActive() {
      input.held.assertActive();
      if (work.signal.aborted) throw platformError("cancelled");
    },
  };
  try {
    const writer = await createBrowserArchiveWriter(job, input.lifetime);
    const manifest = await input.compose(held, writer, job);
    held.assertActive();
    const completed = await writer.finish(held.signal);
    if (completed.entries !== 2 + manifest.pageCount + manifest.partCount)
      throw platformError("recovery_invalid");
    const verification = verifyPortableArchive({
      ...completed,
      signal: held.signal,
    });
    try {
      while (!(await verification.next()).done) {
        held.assertActive();
        input.progress?.();
      }
    } finally {
      await verification.return();
    }
    held.assertActive();
    if (input.lifetime.aborted || job.signal.aborted)
      throw platformError("cancelled");
    const source: PortableZipSource = completed.source;
    return Object.freeze({
      manifest,
      entries: completed.entries,
      byteLength: completed.byteLength,
      source,
      dispose: job.dispose,
    });
  } catch (error) {
    // Job cancellation can reach an outer streaming layer before the concrete
    // native error. Only the validated internal reason may restore that failure.
    const native = platformErrorSchema.safeParse(job.signal.reason);
    let failure = archiveIndexFailure(native.success ? native.data : error);
    try {
      input.held.assertActive();
    } catch (heldError) {
      failure = archiveIndexFailure(heldError);
    }
    await job.dispose();
    throw input.lifetime.aborted ? platformError("cancelled") : failure;
  } finally {
    for (const signal of signals) signal.removeEventListener("abort", cancel);
    work.abort();
  }
}
