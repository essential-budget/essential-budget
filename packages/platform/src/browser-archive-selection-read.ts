import {
  planArchiveSelection,
  nextArchiveSelectionRange,
} from "@essential-budget/core/archive-selection";
import { archiveStorageFailure } from "@essential-budget/core/archive-storage";
import { platformError } from "@essential-budget/core/errors";

/** Native asynchronous FileReader, available in dedicated Workers. Keep this
 * narrow port independent of DOM ambient declarations in the portable package. */
export interface ArchiveSelectionReader extends EventTarget {
  readonly result: unknown;
  readonly error: unknown;
  readAsArrayBuffer(blob: Blob): void;
  abort(): void;
}

/** Selected files are read only for copying into owned staging. They are never
 * returned as immutable ZIP sources. No filename or native diagnostic escapes. */
export function createBrowserArchiveSelectionReader(
  input: unknown,
  createReader: () => ArchiveSelectionReader,
  lifetime: AbortSignal,
) {
  if (!(input instanceof File)) throw platformError("invalid_input");
  const file = input;
  let plan: ReturnType<typeof planArchiveSelection>;
  try {
    plan = planArchiveSelection(file.size);
  } catch {
    throw platformError("invalid_input");
  }
  const slice = file.slice.bind(file);
  let busy = false;
  return Object.freeze({
    plan,
    async read(offset: number, signal: AbortSignal) {
      if (lifetime.aborted || signal.aborted) throw platformError("cancelled");
      if (busy) throw platformError("retry_later");
      let range: ReturnType<typeof nextArchiveSelectionRange>;
      try {
        range = nextArchiveSelectionRange(plan.bytes, offset);
      } catch {
        throw platformError("invalid_input");
      }
      if (!range) throw platformError("invalid_input");
      const expectedLength = range.length;
      busy = true;
      try {
        return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
          let reader: ArchiveSelectionReader | undefined;
          let finished = false;
          function cleanup() {
            clearTimeout(timer);
            lifetime.removeEventListener("abort", cancel);
            signal.removeEventListener("abort", cancel);
            reader?.removeEventListener("load", loaded);
            reader?.removeEventListener("error", failed);
            reader?.removeEventListener("abort", aborted);
          }
          function fail(
            code:
              | "cancelled"
              | "retry_later"
              | "recovery_failed"
              | "recovery_memory"
              | "recovery_storage",
          ) {
            if (finished) return;
            finished = true;
            cleanup();
            try {
              reader?.abort();
            } catch {
              // The owning Worker remains the backstop for uncertain native IO.
            }
            reject(platformError(code));
          }
          const cancel = () => fail("cancelled");
          const aborted = () => fail("recovery_failed");
          const failed = () => fail(archiveStorageFailure(reader?.error));
          function loaded() {
            if (finished) return;
            if (lifetime.aborted || signal.aborted) return cancel();
            try {
              const result = reader?.result;
              if (
                !(result instanceof ArrayBuffer) ||
                result.byteLength !== expectedLength
              )
                return fail("recovery_failed");
              const owned = new Uint8Array(new Uint8Array(result));
              finished = true;
              cleanup();
              resolve(owned);
            } catch (error) {
              fail(archiveStorageFailure(error));
            }
          }
          const timer = setTimeout(() => fail("retry_later"), 10000);
          try {
            reader = createReader();
            reader.addEventListener("load", loaded);
            reader.addEventListener("error", failed);
            reader.addEventListener("abort", aborted);
            lifetime.addEventListener("abort", cancel, { once: true });
            signal.addEventListener("abort", cancel, { once: true });
            if (lifetime.aborted || signal.aborted) return cancel();
            const blob = slice(range.offset, range.offset + range.length);
            if (blob.size !== range.length) return fail("recovery_failed");
            reader.readAsArrayBuffer(blob);
          } catch (error) {
            fail(archiveStorageFailure(error));
          }
        });
      } finally {
        busy = false;
      }
    },
  });
}
