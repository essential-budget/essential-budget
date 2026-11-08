import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  archiveStorageFailure,
  archiveAppendEnd,
  archiveStorageChunkBytes,
  captureArchiveStorageBytes,
  requireArchiveWriteProgress,
} from "@essential-budget/core/archive-storage";
import { interruptible } from "./async-request.js";

/** Minimal browser access-handle port; asynchronous legacy methods remain awaited. */
export interface ArchiveFileAccessHandle {
  getSize(): number | Promise<number>;
  write(
    bytes: Uint8Array<ArrayBuffer>,
    options: { at: number },
  ): number | Promise<number>;
  flush(): void | Promise<void>;
  close(): void | Promise<void>;
}
export type ArchiveAccessCleanup = "confirmed" | "unconfirmed";

/** Own a fresh temporary access handle. Any IO failure poisons the file; the
 * caller must discard its directory. Sealing never substitutes for readback. */
export async function openBrowserArchiveAccess(
  handle: ArchiveFileAccessHandle,
  lifetime: AbortSignal,
) {
  let state: "open" | "sealed" | "failed" | "disposed" = "open";
  let position = 0,
    busy = false,
    closed = false;
  let activeOperation: AbortController | undefined;
  let closing: Promise<ArchiveAccessCleanup> | undefined;
  function close(): Promise<ArchiveAccessCleanup> {
    if (closed) return Promise.resolve("confirmed");
    if (closing) return closing;
    closing = Promise.resolve().then(async () => {
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 1000);
      try {
        await interruptible(Promise.resolve(handle.close()), controller.signal);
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
  function invalidate(): void {
    state = "failed";
    activeOperation?.abort();
    void close();
  }
  lifetime.addEventListener("abort", invalidate, { once: true });
  async function run<T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (state !== "open" || lifetime.aborted || signal.aborted)
      throw platformError("cancelled");
    if (busy) throw platformError("retry_later");
    busy = true;
    const controller = new AbortController(),
      cancel = () => controller.abort();
    activeOperation = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, 10000);
    try {
      for (const bound of [lifetime, signal]) {
        bound.addEventListener("abort", cancel, { once: true });
        if (bound.aborted) cancel();
      }
      const value = await interruptible(
        work(controller.signal),
        controller.signal,
      );
      if (controller.signal.aborted) throw platformError("cancelled");
      return value;
    } catch (error) {
      state = "failed";
      const known = platformErrorSchema.safeParse(error);
      const code = controller.signal.aborted
        ? timedOut
          ? "retry_later"
          : "cancelled"
        : known.success
          ? known.data.code
          : archiveStorageFailure(error);
      await close();
      throw platformError(code);
    } finally {
      clearTimeout(timer);
      for (const bound of [lifetime, signal])
        bound.removeEventListener("abort", cancel);
      activeOperation = undefined;
      busy = false;
    }
  }
  function active(signal: AbortSignal): void {
    if (signal.aborted || lifetime.aborted || state !== "open")
      throw platformError("cancelled");
  }
  try {
    if (lifetime.aborted) throw platformError("cancelled");
    await run(lifetime, async (signal) => {
      active(signal);
      const size = await interruptible(
        Promise.resolve(handle.getSize()),
        signal,
      );
      active(signal);
      if (size !== 0) throw platformError("recovery_failed");
    });
  } catch (error) {
    state = "failed";
    await close();
    throw error;
  }
  return {
    get bytes() {
      return position;
    },
    append(value: unknown, signal: AbortSignal): Promise<number> {
      return run(signal, async (activeSignal) => {
        let bytes: Uint8Array<ArrayBuffer>, expected: number;
        try {
          bytes = captureArchiveStorageBytes(value);
          expected = archiveAppendEnd(position, bytes.length);
        } catch (error) {
          throw platformError(
            error instanceof RangeError ? "recovery_memory" : "invalid_input",
          );
        }
        let consumed = 0;
        while (consumed < bytes.length) {
          active(activeSignal);
          const chunk = bytes.subarray(
            consumed,
            consumed + archiveStorageChunkBytes,
          );
          const written = await interruptible(
            Promise.resolve(handle.write(chunk, { at: position })),
            activeSignal,
          );
          active(activeSignal);
          const size = await interruptible(
            Promise.resolve(handle.getSize()),
            activeSignal,
          );
          active(activeSignal);
          position = requireArchiveWriteProgress({
            offset: position,
            requested: chunk.length,
            written,
            size,
          });
          consumed += written;
          // Yield between bounded writes so cancellation messages can be delivered.
          if (consumed < bytes.length)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        active(activeSignal);
        if (position !== expected) throw platformError("recovery_failed");
        return position;
      });
    },
    seal(signal: AbortSignal): Promise<number> {
      return run(signal, async (activeSignal) => {
        active(activeSignal);
        await interruptible(Promise.resolve(handle.flush()), activeSignal);
        active(activeSignal);
        const size = await interruptible(
          Promise.resolve(handle.getSize()),
          activeSignal,
        );
        active(activeSignal);
        if (size !== position) throw platformError("recovery_failed");
        if ((await close()) !== "confirmed")
          throw platformError("recovery_failed");
        active(activeSignal);
        state = "sealed";
        return position;
      });
    },
    async dispose(): Promise<ArchiveAccessCleanup> {
      state = "disposed";
      activeOperation?.abort();
      return close();
    },
  };
}
