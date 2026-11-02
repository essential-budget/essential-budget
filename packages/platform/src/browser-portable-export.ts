import { platformError } from "@essential-budget/core/errors";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { openBrowserArchiveWriter } from "./browser-archive-writer.js";
import { verifyPortableArchive } from "./portable-archive-verify.js";
import { writePortableBudgetExport } from "./portable-budget-export.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";
import type { PortableZipSource } from "./portable-zip-read.js";

/** Dedicated-Worker owner for a completely verified captured budget archive.
 * lifetime belongs to the owning user session, independently of the hosted hold.
 * Keep this owner alive through delivery; always terminate its Worker on failure
 * or final disposal. Pending cleanup is discoverable by a later bounded sweep. */
export async function openBrowserPortableExport(
  environment: ArchiveJobEnvironment,
  jobInput: unknown,
  input: Omit<Parameters<typeof writePortableBudgetExport>[0], "append">,
  lifetime: AbortSignal,
) {
  input.held.assertActive();
  const writer = await openBrowserArchiveWriter(
    environment,
    jobInput,
    lifetime,
  );
  const work = new AbortController(),
    cancel = () => work.abort();
  const signals = [input.held.signal, writer.signal];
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
    const manifest = await writePortableBudgetExport({
      ...input,
      held,
      append: writer.append,
    });
    held.assertActive();
    const completed = await writer.finish(held.signal);
    if (completed.entries !== 2 + manifest.pageCount + manifest.partCount)
      throw platformError("recovery_invalid");
    const verification = verifyPortableArchive({
      ...completed,
      signal: held.signal,
    });
    try {
      while (!(await verification.next()).done) held.assertActive();
    } finally {
      await verification.return();
    }
    held.assertActive();
    if (lifetime.aborted || writer.signal.aborted)
      throw platformError("cancelled");
    const source: PortableZipSource = completed.source;
    return Object.freeze({
      manifest,
      entries: completed.entries,
      byteLength: completed.byteLength,
      source,
      dispose: writer.dispose,
    });
  } catch (error) {
    let failure = archiveIndexFailure(error);
    try {
      input.held.assertActive();
    } catch (heldError) {
      failure = archiveIndexFailure(heldError);
    }
    await writer.dispose();
    throw lifetime.aborted ? platformError("cancelled") : failure;
  } finally {
    for (const signal of signals) signal.removeEventListener("abort", cancel);
    work.abort();
  }
}
