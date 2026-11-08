import {
  archiveReceiptBytesFor,
  archiveReceiptRecordBytes,
  decodeArchiveReceipt,
  matchesArchiveReceipt,
} from "@essential-budget/core/archive-receipt";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import { capturePortableZipRange } from "@essential-budget/core/portable-zip-read";
import {
  scanPortableZip,
  type PortableZipSource,
} from "./portable-zip-read.js";
import type { PortableZipEntry } from "@essential-budget/core/portable-zip";
import { interruptible } from "./async-request.js";

/** Verify every entry against its independently staged intended digest. Results
 * remain provisional until exhaustion. The owner keeps both sources immutable,
 * discards staging after any failure/early return, and validates format semantics. */
export async function* verifyPortableArchive(input: {
  source: PortableZipSource;
  receipts: PortableZipSource;
  entries: number;
  reserveName(name: string, signal: AbortSignal): Promise<boolean>;
  signal: AbortSignal;
}): AsyncGenerator<
  {
    entry: Readonly<PortableZipEntry>;
    bytes: Uint8Array<ArrayBuffer>;
  },
  void
> {
  const { signal, entries } = input;
  const readReceipt = input.receipts.read.bind(input.receipts);
  let observed = 0;
  try {
    if (signal.aborted) throw platformError("cancelled");
    if (input.receipts.byteLength !== archiveReceiptBytesFor(entries))
      throw platformError("recovery_invalid");
    for await (const item of scanPortableZip(input)) {
      if (observed >= entries) throw platformError("recovery_invalid");
      const range = Object.freeze({
        offset: observed * archiveReceiptRecordBytes,
        length: archiveReceiptRecordBytes,
      });
      const [bytes, receiptBytes] = await Promise.all([
        item.read(),
        interruptible(
          Promise.resolve().then(() => readReceipt(range, signal)),
          signal,
        ),
      ]);
      const expected = decodeArchiveReceipt(
        capturePortableZipRange(receiptBytes, archiveReceiptRecordBytes),
      );
      const sha256 = await portableBytesSha256(bytes);
      if (signal.aborted) throw platformError("cancelled");
      if (
        !matchesArchiveReceipt(expected, {
          name: item.entry.name,
          bytes: bytes.length,
          sha256,
        })
      )
        throw platformError("recovery_invalid");
      observed++;
      yield { entry: item.entry, bytes };
    }
    if (signal.aborted) throw platformError("cancelled");
    if (observed !== entries) throw platformError("recovery_invalid");
  } catch (error) {
    if (signal.aborted) throw platformError("cancelled");
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
    );
  }
}
