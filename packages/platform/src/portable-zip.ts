import { Uint8ArrayReader, ZipWriter } from "@zip.js/zip.js";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import {
  capturePortableZipInput,
  completePortableZipEntry,
  portableZipCentralMaxBytes,
  portableZipEndBytes,
} from "@essential-budget/core/portable-zip";
import { interruptible } from "./async-request.js";

/** Emit one bounded stored entry. The caller owns uniqueness, disk staging,
 * destination disposal after failure, full directory assembly and readback.
 * This primitive neither closes the destination nor establishes recovery. */
export async function writePortableZipEntry(
  input: unknown,
  emit: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>,
  signal: AbortSignal,
) {
  let captured: ReturnType<typeof capturePortableZipInput>;
  try {
    captured = capturePortableZipInput(input);
  } catch {
    throw platformError("invalid_input");
  }
  if (signal.aborted) throw platformError("cancelled");
  let active = true,
    closing = false,
    written = 0,
    tailBytes = 0;
  let sinkFailure: ReturnType<typeof platformErrorSchema.parse> | undefined;
  const tail = new Uint8Array(portableZipCentralMaxBytes + portableZipEndBytes);
  const output = new WritableStream<Uint8Array>({
    async write(chunk) {
      if (!active || signal.aborted) throw platformError("cancelled");
      if (closing) {
        if (tailBytes + chunk.byteLength > tail.byteLength)
          throw platformError("recovery_failed");
        tail.set(chunk, tailBytes);
        tailBytes += chunk.byteLength;
      } else {
        if (written + chunk.byteLength > captured.localBytes)
          throw platformError("recovery_failed");
        written += chunk.byteLength;
        try {
          await interruptible(emit(new Uint8Array(chunk)), signal);
        } catch (error) {
          // The library annotates sink errors. Keep a validated private copy
          // before it crosses that boundary; never relax the error schema.
          const known = platformErrorSchema.safeParse(error);
          if (known.success) sinkFailure = known.data;
          throw error;
        }
      }
    },
  });
  try {
    const writer = new ZipWriter(output, {
      level: 0,
      compressionMethod: 0,
      zip64: true,
      supportZip64SplitFile: false,
      dataDescriptor: true,
      dataDescriptorSignature: true,
      useWebWorkers: false,
      extendedTimestamp: false,
      msDosCompatible: true,
      lastModDate: new Date(1980, 0, 1),
      offset: captured.offset,
      preventClose: true,
    });
    await interruptible(
      writer.add(captured.name, new Uint8ArrayReader(captured.bytes), {
        signal,
      }),
      signal,
    );
    closing = true;
    await interruptible(writer.close(), signal);
    if (signal.aborted) throw platformError("cancelled");
    return completePortableZipEntry(
      tail.subarray(0, tailBytes),
      {
        name: captured.name,
        offset: captured.offset,
        bytes: captured.bytes.byteLength,
      },
      written,
    );
  } catch (error) {
    if (signal.aborted) throw platformError("cancelled");
    if (sinkFailure) throw sinkFailure;
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_failed",
    );
  } finally {
    active = false;
  }
}
