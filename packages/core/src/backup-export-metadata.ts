import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import {
  hostedCatalogEntrySchema,
  hostedCatalogManifestSchema,
} from "./backup-catalog.js";
import { backupDownloadLeaseResultSchema } from "./backup-download-lease.js";
import { portablePageMaxEntries } from "./portable-manifest.js";

export const backupExportCursorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("image"), objectId: uuidSchema }),
  z.strictObject({ kind: z.literal("data"), position: countSchema.positive() }),
]);
export type BackupExportCursor = z.infer<typeof backupExportCursorSchema>;
export const backupExportEntrySchema = z.discriminatedUnion("kind", [
  hostedCatalogEntrySchema.options[0].safeExtend({
    position: countSchema.positive(),
  }),
  hostedCatalogEntrySchema.options[1],
]);
export type BackupExportEntry = z.infer<typeof backupExportEntrySchema>;
const identity = { downloadId: uuidSchema, generationId: uuidSchema };
export const backupExportRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({ ...identity, operation: z.literal("context") }),
  z.strictObject({
    ...identity,
    operation: z.literal("page"),
    cursor: backupExportCursorSchema.nullable(),
    limit: countSchema.min(1).max(portablePageMaxEntries),
  }),
]);
export type BackupExportRequest = z.infer<typeof backupExportRequestSchema>;
export const backupExportContextSchema = z.strictObject({
  state: z.literal("export-context"),
  downloadId: uuidSchema,
  manifest: hostedCatalogManifestSchema,
});
export const backupExportResultSchema = z.union([
  backupExportContextSchema,
  z.strictObject({
    state: z.literal("export-page"),
    ...identity,
    cursor: backupExportCursorSchema.nullable(),
    entries: z.array(backupExportEntrySchema).max(portablePageMaxEntries),
    next: backupExportCursorSchema.nullable(),
  }),
  z.strictObject({
    state: z.literal("download-ended"),
    downloadId: uuidSchema,
    requestId: uuidSchema,
  }),
  z.strictObject({ state: z.literal("download-unavailable") }),
]);
export type BackupExportResult = z.infer<typeof backupExportResultSchema>;
export function backupExportEntryCursor(
  entry: BackupExportEntry,
): BackupExportCursor {
  return entry.kind === "data"
    ? { kind: "data", position: entry.position }
    : { kind: "image", objectId: entry.objectId };
}

/** Reverse keyset order is images then contiguous data; a terminal page reaches data position one. */
export function requireBackupExportResult(
  request: unknown,
  reply: unknown,
): BackupExportResult {
  const input = backupExportRequestSchema.safeParse(request),
    parsed = backupExportResultSchema.safeParse(reply);
  if (!input.success || !parsed.success) throw new DomainError("invalid_input");
  const result = parsed.data;
  if (result.state === "download-unavailable") return result;
  if (result.downloadId !== input.data.downloadId)
    throw new DomainError("invalid_input");
  if (result.state === "download-ended") return result;
  if (input.data.operation === "context") {
    if (
      result.state !== "export-context" ||
      result.manifest.generationId !== input.data.generationId
    )
      throw new DomainError("invalid_input");
    return result;
  }
  if (
    result.state !== "export-page" ||
    result.generationId !== input.data.generationId ||
    JSON.stringify(result.cursor) !== JSON.stringify(input.data.cursor) ||
    result.entries.length > input.data.limit
  )
    throw new DomainError("invalid_input");
  let cursor = input.data.cursor;
  let previous: BackupExportEntry | undefined;
  const ids = new Set<string>();
  for (const entry of result.entries) {
    const id = entry.kind === "data" ? entry.id : entry.objectId;
    if (ids.has(id)) throw new DomainError("invalid_input");
    ids.add(id);
    if (entry.kind === "image-reference") {
      if (
        cursor !== null &&
        (cursor.kind !== "image" || entry.objectId >= cursor.objectId)
      )
        throw new DomainError("invalid_input");
    } else {
      if (cursor?.kind === "data" && entry.position !== cursor.position - 1)
        throw new DomainError("invalid_input");
      if (
        previous?.kind === "data" &&
        previous.entity === entry.entity &&
        entry.offset + entry.plaintextBytes !== previous.offset
      )
        throw new DomainError("invalid_input");
    }
    previous = entry;
    cursor = backupExportEntryCursor(entry);
  }
  if (result.next === null) {
    if (cursor?.kind !== "data" || cursor.position !== 1)
      throw new DomainError("invalid_input");
  } else if (
    result.entries.length !== input.data.limit ||
    JSON.stringify(result.next) !== JSON.stringify(cursor) ||
    (result.next.kind === "data" && result.next.position === 1)
  )
    throw new DomainError("invalid_input");
  return result;
}

/** Bind projected immutable metadata to the already-held recovery generation. */
export function requireBackupExportContext(held: unknown, reply: unknown) {
  const lease = backupDownloadLeaseResultSchema.safeParse(held),
    parsed = backupExportContextSchema.safeParse(reply);
  if (
    !lease.success ||
    lease.data.state !== "download-ready" ||
    !parsed.success
  )
    throw new DomainError("invalid_input");
  const { manifest, downloadId } = parsed.data,
    captured = lease.data;
  if (
    downloadId !== captured.downloadId ||
    manifest.generationId !== captured.generationId ||
    manifest.sourceId !== captured.budgetId ||
    manifest.capturedAt !== captured.capturedAt ||
    manifest.rowCount !== captured.rowCount ||
    manifest.byteCount !== captured.byteCount ||
    manifest.imageCount !== captured.imageCount ||
    manifest.key.keyId !== captured.material.keyId ||
    manifest.key.recipient !== captured.material.recipient ||
    manifest.key.identitySha256 !== captured.material.identitySha256
  )
    throw new DomainError("invalid_input");
  return parsed.data;
}
