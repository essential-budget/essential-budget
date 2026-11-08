import {
  archiveStorageFailure,
  archiveStorageChunkBytes,
  requireArchiveReadProgress,
} from "@essential-budget/core/archive-storage";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  capturePortableZipRange,
  requirePortableZipRange,
  type PortableZipRange,
} from "@essential-budget/core/portable-zip-read";
import { nextDataSlotCount } from "./data-policy.js";
import { interruptible } from "./async-request.js";
import type { PortableZipSource } from "./portable-zip-read.js";

export interface ArchiveReadAccessHandle {
  getSize(): number | Promise<number>;
  read(
    bytes: Uint8Array<ArrayBuffer>,
    options: { at: number },
  ): number | Promise<number>;
  close(): void | Promise<void>;
}
export interface ArchiveSourceFileHandle {
  /** The native default mode is exclusive. Never use a shared or unsafe handle. */
  createSyncAccessHandle(): Promise<ArchiveReadAccessHandle>;
}

/** Read the exclusively owned file directly. Native Blob views can become
 * unreadable in WebKit after verification even while the file lease remains held. */
function createBrowserArchiveSource(
  handle: ArchiveReadAccessHandle,
  size: number,
  lifetime: AbortSignal,
): PortableZipSource {
  requirePortableZipRange({ offset: 0, length: 0 }, size);
  const nativeRead = handle.read.bind(handle);
  let active = 0;
  return Object.freeze({
    byteLength: size,
    async read(
      value: Readonly<PortableZipRange>,
      signal: AbortSignal,
    ): Promise<Uint8Array<ArrayBuffer>> {
      if (lifetime.aborted || signal.aborted) throw platformError("cancelled");
      const nextActive = nextDataSlotCount(active);
      let range: PortableZipRange;
      try {
        range = requirePortableZipRange(value, size);
      } catch {
        throw platformError("invalid_input");
      }
      active = nextActive;
      const controller = new AbortController(),
        cancel = () => controller.abort();
      let timedOut = false;
      const deadline = performance.now() + 10000;
      const timer = setTimeout(() => {
        timedOut = true;
        cancel();
      }, 10000);
      function requireLiveRead() {
        // Synchronous native progress can keep the microtask queue busy before
        // the timer gets a turn. Check elapsed time between bounded IO calls too.
        if (!controller.signal.aborted && performance.now() >= deadline) {
          timedOut = true;
          cancel();
        }
        if (controller.signal.aborted) throw platformError("cancelled");
      }
      try {
        for (const bound of [lifetime, signal]) {
          bound.addEventListener("abort", cancel, { once: true });
          if (bound.aborted) cancel();
        }
        requireLiveRead();
        const bytes = new Uint8Array(range.length);
        for (let at = 0; at < bytes.length;) {
          requireLiveRead();
          const chunk = bytes.subarray(
            at,
            Math.min(at + archiveStorageChunkBytes, bytes.length),
          );
          const read = await interruptible(
            Promise.resolve().then(() => {
              requireLiveRead();
              return nativeRead(chunk, { at: range.offset + at });
            }),
            controller.signal,
          );
          requireLiveRead();
          at += requireArchiveReadProgress({ requested: chunk.length, read });
        }
        // Own the result even if a legacy asynchronous provider retains its view.
        return capturePortableZipRange(bytes, range.length);
      } catch (error) {
        throw platformError(
          controller.signal.aborted
            ? timedOut
              ? "retry_later"
              : "cancelled"
            : archiveStorageFailure(error),
        );
      } finally {
        clearTimeout(timer);
        for (const bound of [lifetime, signal])
          bound.removeEventListener("abort", cancel);
        active--;
      }
    },
  });
}

/** Own an exclusive native lease for the entire read lifetime. A File alone can
 * reflect later writes in actual browsers. User-selected files must first be
 * copied into owned staging; arbitrary external files are not immutable sources. */
export async function openBrowserArchiveSource(
  file: ArchiveSourceFileHandle,
  lifetime: AbortSignal,
) {
  if (lifetime.aborted) throw platformError("cancelled");
  const owner = new AbortController();
  let handle:
    | Awaited<ReturnType<ArchiveSourceFileHandle["createSyncAccessHandle"]>>
    | undefined;
  let closed = false,
    closing: Promise<"confirmed" | "unconfirmed"> | undefined;
  function close(): Promise<"confirmed" | "unconfirmed"> {
    if (closed) return Promise.resolve("confirmed");
    if (closing) return closing;
    if (!handle) return Promise.resolve("unconfirmed");
    const current = handle;
    closing = Promise.resolve().then(async () => {
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 1000);
      try {
        await interruptible(
          Promise.resolve(current.close()),
          controller.signal,
        );
        closed = true;
        lifetime.removeEventListener("abort", invalidate);
        return "confirmed" as const;
      } catch {
        return "unconfirmed" as const;
      } finally {
        clearTimeout(timer);
        closing = undefined;
      }
    });
    return closing;
  }
  function invalidate() {
    owner.abort();
    void close();
  }
  lifetime.addEventListener("abort", invalidate, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    invalidate();
  }, 10000);
  try {
    if (lifetime.aborted) invalidate();
    await interruptible(
      Promise.resolve()
        .then(() => {
          if (owner.signal.aborted) throw platformError("cancelled");
          return file.createSyncAccessHandle();
        })
        .then(async (acquired) => {
          handle = acquired;
          if (owner.signal.aborted) {
            await close();
            throw platformError("cancelled");
          }
        }),
      owner.signal,
    );
    if (!handle) throw platformError("recovery_failed");
    const size = await interruptible(
      Promise.resolve(handle.getSize()),
      owner.signal,
    );
    const source = createBrowserArchiveSource(handle, size, owner.signal);
    if (owner.signal.aborted) throw platformError("cancelled");
    return Object.freeze({
      ...source,
      async dispose() {
        owner.abort();
        return close();
      },
    });
  } catch (error) {
    owner.abort();
    lifetime.removeEventListener("abort", invalidate);
    await close();
    const known = platformErrorSchema.safeParse(error);
    throw platformError(
      timedOut
        ? "retry_later"
        : lifetime.aborted
          ? "cancelled"
          : known.success
            ? known.data.code
            : archiveStorageFailure(error),
    );
  } finally {
    clearTimeout(timer);
  }
}
