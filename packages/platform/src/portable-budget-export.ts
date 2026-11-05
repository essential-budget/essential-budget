import {
  requireBackupExportContext,
  requireBackupExportResult,
  type BackupExportRequest,
  type BackupExportCursor,
} from "@essential-budget/core/backup-export-metadata";
import {
  startPortableExport,
  advancePortableExport,
  createPortableExportManifest,
} from "@essential-budget/core/portable-export";
import {
  portablePageMaxEntries,
  portablePageSchema,
  portablePartSchema,
  portableEntryName,
  type PortablePageLink,
  type PortablePart,
} from "@essential-budget/core/portable-manifest";
import {
  validateCapturedBackupImage,
  type BackupDownloadReference,
} from "@essential-budget/core/backup-export-image";
import { validateBackupObject } from "@essential-budget/core/backup-object";
import {
  decodeRecoveryIdentity,
  recoveryIdentitySha256,
} from "@essential-budget/core/recovery-keys";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { HeldBackupDownload } from "./backup-download-session.js";
import { encryptPortableBytes } from "./portable-encryption.js";
import { interruptible } from "./async-request.js";

/** Write one held budget generation through a bounded sink. The owner must still
 * finalize, fully verify the archive and retain storage until delivery completes.
 * Neither the held session nor caller-owned staging is released here. */
export async function writePortableBudgetExport(input: {
  held: HeldBackupDownload;
  metadata(request: BackupExportRequest, signal: AbortSignal): Promise<unknown>;
  /** Return one owned transfer buffer; it is cleared after use or cancellation. */
  download(
    reference: BackupDownloadReference,
    signal: AbortSignal,
  ): Promise<unknown>;
  append(name: string, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  createId(): string;
  progress?(): void;
}) {
  const { held } = input;
  const signal = held.signal;
  function active() {
    held.assertActive();
    if (signal.aborted) throw platformError("cancelled");
  }
  async function effect<T>(
    work: () => Promise<T>,
    erase?: (value: T) => void,
  ): Promise<T> {
    active();
    let received: { value: T } | undefined;
    try {
      const pending = Promise.resolve()
        .then(() => {
          active();
          return work();
        })
        .then((value) => {
          try {
            active();
          } catch (error) {
            erase?.(value);
            throw error;
          }
          received = { value };
          return value;
        });
      const value = await interruptible(pending, signal);
      active();
      return value;
    } catch (error) {
      if (received) erase?.(received.value);
      throw error;
    }
  }
  function eraseBytes(value: unknown) {
    if (value instanceof Uint8Array && value.buffer instanceof ArrayBuffer)
      value.fill(0);
  }
  async function encryptedJson(value: unknown, recipient: string) {
    const plaintext = new TextEncoder().encode(JSON.stringify(value));
    try {
      return await effect(() => encryptPortableBytes({ recipient, plaintext }));
    } finally {
      plaintext.fill(0);
    }
  }
  async function append(name: string, bytes: Uint8Array) {
    await effect(() => input.append(name, bytes, signal));
    input.progress?.();
  }
  try {
    active();
    const identity = {
      downloadId: held.lease.downloadId,
      generationId: held.lease.generationId,
    };
    const request = { ...identity, operation: "context" as const };
    const reply = requireBackupExportResult(
      request,
      await effect(() => input.metadata(request, signal)),
    );
    if (reply.state !== "export-context")
      throw platformError("file_unavailable");
    const context = requireBackupExportContext(held.lease, reply);
    const manifest = context.manifest;
    let progress = startPortableExport(manifest);
    let position = Math.ceil(
      (manifest.dataPartCount + manifest.imageCount) / portablePageMaxEntries,
    );
    let nextPage: PortablePageLink | null = null;
    let parts: PortablePart[] = [];
    const key = decodeRecoveryIdentity(held.lease.material.encryptedIdentity);
    if (
      (await effect(() => recoveryIdentitySha256(key))) !==
      manifest.key.identitySha256
    )
      throw platformError("recovery_invalid");
    await append("key.age", key);
    async function flushPage() {
      if (parts.length === 0) return;
      const page = portablePageSchema.parse({
        format: "essential-budget-portable-page-v1",
        generationId: manifest.generationId,
        id: input.createId(),
        position,
        nextPage,
        parts: [...parts].reverse(),
      });
      const encrypted = await encryptedJson(page, manifest.key.recipient);
      await append(portableEntryName(page.id), encrypted.ciphertext);
      nextPage = {
        id: page.id,
        ciphertextBytes: encrypted.ciphertextBytes,
        ciphertextSha256: encrypted.ciphertextSha256,
      };
      position--;
      parts = [];
    }
    let cursor: BackupExportCursor | null = null;
    do {
      const request: BackupExportRequest = {
        ...identity,
        operation: "page",
        cursor,
        limit: portablePageMaxEntries,
      };
      const page = requireBackupExportResult(
        request,
        await effect(() => input.metadata(request, signal)),
      );
      if (page.state !== "export-page") throw platformError("file_unavailable");
      for (const entry of page.entries) {
        active();
        const next = advancePortableExport(manifest, progress, entry);
        let part: PortablePart;
        let ciphertext: Uint8Array;
        if (entry.kind === "image-reference") {
          const reference: BackupDownloadReference = {
            operation: "image",
            generationId: manifest.generationId,
            objectId: entry.objectId,
            metadata: entry.metadata,
          };
          const bytes = await effect(
            () => input.download(reference, signal),
            eraseBytes,
          );
          let checked:
            Awaited<ReturnType<typeof validateCapturedBackupImage>> | undefined;
          try {
            checked = await effect(
              () => validateCapturedBackupImage(reference, bytes),
              (value) => value.bytes.fill(0),
            );
            const encrypted = await effect(() =>
              encryptPortableBytes({
                recipient: manifest.key.recipient,
                plaintext: checked!.bytes,
              }),
            );
            part = portablePartSchema.parse({
              kind: "image",
              id: input.createId(),
              objectId: entry.objectId,
              metadata: entry.metadata,
              plaintextBytes: encrypted.plaintextBytes,
              plaintextSha256: encrypted.plaintextSha256,
              ciphertextBytes: encrypted.ciphertextBytes,
              ciphertextSha256: encrypted.ciphertextSha256,
            });
            ciphertext = encrypted.ciphertext;
          } finally {
            eraseBytes(bytes);
            checked?.bytes.fill(0);
          }
        } else {
          const reference: BackupDownloadReference = {
            id: entry.id,
            generationId: manifest.generationId,
            ciphertextBytes: entry.ciphertextBytes,
            ciphertextSha256: entry.ciphertextSha256,
          };
          const bytes = await effect(
            () => input.download(reference, signal),
            eraseBytes,
          );
          try {
            const checked = await effect(() =>
              validateBackupObject(reference, bytes),
            );
            part = portablePartSchema.parse({
              kind: "data",
              id: entry.id,
              entity: entry.entity,
              offset: entry.offset,
              rows: entry.rows,
              plaintextBytes: entry.plaintextBytes,
              plaintextSha256: entry.plaintextSha256,
              ciphertextBytes: entry.ciphertextBytes,
              ciphertextSha256: entry.ciphertextSha256,
            });
            ciphertext = checked.ciphertext;
          } finally {
            eraseBytes(bytes);
          }
        }
        await append(portableEntryName(part.id), ciphertext);
        progress = next;
        parts.push(part);
        if (parts.length === portablePageMaxEntries) await flushPage();
      }
      cursor = page.next;
    } while (cursor !== null);
    await flushPage();
    if (position !== 0 || nextPage === null)
      throw platformError("recovery_invalid");
    const portable = createPortableExportManifest(manifest, progress, nextPage);
    const encrypted = await encryptedJson(portable, manifest.key.recipient);
    await append("manifest.age", encrypted.ciphertext);
    active();
    return portable;
  } catch (error) {
    active();
    const known = platformErrorSchema.safeParse(error);
    if (known.success) throw known.data;
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_invalid",
    );
  }
}
