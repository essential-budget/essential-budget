import { z } from "zod";
import { instantSchema, uuidSchema, versionSchema } from "./primitives.js";

export const backupScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("local-instance") }),
  z.strictObject({ kind: z.literal("budget"), budgetId: uuidSchema }),
  z.strictObject({ kind: z.literal("personal-assets") }),
]);
const backupKindSchema = z.enum(["full", "incremental", "logical"]);
const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const backupGenerationSchema = z
  .strictObject({
    id: uuidSchema,
    scope: backupScopeSchema,
    kind: backupKindSchema,
    parentId: uuidSchema.nullable(),
    state: z.enum(["pending", "verified", "published", "retired"]),
    formatVersion: versionSchema,
    schemaChecksum: checksumSchema,
    keyFingerprint: checksumSchema,
    manifestSha256: checksumSchema.nullable(),
    verifiedAt: instantSchema.nullable(),
    publishedAt: instantSchema.nullable(),
    createdAt: instantSchema,
    version: versionSchema,
  })
  .refine(
    (value) => (value.kind === "incremental") === (value.parentId !== null),
  )
  .refine((value) => value.parentId !== value.id)
  .refine(
    (value) =>
      value.state === "pending" ||
      (value.verifiedAt !== null && value.manifestSha256 !== null),
  )
  .refine((value) => value.state !== "published" || value.publishedAt !== null);
export type BackupGeneration = z.infer<typeof backupGenerationSchema>;
export const backupReadRequestSchema = z.strictObject({
  generationId: uuidSchema,
});
export type BackupReadRequest = z.infer<typeof backupReadRequestSchema>;
export const backupCreateRequestSchema = z.strictObject({
  requestId: uuidSchema,
  scope: backupScopeSchema,
  kind: backupKindSchema,
});
export type BackupCreateRequest = z.infer<typeof backupCreateRequestSchema>;
export const backupVerifyRequestSchema = backupReadRequestSchema.extend({
  requestId: uuidSchema,
});
export type BackupVerifyRequest = z.infer<typeof backupVerifyRequestSchema>;
export const backupDownloadRequestSchema = backupVerifyRequestSchema.extend({
  destinationGrantId: uuidSchema,
});
export type BackupDownloadRequest = z.infer<typeof backupDownloadRequestSchema>;
// This is an ephemeral input, never a job parameter, persisted state or diagnostic.
// Restore accepts old passphrases; enrollment strength belongs to recovery setup.
export const backupRestoreRequestSchema = z.strictObject({
  requestId: uuidSchema,
  sourceGrantId: uuidSchema,
  passphrase: z.string().min(1).max(4096),
});
export type BackupRestoreRequest = z.infer<typeof backupRestoreRequestSchema>;
export const backupOperationReceiptSchema = z.strictObject({
  requestId: uuidSchema,
  jobId: uuidSchema,
});
export type BackupOperationReceipt = z.infer<
  typeof backupOperationReceiptSchema
>;
