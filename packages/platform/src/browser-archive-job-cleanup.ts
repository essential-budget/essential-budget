import {
  archiveJobDirectory,
  archiveStagingDirectory,
} from "@essential-budget/core/archive-job-files";
import {
  requireArchiveJob,
  captureArchiveJob,
  type ArchiveJob,
} from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import { openBrowserArchiveIndex } from "./browser-archive-index.js";
import { createBrowserArchiveResources } from "./browser-archive-resources.js";
import {
  findArchiveDirectory,
  readArchiveChildren,
  readArchiveOwner,
  removeArchiveDirectory,
} from "./browser-archive-directory.js";
import {
  acquireBrowserArchiveLock,
  type ArchiveJobLock,
} from "./browser-archive-lock.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Internal cleanup under an already owned native lock. Each call commits at
 * most one bounded name purge and retains metadata until files are absent. */
export async function cleanupBrowserArchiveJobLocked(
  environment: ArchiveJobEnvironment,
  id: string,
  lock: ArchiveJobLock,
  signal: AbortSignal,
  expected?: Readonly<ArchiveJob>,
) {
  const controller = new AbortController(),
    cancel = () => controller.abort(),
    timer = setTimeout(cancel, 15000);
  for (const bound of [signal, lock.lost]) {
    bound.addEventListener("abort", cancel, { once: true });
    if (bound.aborted) cancel();
  }
  const resources = createBrowserArchiveResources(controller.signal);
  let index: Awaited<ReturnType<typeof openBrowserArchiveIndex>> | undefined;
  let state: "complete" | "pending" | "foreign" = "pending",
    closed: boolean,
    progressed = false;
  try {
    if (!lock.held) throw platformError("cancelled");
    index = await openBrowserArchiveIndex(
      environment.indexedDB,
      controller.signal,
    );
    index.signal.addEventListener("abort", cancel, { once: true });
    const current = index,
      name = archiveJobDirectory(id);
    let job = await current.read(id, controller.signal),
      foreign = false;
    if (expected && expected.id !== id) throw platformError("invalid_input");
    if (job && expected) {
      try {
        requireArchiveJob(job, expected, "cleanup");
      } catch (error) {
        if (error instanceof DomainError && error.code === "cancelled")
          foreign = true;
        else throw error;
      }
    }
    const root = await resources.effect(() =>
        environment.storage.getDirectory(),
      ),
      namespace = await findArchiveDirectory(
        resources,
        root,
        archiveStagingDirectory,
      );
    const directory = namespace
      ? await findArchiveDirectory(resources, namespace, name)
      : null;
    if (directory && !foreign) {
      const children = await readArchiveChildren(resources, directory);
      if (children === null) foreign = true;
      else {
        const marker = await readArchiveOwner(resources, directory, name);
        if (marker.state === "foreign") foreign = true;
        else if (marker.state === "valid") {
          if (expected) {
            try {
              requireArchiveJob(marker.job, expected, "cleanup");
            } catch (error) {
              if (error instanceof DomainError && error.code === "cancelled")
                foreign = true;
              else throw error;
            }
          }
          if (job) {
            try {
              requireArchiveJob(marker.job, job, "cleanup");
            } catch (error) {
              if (error instanceof DomainError && error.code === "cancelled")
                foreign = true;
              else throw error;
            }
          } else if (!foreign) {
            if (!(await current.register(marker.job, controller.signal)))
              throw platformError("retry_later");
            job = marker.job;
          }
        } else if (!job) foreign = true;
        if (!foreign)
          await removeArchiveDirectory(
            resources,
            namespace!,
            name,
            directory,
            children,
          );
      }
    }
    if (foreign) state = "foreign";
    else if (!job) state = "complete";
    else {
      const purge = await current.purgeNames(job, controller.signal);
      progressed = purge.removed > 0 && !purge.done;
      if (purge.done && (await current.finishCleanup(job, controller.signal)))
        state = "complete";
    }
  } catch (error) {
    state =
      error instanceof DOMException && error.name === "TypeMismatchError"
        ? "foreign"
        : "pending";
  } finally {
    controller.abort();
    closed = await resources.close();
    index?.signal.removeEventListener("abort", cancel);
    index?.dispose();
    clearTimeout(timer);
    for (const bound of [signal, lock.lost])
      bound.removeEventListener("abort", cancel);
  }
  return {
    state: !closed && state === "complete" ? ("pending" as const) : state,
    canRelease: closed,
    more: closed && state === "pending" && progressed,
  };
}

/** A dedicated cleanup Worker may reclaim only a nonwaiting exclusive job lock. */
export async function reclaimBrowserArchiveJobStep(
  environment: ArchiveJobEnvironment,
  id: string,
  signal: AbortSignal,
  expected?: Readonly<ArchiveJob>,
) {
  let target: Readonly<ArchiveJob> | undefined;
  try {
    target = expected === undefined ? undefined : captureArchiveJob(expected);
  } catch {
    throw platformError("invalid_input");
  }
  if (target && target.id !== id) throw platformError("invalid_input");
  const lock = await acquireBrowserArchiveLock(environment.locks, id, signal);
  if (!lock) return { state: "busy" as const, more: false };
  const result = await cleanupBrowserArchiveJobLocked(
    environment,
    id,
    lock,
    signal,
    target,
  );
  const more = result.more && lock.held && !signal.aborted;
  if (result.canRelease) lock.release();
  return { state: result.state, more };
}

/** Existing callers retain one bounded attempt and the original cleanup states. */
export async function reclaimBrowserArchiveJob(
  environment: ArchiveJobEnvironment,
  id: string,
  signal: AbortSignal,
  expected?: Readonly<ArchiveJob>,
) {
  return (await reclaimBrowserArchiveJobStep(environment, id, signal, expected))
    .state;
}
