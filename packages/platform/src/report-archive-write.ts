import {
  Reader,
  Uint8ArrayReader,
  ZipWriter,
  type CreateReadableOptions,
} from "@zip.js/zip.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  ageStreamChunkBytes,
  ageX25519HeaderBytes,
  requireAgeX25519Header,
} from "@essential-budget/core/age-stream";
import { platformError } from "@essential-budget/core/errors";
import { countSchema } from "@essential-budget/core/primitives";
import {
  decodeRecoveryIdentity,
  recoveryKeyMaterialSchema,
} from "@essential-budget/core/recovery-keys";
import {
  encodeReportManifest,
  reportArchiveReceiptSchema,
  reportManifestSchema,
} from "@essential-budget/core/report-archive";
import { openReportArchiveIo } from "./report-archive-io.js";
import { encryptPortableBytes } from "./portable-encryption.js";
import type { PortableZipSource } from "./portable-zip-read.js";

/** Dedicated disposable Worker only. The source contains a completed encrypted
 * document. All output stays provisional until strict full readback succeeds.
 * emit must persist/copy its <=64 KiB loan before resolving. */
export async function writeReportArchive(input: {
  key: unknown;
  createdAt: unknown;
  document: unknown;
  source: PortableZipSource;
  emit(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void>;
  signal: AbortSignal;
}) {
  if (input.signal.aborted) throw platformError("cancelled");
  let key: ReturnType<typeof recoveryKeyMaterialSchema.parse>;
  let captured: ReturnType<typeof reportManifestSchema.parse>;
  let metadata: Uint8Array<ArrayBuffer>;
  try {
    key = recoveryKeyMaterialSchema.parse(input.key);
    captured = reportManifestSchema.parse({
      format: "essential-budget-report-v1",
      createdAt: input.createdAt,
      key: {
        keyId: key.keyId,
        recipient: key.recipient,
        identitySha256: key.identitySha256,
      },
      document: input.document,
    });
    metadata = encodeReportManifest(captured);
  } catch {
    throw platformError("invalid_input");
  }
  const io = openReportArchiveIo(input.signal);
  const emit = input.emit.bind(input);
  const archiveHash = sha256.create(),
    documentHash = sha256.create();
  let written = 0,
    consumed = 0;
  try {
    const identity = decodeRecoveryIdentity(key.encryptedIdentity);
    if (bytesToHex(sha256(identity)) !== key.identitySha256)
      throw platformError("invalid_input");
    const source = {
      byteLength: input.source.byteLength,
      read: input.source.read.bind(input.source),
    };
    if (source.byteLength !== captured.document.ciphertextBytes)
      throw platformError("invalid_input");
    requireAgeX25519Header(
      await io.read(source, { offset: 0, length: ageX25519HeaderBytes }),
    );
    const encrypted = await io.run(() =>
      encryptPortableBytes({ recipient: key.recipient, plaintext: metadata }),
    );
    metadata.fill(0);
    class DocumentReader extends Reader<undefined> {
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
      override async readUint8Array(offset: number, length: number) {
        if (offset !== consumed) throw platformError("recovery_failed");
        const bytes = await io.read(source, { offset, length });
        documentHash.update(bytes);
        consumed = countSchema.parse(consumed + bytes.byteLength);
        return bytes;
      }
    }
    const output = new WritableStream<Uint8Array>({
      async write(value) {
        io.active();
        if (
          !(value instanceof Uint8Array) ||
          !(value.buffer instanceof ArrayBuffer)
        )
          throw platformError("recovery_failed");
        for (let at = 0; at < value.byteLength; at += ageStreamChunkBytes) {
          const bytes = new Uint8Array(
            value.subarray(at, at + ageStreamChunkBytes),
          );
          try {
            archiveHash.update(bytes);
            written = countSchema.parse(written + bytes.byteLength);
            await io.run((signal) => emit(bytes, signal));
          } finally {
            bytes.fill(0);
          }
        }
      },
    });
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
      preventClose: true,
    });
    for (const [name, reader] of [
      ["key.age", new Uint8ArrayReader(identity)],
      ["manifest.age", new Uint8ArrayReader(encrypted.ciphertext)],
      ["document.age", new DocumentReader()],
    ] as const)
      await io.run((signal) => writer.add(name, reader, { signal }));
    if (
      consumed !== source.byteLength ||
      bytesToHex(documentHash.digest()) !== captured.document.ciphertextSha256
    )
      throw platformError("recovery_invalid");
    await io.run(() => writer.close());
    io.active();
    return Object.freeze(
      reportArchiveReceiptSchema.parse({
        bytes: written,
        sha256: bytesToHex(archiveHash.digest()),
        key: { bytes: identity.byteLength, sha256: key.identitySha256 },
        manifest: {
          bytes: encrypted.ciphertextBytes,
          sha256: encrypted.ciphertextSha256,
        },
        document: {
          bytes: consumed,
          sha256: captured.document.ciphertextSha256,
        },
      }),
    );
  } catch (error) {
    throw io.failure(error, "recovery_failed");
  } finally {
    metadata.fill(0);
    archiveHash.destroy();
    documentHash.destroy();
    io.close();
  }
}
