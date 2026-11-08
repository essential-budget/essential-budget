import { z } from "zod";
import {
  DomainError,
  countSchema,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";
import { backupCipherReferenceSchema } from "./backup-object.js";
export const backupDownloadLeaseRequestSchema = z.union([
  z.strictObject({
    operation: z.literal("begin"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    generationId: uuidSchema,
  }),
  z.strictObject({
    operation: z.enum(["inspect", "renew", "release"]),
    downloadId: uuidSchema,
  }),
]);
export const backupDownloadReadySchema = z
  .strictObject({
    state: z.literal("download-ready"),
    downloadId: uuidSchema,
    requestId: uuidSchema,
    budgetId: uuidSchema,
    generationId: uuidSchema,
    expiresAt: instantSchema,
    capturedAt: instantSchema,
    rowCount: countSchema.positive(),
    byteCount: countSchema.positive(),
    imageCount: countSchema,
    material: recoveryKeyMaterialSchema,
    root: backupCipherReferenceSchema.omit({ generationId: true }),
  })
  .refine(
    (value) =>
      value.imageCount <= value.rowCount &&
      value.rowCount <= value.byteCount &&
      value.capturedAt < value.expiresAt,
  );
export const backupDownloadLeaseResultSchema = z.union([
  z.strictObject({ state: z.literal("download-unavailable") }),
  z.strictObject({
    state: z.literal("download-ended"),
    downloadId: uuidSchema,
    requestId: uuidSchema,
  }),
  backupDownloadReadySchema,
]);
export type BackupDownloadLeaseRequest = z.infer<
  typeof backupDownloadLeaseRequestSchema
>;
export type BackupDownloadLeaseResult = z.infer<
  typeof backupDownloadLeaseResultSchema
>;

export function requireBackupDownloadLease(request: unknown, reply: unknown) {
  const input = backupDownloadLeaseRequestSchema.safeParse(request),
    result = backupDownloadLeaseResultSchema.safeParse(reply);
  if (!input.success || !result.success) throw new DomainError("invalid_input");
  if (result.data.state === "download-unavailable") return result.data;
  if (input.data.operation === "begin") {
    if (result.data.requestId !== input.data.requestId)
      throw new DomainError("invalid_input");
    if (
      result.data.state === "download-ready" &&
      (result.data.budgetId !== input.data.budgetId ||
        result.data.generationId !== input.data.generationId)
    )
      throw new DomainError("invalid_input");
  } else if (
    result.data.downloadId !== input.data.downloadId ||
    (input.data.operation === "release" &&
      result.data.state !== "download-ended")
  )
    throw new DomainError("invalid_input");
  return result.data;
}
export const backupDownloadExpiryRequestSchema = z.strictObject({
  limitRows: countSchema.min(1).max(256),
});
export const backupDownloadExpiryResultSchema = z.strictObject({
  state: z.literal("downloads-expired"),
  releasedCount: countSchema.max(256),
});
export function requireBackupDownloadExpiry(request: unknown, reply: unknown) {
  const input = backupDownloadExpiryRequestSchema.safeParse(request),
    result = backupDownloadExpiryResultSchema.safeParse(reply);
  if (
    !input.success ||
    !result.success ||
    result.data.releasedCount > input.data.limitRows
  )
    throw new DomainError("invalid_input");
  return result.data;
}

export type BackupDownloadReady = Extract<
  BackupDownloadLeaseResult,
  { state: "download-ready" }
>;

/** A renewal may advance only expiry; captured recovery metadata is immutable. */
export function requireBackupDownloadRenewal(
  previous: unknown,
  reply: unknown,
): BackupDownloadReady {
  const before = backupDownloadLeaseResultSchema.safeParse(previous);
  const after = backupDownloadLeaseResultSchema.safeParse(reply);
  if (
    !before.success ||
    !after.success ||
    before.data.state !== "download-ready" ||
    after.data.state !== "download-ready"
  )
    throw new DomainError("invalid_input");
  const { expiresAt: earlier, ...captured } = before.data;
  const { expiresAt: later, ...renewed } = after.data;
  if (later < earlier || JSON.stringify(captured) !== JSON.stringify(renewed))
    throw new DomainError("invalid_input");
  return after.data;
}
