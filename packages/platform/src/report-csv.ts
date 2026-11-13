import { ZodError } from "zod";
import { reportCsvRecords } from "@essential-budget/core/report-csv";
import { DomainError } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";

/** Disposable Worker only. Records are strings, but encoded bytes are bounded
 * to 64 KiB. Consume each loan before the next read; always dispose and terminate
 * the Worker to release captured data and immutable strings. Never stage or
 * publish plaintext. There is no whole-document byte buffer or report quota. */
export function openReportCsvDocument(input: {
  table: unknown;
  signal: AbortSignal;
}) {
  const signal = input.signal;
  const owner = new AbortController();
  const records = reportCsvRecords(input.table);
  const encoder = new TextEncoder();
  let current: IteratorResult<string, void> | undefined;
  let offset = 0;
  let loan: Uint8Array<ArrayBuffer> | undefined;
  let reading = false;
  function dispose() {
    owner.abort();
    records.return(undefined);
    current = undefined;
    loan?.fill(0);
    loan = undefined;
    signal.removeEventListener("abort", dispose);
  }
  function active() {
    if (signal.aborted || owner.signal.aborted)
      throw platformError("cancelled");
  }
  function failure(error: unknown) {
    const cancelled = signal.aborted || owner.signal.aborted;
    dispose();
    if (cancelled) return platformError("cancelled");
    if (error instanceof ZodError) return platformError("invalid_input");
    if (error instanceof DomainError) return platformError(error.code);
    const known = platformErrorSchema.safeParse(error);
    return known.success
      ? known.data
      : platformError(
          error instanceof RangeError ? "recovery_memory" : "recovery_failed",
        );
  }
  try {
    active();
    // Advancing now validates and detaches the full table before returning.
    current = records.next();
    signal.addEventListener("abort", dispose, { once: true });
  } catch (error) {
    throw failure(error);
  }
  return {
    async read(
      readSignal: AbortSignal,
    ): Promise<Uint8Array<ArrayBuffer> | null> {
      if (reading) {
        dispose();
        throw platformError("invalid_input");
      }
      reading = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      readSignal.addEventListener("abort", dispose, { once: true });
      try {
        if (readSignal.aborted) dispose();
        active();
        loan?.fill(0);
        loan = undefined;
        // Let cancellation messages run between bounded chunks, even when the
        // source contains many tiny records and the sink settles immediately.
        await interruptible(
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 0);
          }),
          owner.signal,
        );
        active();
        if (!current || current.done) return null;
        loan = new Uint8Array(65536);
        let written = 0;
        while (current && !current.done && written < loan.length) {
          const result = encoder.encodeInto(
            current.value.slice(offset),
            loan.subarray(written),
          );
          // encodeInto never splits a Unicode scalar; leave spare bytes when
          // the next scalar cannot fit, then resume it in the following loan.
          if (result.read === 0) break;
          offset += result.read;
          written += result.written;
          if (offset === current.value.length) {
            current = records.next();
            offset = 0;
          }
        }
        return loan.subarray(0, written);
      } catch (error) {
        throw failure(error);
      } finally {
        clearTimeout(timer);
        reading = false;
        readSignal.removeEventListener("abort", dispose);
      }
    },
    dispose,
  };
}
