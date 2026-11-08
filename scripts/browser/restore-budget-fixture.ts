import { budgetRow, account } from "../tests/portable-restore-fixture.js";
import { id } from "../tests/mutation-fixture.js";
import { prepareExportFixtureKey } from "../../packages/platform/probes/portable-export-fixture.js";
import { encryptPortableBytes } from "../../packages/platform/src/portable-encryption.js";
import { writePortableZipEntry } from "../../packages/platform/src/portable-zip.js";
import { encodePortableZipEnd } from "../../packages/core/src/portable-zip.js";
import { decodeRecoveryIdentity } from "../../packages/core/src/recovery-keys.js";
import {
  portableManifestSchema,
  portablePageSchema,
  portablePartSchema,
  portableEntryName,
  budgetPortableKinds,
} from "../../packages/core/src/portable-manifest.js";

/** Complete synthetic budget companion for the personal export's retained sort
 * reference. Encryption and ZIP bytes use the production format primitives. */
export async function createRestoreBudgetFixture() {
  const material = await prepareExportFixtureKey(),
    recipient = material.recipient;
  const entries = new Map<string, Uint8Array>([
    ["key.age", decodeRecoveryIdentity(material.encryptedIdentity)],
  ]);
  const rows = [
    { entity: "budget", row: budgetRow },
    {
      entity: "budget-guard",
      row: { budget_id: budgetRow.id, currency_locked: true },
    },
    { entity: "account", row: account },
  ] as const;
  const parts = [];
  for (const [index, value] of rows.entries()) {
    const encrypted = await encryptPortableBytes({
      recipient,
      plaintext: new TextEncoder().encode(JSON.stringify(value.row) + "\n"),
    });
    const part = portablePartSchema.parse({
      kind: "data",
      id: id(70010 + index),
      entity: value.entity,
      offset: 0,
      rows: 1,
      plaintextBytes: encrypted.plaintextBytes,
      plaintextSha256: encrypted.plaintextSha256,
      ciphertextBytes: encrypted.ciphertextBytes,
      ciphertextSha256: encrypted.ciphertextSha256,
    });
    parts.push(part);
    entries.set(portableEntryName(part.id), encrypted.ciphertext);
  }
  const pageId = id(70020),
    generationId = id(70000);
  const page = portablePageSchema.parse({
    format: "essential-budget-portable-page-v1",
    generationId,
    id: pageId,
    position: 1,
    nextPage: null,
    parts,
  });
  const encryptedPage = await encryptPortableBytes({
    recipient,
    plaintext: new TextEncoder().encode(JSON.stringify(page)),
  });
  entries.set(portableEntryName(pageId), encryptedPage.ciphertext);
  const manifest = portableManifestSchema.parse({
    format: "essential-budget-portable-v1",
    contentVersion: 1,
    scope: "budget",
    currencyLocked: true,
    generationId,
    sourceId: budgetRow.id,
    createdAt: "2026-01-02T03:04:05.000Z",
    key: {
      keyId: material.keyId,
      recipient,
      identitySha256: material.identitySha256,
    },
    firstPage: {
      id: pageId,
      ciphertextBytes: encryptedPage.ciphertextBytes,
      ciphertextSha256: encryptedPage.ciphertextSha256,
    },
    pageCount: 1,
    partCount: 3,
    imageCount: 0,
    contents: Object.fromEntries(
      budgetPortableKinds.map((kind) => [
        kind,
        rows.some((row) => row.entity === kind) ? 1 : 0,
      ]),
    ),
  });
  entries.set(
    "manifest.age",
    (
      await encryptPortableBytes({
        recipient,
        plaintext: new TextEncoder().encode(JSON.stringify(manifest)),
      })
    ).ciphertext,
  );
  const chunks: Uint8Array[] = [],
    central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    const entry = await writePortableZipEntry(
      { name, bytes, offset },
      async (chunk) => {
        chunks.push(chunk);
      },
      new AbortController().signal,
    );
    offset += entry.localBytes;
    central.push(entry.central);
  }
  const end = encodePortableZipEnd({
    entries: entries.size,
    offset,
    bytes: central.reduce((sum, bytes) => sum + bytes.length, 0),
  });
  return Buffer.concat([...chunks, ...central, end]);
}
