import {
  archiveJobDirectoryId,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import { archiveIndexFailure } from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import { openBrowserArchiveIndex } from "./browser-archive-index.js";
import { reclaimBrowserArchiveJob } from "./browser-archive-job-cleanup.js";
import { createBrowserArchiveResources } from "./browser-archive-resources.js";
import { findArchiveDirectory } from "./browser-archive-directory.js";
import { interruptible } from "./async-request.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Dedicated-Worker-only bounded discovery. Each yield accounts for one candidate;
 * the caller controls scheduling and must terminate this Worker on completion,
 * cancellation or pending cleanup. No age threshold or whole-origin name set is used. */
export async function* sweepBrowserArchiveJobs(
  environment: ArchiveJobEnvironment,
  lifetime: AbortSignal,
): AsyncGenerator<
  {
    jobId: string | null;
    state: "complete" | "busy" | "pending" | "foreign";
  },
  void
> {
  const owner = new AbortController(),
    cancel = () => owner.abort(),
    resources = createBrowserArchiveResources(owner.signal);
  lifetime.addEventListener("abort", cancel, { once: true });
  if (lifetime.aborted) cancel();
  let index: Awaited<ReturnType<typeof openBrowserArchiveIndex>> | undefined;
  let iterator:
    AsyncIterableIterator<[string, { readonly kind: string }]> | undefined;
  try {
    index = await openBrowserArchiveIndex(environment.indexedDB, owner.signal);
    index.signal.addEventListener("abort", cancel, { once: true });
    if (index.signal.aborted) cancel();
    let cursor: string | null = null;
    do {
      const page = await index.list(cursor, owner.signal);
      for (const job of page.jobs) {
        const state = await reclaimBrowserArchiveJob(
          environment,
          job.id,
          owner.signal,
          job,
        );
        if (owner.signal.aborted) throw platformError("cancelled");
        yield { jobId: job.id, state };
        // Pending native work can retain its lock. Never accumulate uncertain
        // handles across jobs; let the parent terminate and start a fresh sweep.
        if (state === "pending") return;
        if (owner.signal.aborted) throw platformError("cancelled");
      }
      cursor = page.next;
    } while (cursor !== null);
    const root = await resources.effect(() =>
      environment.storage.getDirectory(),
    );
    const namespace = await findArchiveDirectory(
      resources,
      root,
      archiveStagingDirectory,
    );
    if (!namespace) return;
    const entries = namespace.entries();
    iterator = entries;
    for (;;) {
      const next = await resources.effect(() => entries.next());
      if (next.done) return;
      const [name, entry] = next.value,
        jobId = archiveJobDirectoryId(name);
      if (jobId === null || entry.kind !== "directory") {
        yield { jobId: null, state: "foreign" };
      } else {
        const state = await reclaimBrowserArchiveJob(
          environment,
          jobId,
          owner.signal,
        );
        if (owner.signal.aborted) throw platformError("cancelled");
        yield { jobId, state };
        if (state === "pending") return;
      }
      if (owner.signal.aborted) throw platformError("cancelled");
    }
  } catch (error) {
    throw archiveIndexFailure(error);
  } finally {
    owner.abort();
    lifetime.removeEventListener("abort", cancel);
    index?.signal.removeEventListener("abort", cancel);
    index?.dispose();
    await resources.close();
    if (iterator?.return) {
      const deadline = new AbortController(),
        timer = setTimeout(() => deadline.abort(), 1000);
      try {
        await interruptible(iterator.return(), deadline.signal);
      } catch {
        // The parent terminates the Worker; directory iteration itself does not mutate.
      } finally {
        clearTimeout(timer);
      }
    }
  }
}
