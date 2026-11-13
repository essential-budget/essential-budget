import { Reader, ZipReader, type CreateReadableOptions } from "@zip.js/zip.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  ageStreamChunkBytes,
  ageX25519HeaderBytes,
  requireAgeX25519Header,
} from "@essential-budget/core/age-stream";
import { platformError } from "@essential-budget/core/errors";
import { isRecoveryIdentityFile } from "@essential-budget/core/recovery-keys";
import {
  reportArchiveNames,
  reportArchiveReceiptSchema,
} from "@essential-budget/core/report-archive";
import { inspectPortableCiphertext } from "@essential-budget/core/portable-cipher";
import {
  inspectReportZipCentral,
  inspectReportZipEnd,
  inspectReportZipLocal,
  requireReportZipLayout,
} from "@essential-budget/core/report-zip";
import {
  storedZipCentralBytes,
  storedZipLocalBytes,
} from "@essential-budget/core/stored-zip";
import { capturePortableZipRange } from "@essential-budget/core/portable-zip-read";
import { countSchema } from "@essential-budget/core/primitives";
import { openReportArchiveIo } from "./report-archive-io.js";
import type { PortableZipSource } from "./portable-zip-read.js";

/** Read back an immutable owned archive without buffering the document. A
 * successful result proves exact agreement with the writer receipt and CRCs;
 * it does not decrypt the identity or authorize delivery in a user context. */
export async function verifyReportArchive(input: {
  source: PortableZipSource;
  receipt: unknown;
  signal: AbortSignal;
}): Promise<void> {
  const io = openReportArchiveIo(input.signal);
  let reader: ZipReader<undefined> | undefined;
  const archiveHash = sha256.create();
  try {
    const expected = reportArchiveReceiptSchema.parse(input.receipt);
    const source = {
      byteLength: input.source.byteLength,
      read: input.source.read.bind(input.source),
    };
    if (source.byteLength !== expected.bytes)
      throw platformError("recovery_invalid");
    const directory = inspectReportZipEnd(
      await io.read(source, { offset: source.byteLength - 98, length: 98 }),
      source.byteLength,
    );
    const central = await io.read(source, {
      offset: directory.offset,
      length: directory.bytes,
    });
    let at = 0;
    const records = [];
    for (let index = 0; index < 3; index++) {
      const length = storedZipCentralBytes(central.subarray(at, at + 46));
      records.push(inspectReportZipCentral(central.subarray(at, at + length)));
      at += length;
    }
    if (at !== central.length) throw platformError("recovery_invalid");
    const entries = requireReportZipLayout(records, directory);
    const facts = [expected.key, expected.manifest, expected.document];
    for (const [index, entry] of entries.entries()) {
      if (entry.bytes !== facts[index]!.bytes)
        throw platformError("recovery_invalid");
      const [header, descriptor] = await Promise.all([
        io.read(source, {
          offset: entry.offset,
          length: 50 + entry.name.length,
        }),
        io.read(source, {
          offset: entry.offset + storedZipLocalBytes(entry) - 24,
          length: 24,
        }),
      ]);
      inspectReportZipLocal(header, descriptor, entry);
    }
    class ArchiveReader extends Reader<undefined> {
      constructor() {
        super(undefined);
        this.size = source.byteLength;
      }
      override createReadable(options?: CreateReadableOptions) {
        return super.createReadable({
          ...options,
          chunkSize: ageStreamChunkBytes,
        });
      }
      override readUint8Array(offset: number, length: number) {
        return io.read(source, { offset, length });
      }
    }
    reader = new ZipReader(new ArchiveReader(), {
      strictness: "strict",
      checkSignature: true,
      useWebWorkers: false,
    });
    const items = await io.run(() => reader!.getEntries());
    if (items.length !== 3) throw platformError("recovery_invalid");
    for (const [index, item] of items.entries()) {
      const fact = facts[index]!;
      if (
        item.filename !== reportArchiveNames[index] ||
        item.directory ||
        item.uncompressedSize !== fact.bytes
      )
        throw platformError("recovery_invalid");
      const hash = sha256.create();
      const prefix = new Uint8Array(
        index === 2 ? ageX25519HeaderBytes : fact.bytes,
      );
      let received = 0,
        prefixBytes = 0;
      try {
        await io.run((signal) =>
          item.getData(
            new WritableStream<Uint8Array>({
              write(raw) {
                io.active();
                const bytes = capturePortableZipRange(raw, raw.byteLength);
                received = countSchema.parse(received + bytes.byteLength);
                if (received > fact.bytes)
                  throw platformError("recovery_invalid");
                hash.update(bytes);
                const length = Math.min(
                  prefix.length - prefixBytes,
                  bytes.length,
                );
                prefix.set(bytes.subarray(0, length), prefixBytes);
                prefixBytes += length;
              },
            }),
            { signal, checkSignature: true },
          ),
        );
        if (
          received !== fact.bytes ||
          prefixBytes !== prefix.length ||
          bytesToHex(hash.digest()) !== fact.sha256
        )
          throw platformError("recovery_invalid");
        if (index === 0) {
          if (!isRecoveryIdentityFile(prefix))
            throw platformError("recovery_invalid");
        } else if (index === 1) {
          inspectPortableCiphertext(prefix);
        } else requireAgeX25519Header(prefix);
      } finally {
        hash.destroy();
      }
    }
    await io.run(() => reader!.close());
    reader = undefined;
    // Include framing bytes as well as payloads in the independent full-file
    // readback digest. Per-entry CRC and hashes above remain mandatory.
    for (
      let offset = 0;
      offset < source.byteLength;
      offset += ageStreamChunkBytes
    ) {
      archiveHash.update(
        await io.read(source, {
          offset,
          length: Math.min(ageStreamChunkBytes, source.byteLength - offset),
        }),
      );
    }
    if (bytesToHex(archiveHash.digest()) !== expected.sha256)
      throw platformError("recovery_invalid");
    io.active();
  } catch (error) {
    throw io.failure(error, "recovery_invalid");
  } finally {
    archiveHash.destroy();
    io.close();
    void reader?.close().catch(() => {});
  }
}
