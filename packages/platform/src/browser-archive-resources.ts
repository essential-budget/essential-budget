import {
  archiveDataFileSchema,
  archiveOwnerFile,
} from "@essential-budget/core/archive-job-files";
import { platformError } from "@essential-budget/core/errors";
import type { ArchiveFileAccessHandle } from "./browser-archive-access.js";
import type { ArchiveJobFile } from "./browser-archive-job-ports.js";
import { interruptible } from "./async-request.js";

interface OwnedHandle {
  native: ArchiveFileAccessHandle;
  closed: boolean;
  closing: Promise<boolean> | undefined;
}

/** A fixed filename registry captures handles even if a higher-level constructor
 * fails. Pending native mutations must settle before the owning job lock is released. */
export function createBrowserArchiveResources(lifetime: AbortSignal) {
  const owner = new AbortController(),
    handles = new Map<string, OwnedHandle>();
  let pending = 0;
  const invalidate = () => owner.abort();
  lifetime.addEventListener("abort", invalidate, { once: true });
  if (lifetime.aborted) invalidate();
  async function effect<T>(
    work: () => Promise<T>,
    mutates = false,
  ): Promise<T> {
    if (owner.signal.aborted) throw platformError("cancelled");
    const controller = new AbortController(),
      cancel = () => controller.abort();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, 10000);
    owner.signal.addEventListener("abort", cancel, { once: true });
    if (mutates) pending++;
    const operation = Promise.resolve()
      .then(() => {
        if (owner.signal.aborted) throw platformError("cancelled");
        return work();
      })
      .finally(() => {
        if (mutates) pending--;
      });
    try {
      const value = await interruptible(operation, controller.signal);
      if (controller.signal.aborted || owner.signal.aborted)
        throw platformError("cancelled");
      return value;
    } catch (error) {
      if (controller.signal.aborted || owner.signal.aborted)
        throw platformError(timedOut ? "retry_later" : "cancelled");
      throw error;
    } finally {
      clearTimeout(timer);
      owner.signal.removeEventListener("abort", cancel);
    }
  }
  function close(handle: OwnedHandle): Promise<boolean> {
    if (handle.closed) return Promise.resolve(true);
    if (handle.closing) return handle.closing;
    handle.closing = Promise.resolve().then(async () => {
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 1000);
      try {
        const closing = Promise.resolve(handle.native.close()).then(() => {
          handle.closed = true;
        });
        await interruptible(closing, controller.signal);
        return true;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
        handle.closing = undefined;
      }
    });
    return handle.closing;
  }
  return {
    get signal(): AbortSignal {
      return owner.signal;
    },
    get pending() {
      return pending;
    },
    invalidate,
    effect,
    file(name: string, native: ArchiveJobFile): ArchiveJobFile {
      if (
        name !== archiveOwnerFile &&
        !archiveDataFileSchema.safeParse(name).success
      )
        throw platformError("invalid_input");
      return {
        createSyncAccessHandle: () =>
          effect(async () => {
            const previous = handles.get(name);
            if (previous && !previous.closed)
              throw platformError("retry_later");
            const raw = await native.createSyncAccessHandle(),
              owned: OwnedHandle = {
                native: raw,
                closed: false,
                closing: undefined,
              };
            handles.set(name, owned);
            return {
              getSize: () => raw.getSize(),
              read: (bytes, options) =>
                effect(() => Promise.resolve(raw.read(bytes, options))),
              write: (bytes, options) =>
                effect(() => Promise.resolve(raw.write(bytes, options)), true),
              flush: () => effect(() => Promise.resolve(raw.flush()), true),
              async close() {
                if (!(await close(owned)))
                  throw platformError("recovery_failed");
              },
            };
          }, true),
        getFile: () => effect(() => native.getFile()),
      };
    },
    async close(): Promise<boolean> {
      invalidate();
      lifetime.removeEventListener("abort", invalidate);
      await Promise.all(Array.from(handles.values(), close));
      return (
        pending === 0 &&
        Array.from(handles.values()).every((handle) => handle.closed)
      );
    },
  };
}
