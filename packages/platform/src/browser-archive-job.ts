import {
  archiveDataFileSchema,
  archiveJobDirectory,
  archiveOwnerFile,
  archiveStagingDirectory,
  encodeArchiveJobOwner,
  type ArchiveDataFile,
} from "@essential-budget/core/archive-job-files";
import {
  archiveIndexFailure,
  captureArchiveJob,
  requireArchiveJob,
} from "@essential-budget/core/archive-staging";
import { platformError } from "@essential-budget/core/errors";
import { openBrowserArchiveAccess } from "./browser-archive-access.js";
import { openBrowserArchiveSource } from "./browser-archive-source.js";
import { openBrowserArchiveIndex } from "./browser-archive-index.js";
import { createBrowserArchiveResources } from "./browser-archive-resources.js";
import {
  findArchiveDirectory,
  readArchiveOwner,
} from "./browser-archive-directory.js";
import { acquireBrowserArchiveLock } from "./browser-archive-lock.js";
import {
  cleanupBrowserArchiveJobLocked,
  reclaimBrowserArchiveJob,
} from "./browser-archive-job-cleanup.js";
import type {
  ArchiveJobDirectory,
  ArchiveJobEnvironment,
} from "./browser-archive-job-ports.js";

/** Dedicated-Worker-only ownership of one provisional archive and its directory
 * spool. The parent must terminate the Worker after uncertain native cleanup. */
export async function openBrowserArchiveJob(
  environment: ArchiveJobEnvironment,
  input: unknown,
  lifetime: AbortSignal,
) {
  let job: ReturnType<typeof captureArchiveJob>,
    marker: Uint8Array<ArrayBuffer>;
  try {
    job = captureArchiveJob(input);
    marker = encodeArchiveJobOwner(job);
  } catch {
    throw platformError("invalid_input");
  }
  const acquired = await acquireBrowserArchiveLock(
    environment.locks,
    job.id,
    lifetime,
  );
  if (!acquired) throw platformError("retry_later");
  const lock = acquired;
  const owner = new AbortController(),
    invalidate = () => owner.abort(),
    resources = createBrowserArchiveResources(owner.signal);
  lock.signal.addEventListener("abort", invalidate, { once: true });
  if (lock.signal.aborted) invalidate();
  let index: Awaited<ReturnType<typeof openBrowserArchiveIndex>> | undefined;
  let directory: ArchiveJobDirectory | undefined,
    registration: "none" | "unknown" | "owned" = "none";
  let finished = false,
    closing: Promise<"complete" | "pending" | "foreign"> | undefined;
  const files = new Map<
    ArchiveDataFile,
    { sealed: boolean; opening: boolean; reading: boolean }
  >();
  function active() {
    if (owner.signal.aborted || !lock.held || !directory)
      throw platformError("cancelled");
    return directory;
  }
  function dispose(): Promise<"complete" | "pending" | "foreign"> {
    if (finished) return Promise.resolve("complete");
    if (closing) return closing;
    closing = Promise.resolve()
      .then(async () => {
        invalidate();
        lock.signal.removeEventListener("abort", invalidate);
        index?.signal.removeEventListener("abort", invalidate);
        index?.dispose();
        if (!(await resources.close())) return "pending" as const;
        if (registration !== "owned") {
          lock.release();
          finished = registration === "none";
          return finished ? ("complete" as const) : ("pending" as const);
        }
        const cleanupOwner = new AbortController(),
          timer = setTimeout(() => cleanupOwner.abort(), 15000);
        try {
          if (!lock.held) {
            lock.release();
            const result = await reclaimBrowserArchiveJob(
              environment,
              job.id,
              cleanupOwner.signal,
              job,
            );
            finished = result === "complete";
            return result === "busy" ? ("pending" as const) : result;
          }
          const result = await cleanupBrowserArchiveJobLocked(
            environment,
            job.id,
            lock,
            cleanupOwner.signal,
            job,
          );
          if (result.canRelease) lock.release();
          finished = result.state === "complete";
          return result.state;
        } catch {
          return "pending" as const;
        } finally {
          clearTimeout(timer);
        }
      })
      .finally(() => {
        closing = undefined;
      });
    return closing;
  }
  try {
    index = await openBrowserArchiveIndex(environment.indexedDB, owner.signal);
    index.signal.addEventListener("abort", invalidate, { once: true });
    if (index.signal.aborted) invalidate();
    const root = await resources.effect(() =>
      environment.storage.getDirectory(),
    );
    const namespace = await resources.effect(
        () =>
          root.getDirectoryHandle(archiveStagingDirectory, { create: true }),
        true,
      ),
      name = archiveJobDirectory(job.id);
    // Absence is established before metadata can claim this directory.
    if (await findArchiveDirectory(resources, namespace, name))
      throw platformError("file_in_use");
    registration = "unknown";
    if (!(await index.register(job, owner.signal))) {
      registration = "none";
      throw platformError("retry_later");
    }
    registration = "owned";
    directory = await resources.effect(
      () => namespace.getDirectoryHandle(name, { create: true }),
      true,
    );
    const owned = directory,
      native = await resources.effect(
        () => owned.getFileHandle(archiveOwnerFile, { create: true }),
        true,
      );
    const file = resources.file(archiveOwnerFile, native),
      writer = await openBrowserArchiveAccess(
        await file.createSyncAccessHandle(),
        owner.signal,
      );
    await writer.append(marker, owner.signal);
    await writer.seal(owner.signal);
    const recovered = await readArchiveOwner(resources, owned, name);
    if (recovered.state !== "valid") throw platformError("recovery_failed");
    requireArchiveJob(recovered.job, job, "cleanup");
    active();
  } catch (error) {
    await dispose();
    throw archiveIndexFailure(error);
  }
  const current = index;
  async function indexed<T>(work: () => Promise<T>): Promise<T> {
    active();
    try {
      return await work();
    } catch (error) {
      owner.abort(archiveIndexFailure(error));
      throw error;
    }
  }
  return Object.freeze({
    job,
    get signal(): AbortSignal {
      return owner.signal;
    },
    dispose,
    async reserve(name: string, signal: AbortSignal) {
      return indexed(() => current.reserve(job, name, signal));
    },
    async reserveEntry(locator: unknown, signal: AbortSignal) {
      return indexed(() => current.reserveEntry(job, locator, signal));
    },
    async reserveImage(objectId: string, signal: AbortSignal) {
      return indexed(() => current.reserveImage(job, objectId, signal));
    },
    async takeEntry(name: string, signal: AbortSignal) {
      return indexed(() => current.takeEntry(job, name, signal));
    },
    async openWriter(value: unknown) {
      const parsed = archiveDataFileSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      const name = parsed.data,
        owned = active();
      if (files.has(name)) throw platformError("file_in_use");
      const state = {
        sealed: false,
        opening: true,
        reading: false,
      };
      files.set(name, state);
      try {
        const native = await resources.effect(
            () => owned.getFileHandle(name, { create: true }),
            true,
          ),
          file = resources.file(name, native);
        const access = await openBrowserArchiveAccess(
          await file.createSyncAccessHandle(),
          owner.signal,
        );
        state.opening = false;
        return Object.freeze({
          get bytes() {
            return access.bytes;
          },
          async append(bytes: unknown, signal: AbortSignal) {
            try {
              return await access.append(bytes, signal);
            } catch (error) {
              owner.abort(archiveIndexFailure(error));
              throw error;
            }
          },
          async seal(signal: AbortSignal) {
            try {
              const size = await access.seal(signal);
              state.sealed = true;
              return size;
            } catch (error) {
              owner.abort(archiveIndexFailure(error));
              throw error;
            }
          },
          async dispose() {
            const result = await access.dispose();
            if (!state.sealed) invalidate();
            return result;
          },
        });
      } catch (error) {
        owner.abort(archiveIndexFailure(error));
        throw archiveIndexFailure(error);
      } finally {
        state.opening = false;
      }
    },
    async openSource(value: unknown) {
      const parsed = archiveDataFileSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      const name = parsed.data,
        owned = active(),
        state = files.get(name);
      if (!state?.sealed || state.opening || state.reading)
        throw platformError("file_in_use");
      state.reading = true;
      try {
        const native = await resources.effect(() => owned.getFileHandle(name)),
          source = await openBrowserArchiveSource(
            resources.file(name, native),
            owner.signal,
          );
        let released = false;
        return Object.freeze({
          byteLength: source.byteLength,
          read: source.read,
          async dispose() {
            const result = await source.dispose();
            if (result === "confirmed" && !released) {
              released = true;
              state.reading = false;
            }
            return result;
          },
        });
      } catch (error) {
        owner.abort(archiveIndexFailure(error));
        throw archiveIndexFailure(error);
      }
    },
  });
}
