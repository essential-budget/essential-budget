import {
  personalExportContextSchema,
  decodePersonalExportPart,
  requirePersonalExportResult,
  type PersonalExportRequest,
} from "@essential-budget/core/personal-export";
import {
  startPersonalArchive,
  advancePersonalArchiveData,
  advancePersonalArchiveImage,
  createPersonalArchiveManifest,
} from "@essential-budget/core/personal-archive";
import {
  readPersonalArchiveImages,
  type PersonalArchiveImage,
} from "@essential-budget/core/personal-archive-images";
import {
  portablePartMaxBytes,
  portablePageMaxEntries,
  portablePartSchema,
  portablePageSchema,
  portableEntryName,
  type PortablePart,
  type PortablePageLink,
} from "@essential-budget/core/portable-manifest";
import { partSpoolBatchSchema } from "@essential-budget/core/portable-part-spool";
import {
  advancePortableRows,
  requirePortableRowsComplete,
  type PortableRows,
} from "@essential-budget/core/portable-rows";
import { validateCapturedBackupImage } from "@essential-budget/core/backup-export-image";
import {
  decodeRecoveryIdentity,
  recoveryIdentitySha256,
  recoveryKeyMaterialSchema,
} from "@essential-budget/core/recovery-keys";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { SnapshotCursor } from "@essential-budget/core/backup-snapshot";
import type { HeldPersonalExport } from "./personal-export-session.js";
import type { PortablePartSpool } from "./portable-part-spool.js";
import { encryptPortableBytes } from "./portable-encryption.js";
import { interruptible } from "./async-request.js";

/** Compose one held personal capture into provisional encrypted entries. The caller
 * owns the spool and archive job and must fully verify output before delivery,
 * then dispose both. No plaintext data or descriptor list is persisted here. */
export async function writePortablePersonalExport(input: {
  held: HeldPersonalExport;
  material: unknown;
  spool: Pick<PortablePartSpool, "signal" | "append" | "seal" | "next">;
  read(request: PersonalExportRequest, signal: AbortSignal): Promise<unknown>;
  download(
    reference: PersonalArchiveImage,
    signal: AbortSignal,
  ): Promise<unknown>;
  append(name: string, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  createId(): string;
  progress?(): void;
}) {
  const { held, spool } = input;
  const owner = new AbortController(),
    stop = () => owner.abort();
  held.signal.addEventListener("abort", stop, { once: true });
  if (held.signal.aborted) stop();
  const signal = owner.signal;
  let imageRemainder: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  function active() {
    held.assertActive();
    if (signal.aborted || spool.signal.aborted)
      throw platformError("cancelled");
  }
  async function effect<T>(
    work: (signal: AbortSignal) => Promise<T>,
    erase?: (value: T) => void,
    nativeStorage = false,
  ): Promise<T> {
    active();
    const operation = new AbortController(),
      settlement = new AbortController(),
      abort = () => operation.abort();
    signal.addEventListener("abort", abort, { once: true });
    const deadline = performance.now() + 10000;
    let expired = false,
      received: { value: T } | undefined;
    const timer = setTimeout(() => {
      expired = true;
      operation.abort();
      settlement.abort();
    }, 10000);
    try {
      const pending = Promise.resolve()
        .then(() => {
          active();
          return work(operation.signal);
        })
        .then((value) => {
          if (operation.signal.aborted || performance.now() >= deadline) {
            erase?.(value);
            if (signal.aborted) throw platformError("cancelled");
            throw platformError("retry_later");
          }
          received = { value };
          return value;
        });
      // Native writes may invalidate storage before reporting their failure.
      // Preserve bounded settlement while passing cancellation to IO immediately.
      const value = await interruptible(
        pending,
        nativeStorage ? settlement.signal : operation.signal,
      );
      active();
      return value;
    } catch (error) {
      if (received) erase?.(received.value);
      const known = platformErrorSchema.safeParse(error);
      if (nativeStorage && known.success && known.data.code !== "cancelled")
        throw known.data;
      if (signal.aborted) throw platformError("cancelled");
      if (expired) throw platformError("retry_later");
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      operation.abort();
      settlement.abort();
    }
  }
  async function append(name: string, bytes: Uint8Array) {
    await effect(
      (signal) => input.append(name, bytes, signal),
      undefined,
      true,
    );
    input.progress?.();
  }
  function eraseBytes(value: unknown) {
    if (value instanceof Uint8Array && value.buffer instanceof ArrayBuffer)
      value.fill(0);
  }
  async function encryptedJson(value: unknown, recipient: string) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    try {
      return await effect(() =>
        encryptPortableBytes({ recipient, plaintext: bytes }),
      );
    } finally {
      bytes.fill(0);
    }
  }
  try {
    active();
    const capture = personalExportContextSchema.parse(held.capture),
      material = recoveryKeyMaterialSchema.parse(input.material);
    const key = decodeRecoveryIdentity(material.encryptedIdentity);
    if (
      (await effect(() => recoveryIdentitySha256(key))) !==
      material.identitySha256
    )
      throw platformError("recovery_invalid");
    await append("key.age", key);
    let progress = startPersonalArchive(capture),
      rows: PortableRows = {},
      parts: PortablePart[] = [];
    async function descriptor(part: PortablePart) {
      parts.push(part);
      if (parts.length === portablePageMaxEntries) {
        await spool.append(parts, signal);
        active();
        parts = [];
      }
    }
    let cursor: SnapshotCursor | null = { row: 1, byte: 0 };
    do {
      const request: PersonalExportRequest = {
        operation: "read",
        exportId: capture.exportId,
        cursor,
        limitBytes: portablePartMaxBytes,
      };
      const response = requirePersonalExportResult(
        request,
        await effect((signal) => input.read(request, signal)),
        capture.sourceId,
      );
      if (response.operation !== "read")
        throw platformError("recovery_invalid");
      const decoded = await effect(
        () =>
          decodePersonalExportPart(response, {
            context: capture,
            cursor,
            limitBytes: portablePartMaxBytes,
            offsets: progress.offsets,
          }),
        (value) => value.bytes.fill(0),
      );
      try {
        const next = advancePersonalArchiveData(
          capture,
          progress,
          decoded.part,
        );
        const encrypted = await effect(() =>
          encryptPortableBytes({
            recipient: material.recipient,
            plaintext: decoded.bytes,
          }),
        );
        const part = portablePartSchema.parse({
          kind: "data",
          id: input.createId(),
          entity: decoded.part.entity,
          offset: decoded.part.offset,
          rows: decoded.part.rows,
          plaintextBytes: encrypted.plaintextBytes,
          plaintextSha256: encrypted.plaintextSha256,
          ciphertextBytes: encrypted.ciphertextBytes,
          ciphertextSha256: encrypted.ciphertextSha256,
        });
        const nextRows = advancePortableRows(rows, part, decoded.bytes);
        await append(portableEntryName(part.id), encrypted.ciphertext);
        await descriptor(part);
        progress = next;
        rows = nextRows;
        if (decoded.part.entity === "file-object") {
          const images = readPersonalArchiveImages(
            decoded.bytes,
            imageRemainder,
            capture.sourceId,
          );
          imageRemainder.fill(0);
          imageRemainder = images.remainder;
          for (const reference of images.images) {
            const next = advancePersonalArchiveImage(
              capture,
              progress,
              reference.objectId,
            );
            const received = await effect(
              (signal) => input.download(structuredClone(reference), signal),
              eraseBytes,
            );
            let checked:
              | Awaited<ReturnType<typeof validateCapturedBackupImage>>
              | undefined;
            try {
              checked = await effect(
                () =>
                  validateCapturedBackupImage(
                    {
                      operation: "image",
                      generationId: capture.exportId,
                      ...reference,
                    },
                    received,
                  ),
                (value) => value.bytes.fill(0),
              );
              const encrypted = await effect(() =>
                encryptPortableBytes({
                  recipient: material.recipient,
                  plaintext: checked!.bytes,
                }),
              );
              const part = portablePartSchema.parse({
                kind: "image",
                id: input.createId(),
                ...reference,
                plaintextBytes: encrypted.plaintextBytes,
                plaintextSha256: encrypted.plaintextSha256,
                ciphertextBytes: encrypted.ciphertextBytes,
                ciphertextSha256: encrypted.ciphertextSha256,
              });
              await append(portableEntryName(part.id), encrypted.ciphertext);
              await descriptor(part);
              progress = next;
            } finally {
              eraseBytes(received);
              checked?.bytes.fill(0);
            }
          }
        } else if (imageRemainder.length !== 0)
          throw platformError("recovery_invalid");
        cursor = decoded.part.next;
      } finally {
        decoded.bytes.fill(0);
      }
    } while (cursor !== null);
    if (imageRemainder.length !== 0) throw platformError("recovery_invalid");
    if (parts.length > 0) {
      await spool.append(parts, signal);
      active();
      parts = [];
    }
    const count = await spool.seal(signal);
    active();
    if (count !== Math.ceil(progress.parts / portablePageMaxEntries))
      throw platformError("recovery_invalid");
    let nextPage: PortablePageLink | null = null;
    for (let position = count; position > 0; position--) {
      const batch = partSpoolBatchSchema.parse(await spool.next(signal));
      active();
      const expectedParts =
        position === count
          ? progress.parts - (count - 1) * portablePageMaxEntries
          : portablePageMaxEntries;
      if (
        batch.generationId !== capture.exportId ||
        batch.position !== position ||
        batch.parts.length !== expectedParts
      )
        throw platformError("recovery_invalid");
      const page = portablePageSchema.parse({
        format: "essential-budget-portable-page-v1",
        generationId: capture.exportId,
        id: input.createId(),
        position,
        nextPage,
        parts: batch.parts,
      });
      const encrypted = await encryptedJson(page, material.recipient);
      await append(portableEntryName(page.id), encrypted.ciphertext);
      nextPage = {
        id: page.id,
        ciphertextBytes: encrypted.ciphertextBytes,
        ciphertextSha256: encrypted.ciphertextSha256,
      };
    }
    if ((await spool.next(signal)) !== null)
      throw platformError("recovery_invalid");
    active();
    const manifest = createPersonalArchiveManifest(
      capture,
      progress,
      material,
      nextPage,
    );
    requirePortableRowsComplete(manifest, rows);
    const encrypted = await encryptedJson(manifest, material.recipient);
    await append("manifest.age", encrypted.ciphertext);
    active();
    return manifest;
  } catch (error) {
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    if (signal.aborted) throw platformError("cancelled");
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
    );
  } finally {
    owner.abort();
    held.signal.removeEventListener("abort", stop);
    imageRemainder.fill(0);
  }
}
