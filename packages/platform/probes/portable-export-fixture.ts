import { Decrypter, identityToRecipient } from "age-encryption";
import { platformError } from "@essential-budget/core/errors";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import {
  budgetPortableKinds,
  portableManifestSchema,
  portablePageSchema,
  portableEntryName,
} from "@essential-budget/core/portable-manifest";
import {
  startPortableProgress,
  advancePortableProgress,
  isPortableProgressComplete,
} from "@essential-budget/core/portable-progress";
import {
  backupExportEntryCursor,
  type BackupExportEntry,
  type BackupExportRequest,
} from "@essential-budget/core/backup-export-metadata";
import { hostedCatalogManifestSchema } from "@essential-budget/core/backup-catalog";
import { backupDownloadLeaseResultSchema } from "@essential-budget/core/backup-download-lease";
import type { BackupDownloadReference } from "@essential-budget/core/backup-export-image";
import type { RecoveryKeyMaterial } from "@essential-budget/core/recovery-keys";
import type { HeldBackupDownload } from "../src/backup-download-session.js";
import { executeRecoveryCrypto } from "../src/recovery-crypto.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";
export const exportFixtureId = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
export const exportFixturePassphrase = "synthetic maple river lantern compass";
export function exportFixtureCheck(
  value: boolean,
  message: string,
): asserts value {
  if (!value) throw new Error("Export fixture: " + message);
}
export async function prepareExportFixtureKey() {
  const reply = await executeRecoveryCrypto({
    requestId: exportFixtureId(1),
    operation: "prepare",
    input: {
      passphrase: exportFixturePassphrase,
      confirmation: exportFixturePassphrase,
      independentRecoveryConfirmed: true,
    },
  });
  exportFixtureCheck(reply.state === "prepared", "actual recovery enrollment");
  return reply.material;
}
/** Deliberately small synthetic inventories only; never production archive storage. */
export async function createPortableExportFixture(
  material: RecoveryKeyMaterial,
  budgetFragments: 2 | 254 = 2,
  includeImage = true,
  bulk = false,
) {
  const image = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGPUqr7EAAZMEGre2moAHaEDQSXYbkQAAAAASUVORK5CYII=",
    ),
    (character) => character.charCodeAt(0),
  );
  const metadata = {
    mimeType: "image/png" as const,
    byteSize: image.length,
    width: 3,
    height: 2,
    sha256: await portableBytesSha256(image),
  };
  const plain = new Map<string, Uint8Array<ArrayBuffer>>([
    [
      "budget",
      new TextEncoder().encode(
        JSON.stringify({
          id: exportFixtureId(2),
          name: "Synthetic budget ".repeat(bulk ? 400000 : 60),
          currency: "USD",
        }) + "\n",
      ),
    ],
    [
      "budget-guard",
      new TextEncoder().encode(
        JSON.stringify({
          budget_id: exportFixtureId(2),
          currency_locked: true,
        }) + "\n",
      ),
    ],
    [
      "file-object",
      new TextEncoder().encode(
        JSON.stringify({
          id: exportFixtureId(5),
          budget_id: exportFixtureId(2),
          ...metadata,
        }) + "\n",
      ),
    ],
  ]);
  if (!includeImage) plain.delete("file-object");
  const imageCount = includeImage ? 1 : 0;
  const entries: BackupExportEntry[] = [],
    ciphertext = new Map<string, Uint8Array<ArrayBuffer>>();
  let position = 0,
    byteCount = 0;
  for (const entity of ["budget", "budget-guard", "file-object"] as const) {
    const bytes = plain.get(entity);
    if (!bytes) continue;
    byteCount += bytes.length;
    const fragments = entity === "budget" ? budgetFragments : 1;
    for (let n = 0; n < fragments; n++) {
      const offset = Math.floor((n * bytes.length) / fragments),
        end = Math.floor(((n + 1) * bytes.length) / fragments);
      const encrypted = await encryptPortableBytes({
        recipient: material.recipient,
        plaintext: bytes.subarray(offset, end),
      });
      const id = exportFixtureId(100 + position);
      ciphertext.set(id, new Uint8Array(encrypted.ciphertext));
      entries.push({
        kind: "data",
        id,
        entity,
        offset,
        rows: n === fragments - 1 ? 1 : 0,
        position: ++position,
        plaintextBytes: encrypted.plaintextBytes,
        plaintextSha256: encrypted.plaintextSha256,
        ciphertextBytes: encrypted.ciphertextBytes,
        ciphertextSha256: encrypted.ciphertextSha256,
      });
    }
  }
  const contents = Object.fromEntries(
    budgetPortableKinds.map((kind) => [kind, plain.has(kind) ? 1 : 0]),
  );
  const manifest = hostedCatalogManifestSchema.parse({
    format: "essential-budget-hosted-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: exportFixtureId(1),
    sourceId: exportFixtureId(2),
    sourceRevision: 5,
    capturedAt: "2026-11-01T12:00:00.000Z",
    currencyLocked: true,
    key: {
      keyId: material.keyId,
      recipient: material.recipient,
      identitySha256: material.identitySha256,
    },
    firstPage: {
      id: exportFixtureId(6),
      ciphertextBytes: 512,
      ciphertextSha256: "a".repeat(64),
    },
    pageCount: Math.ceil((entries.length + imageCount) / 256),
    dataPartCount: entries.length,
    imageCount,
    rowCount: plain.size,
    byteCount,
    contents,
  });
  entries.reverse();
  if (includeImage)
    entries.unshift({
      kind: "image-reference",
      objectId: exportFixtureId(5),
      metadata,
    });
  const lease = backupDownloadLeaseResultSchema.parse({
    state: "download-ready",
    requestId: exportFixtureId(4),
    downloadId: exportFixtureId(3),
    budgetId: manifest.sourceId,
    generationId: manifest.generationId,
    capturedAt: manifest.capturedAt,
    expiresAt: "2026-11-01T12:02:00.000Z",
    rowCount: manifest.rowCount,
    byteCount,
    imageCount,
    material,
    root: {
      id: exportFixtureId(7),
      ciphertextBytes: 512,
      ciphertextSha256: "b".repeat(64),
    },
  });
  exportFixtureCheck(lease.state === "download-ready", "fixture held shape");
  const owner = new AbortController();
  const held: HeldBackupDownload = {
    lease,
    signal: owner.signal,
    assertActive() {
      if (owner.signal.aborted) throw platformError("cancelled");
    },
  };
  let generated = 10000;
  return {
    held,
    owner,
    manifest,
    entries,
    plain,
    image,
    ciphertext,
    createId: () => exportFixtureId(generated++),
    async metadata(request: BackupExportRequest) {
      exportFixtureCheck(
        request.downloadId === lease.downloadId &&
          request.generationId === lease.generationId,
        "bound metadata identity",
      );
      if (request.operation === "context")
        return {
          state: "export-context",
          downloadId: lease.downloadId,
          manifest,
        };
      const start =
        request.cursor === null
          ? 0
          : entries.findIndex(
              (entry) =>
                JSON.stringify(backupExportEntryCursor(entry)) ===
                JSON.stringify(request.cursor),
            ) + 1;
      exportFixtureCheck(request.cursor === null || start > 0, "known cursor");
      const page = entries.slice(start, start + request.limit);
      return {
        state: "export-page",
        downloadId: lease.downloadId,
        generationId: lease.generationId,
        cursor: request.cursor,
        entries: page,
        next:
          start + page.length < entries.length
            ? backupExportEntryCursor(page.at(-1)!)
            : null,
      };
    },
    async download(reference: BackupDownloadReference) {
      exportFixtureCheck(
        reference.generationId === lease.generationId,
        "bound byte identity",
      );
      if ("operation" in reference) {
        exportFixtureCheck(
          reference.objectId === exportFixtureId(5),
          "captured image identity",
        );
        return new Uint8Array(image);
      }
      const bytes = ciphertext.get(reference.id);
      exportFixtureCheck(bytes !== undefined, "captured data identity");
      return new Uint8Array(bytes);
    },
  };
}
/** Recover using only archive entries and the independent passphrase. Expected
 * synthetic logical contents are used solely for comparison after decryption. */
export async function recoverPortableExportFixture(
  archive: {
    readonly size: number;
    get(name: string): Uint8Array | undefined | Promise<Uint8Array | undefined>;
  },
  expected: Pick<
    Awaited<ReturnType<typeof createPortableExportFixture>>,
    "manifest" | "plain" | "image"
  > & { imageObjectId?: string },
  passphrase = exportFixturePassphrase,
) {
  exportFixtureCheck(
    archive.size <= 300,
    "bounded synthetic recovery inventory",
  );
  const key = await archive.get("key.age"),
    root = await archive.get("manifest.age");
  exportFixtureCheck(
    key !== undefined && root !== undefined,
    "required archive entries",
  );
  const keyReader = new Decrypter();
  keyReader.addPassphrase(passphrase);
  const identity = (await keyReader.decrypt(key, "text")).trim();
  const reader = new Decrypter();
  reader.addIdentity(identity);
  const manifest = portableManifestSchema.parse(
    JSON.parse(await reader.decrypt(root, "text")) as unknown,
  );
  exportFixtureCheck(
    (await identityToRecipient(identity)) === manifest.key.recipient,
    "recovered recipient",
  );
  exportFixtureCheck(
    (await portableBytesSha256(key)) === manifest.key.identitySha256,
    "recovered identity digest",
  );
  exportFixtureCheck(
    manifest.scope === "budget" &&
      manifest.currencyLocked === expected.manifest.currencyLocked &&
      manifest.sourceId === expected.manifest.sourceId &&
      manifest.generationId === expected.manifest.generationId &&
      manifest.createdAt === expected.manifest.capturedAt,
    "captured root values",
  );
  let progress = startPortableProgress(manifest);
  const used = new Set(["key.age", "manifest.age"]),
    data = new Map<string, number[]>();
  let images = 0;
  while (progress.nextPage !== null) {
    const link = progress.nextPage,
      name = portableEntryName(link.id),
      bytes = await archive.get(name);
    exportFixtureCheck(
      bytes !== undefined && !used.has(name),
      "unique linked page",
    );
    used.add(name);
    exportFixtureCheck(
      bytes.length === link.ciphertextBytes &&
        (await portableBytesSha256(bytes)) === link.ciphertextSha256,
      "page cipher binding",
    );
    const page = portablePageSchema.parse(
      JSON.parse(await reader.decrypt(bytes, "text")) as unknown,
    );
    const next = advancePortableProgress(manifest, progress, page);
    for (const part of page.parts) {
      const name = portableEntryName(part.id),
        bytes = await archive.get(name);
      exportFixtureCheck(
        bytes !== undefined && !used.has(name),
        "unique linked part",
      );
      used.add(name);
      exportFixtureCheck(
        bytes.length === part.ciphertextBytes &&
          (await portableBytesSha256(bytes)) === part.ciphertextSha256,
        "part cipher binding",
      );
      const plain = await reader.decrypt(bytes);
      exportFixtureCheck(
        plain.length === part.plaintextBytes &&
          (await portableBytesSha256(plain)) === part.plaintextSha256,
        "actual recovered plaintext",
      );
      if (part.kind === "image") {
        exportFixtureCheck(
          part.objectId === (expected.imageObjectId ?? exportFixtureId(5)) &&
            plain.length === expected.image.length &&
            plain.every((byte, n) => byte === expected.image[n]),
          "exact captured image recovery",
        );
        images++;
      } else {
        const prior = data.get(part.entity) ?? [];
        exportFixtureCheck(part.offset === prior.length, "fragment sequence");
        data.set(part.entity, prior.concat(Array.from(plain)));
      }
    }
    progress = next;
  }
  exportFixtureCheck(
    isPortableProgressComplete(manifest, progress) &&
      images === expected.manifest.imageCount &&
      used.size === archive.size,
    "complete logical inventory",
  );
  for (const [entity, bytes] of expected.plain) {
    const recovered = data.get(entity);
    exportFixtureCheck(
      recovered !== undefined &&
        recovered.length === bytes.length &&
        bytes.every((byte, n) => byte === recovered[n]),
      "exact logical row recovery",
    );
  }
  return {
    entries: used.size,
    pages: progress.pages,
    parts: progress.parts,
    images,
  };
}
