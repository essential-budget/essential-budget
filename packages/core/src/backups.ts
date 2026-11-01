import { jobStatusSchema } from "./jobs.js";
import { z } from "zod";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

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

export const backupCursorSchema = z.strictObject({
  createdAt: instantSchema,
  id: uuidSchema,
});
export const backupListRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  limit: countSchema.min(1).max(50),
  cursor: backupCursorSchema.nullable(),
});
export type BackupListRequest = z.infer<typeof backupListRequestSchema>;
export const backupGenerationPageSchema = z.strictObject({
  budgetId: uuidSchema,
  currentGenerationId: uuidSchema.nullable(),
  generations: z.array(backupGenerationSchema).max(50),
  nextCursor: backupCursorSchema.nullable(),
});
export type BackupGenerationPage = z.infer<typeof backupGenerationPageSchema>;
export const backupJobPageSchema = z.strictObject({
  budgetId: uuidSchema,
  jobs: z
    .array(
      z.strictObject({
        job: jobStatusSchema,
        generationId: uuidSchema.nullable(),
      }),
    )
    .max(50),
  nextCursor: backupCursorSchema.nullable(),
});
export type BackupJobPage = z.infer<typeof backupJobPageSchema>;
function matchesBackupPageOrder(
  request: BackupListRequest,
  items: ReadonlyArray<z.infer<typeof backupCursorSchema>>,
  next: z.infer<typeof backupCursorSchema> | null,
): boolean {
  if (items.length > request.limit) return false;
  const seen = new Set<string>(
    request.cursor === null ? [] : [request.cursor.id],
  );
  let previous = request.cursor;
  for (const item of items) {
    if (
      seen.has(item.id) ||
      (previous !== null &&
        (item.createdAt > previous.createdAt ||
          (item.createdAt === previous.createdAt && item.id >= previous.id)))
    )
      return false;
    seen.add(item.id);
    previous = item;
  }
  if (next === null) return true;
  const last = items.at(-1);
  return (
    last !== undefined &&
    items.length === request.limit &&
    next.id === last.id &&
    next.createdAt === last.createdAt
  );
}
/** A well-formed page from a different budget or cursor cannot satisfy this request. */
export function matchesBackupGenerationPage(
  request: unknown,
  reply: unknown,
): boolean {
  const input = backupListRequestSchema.safeParse(request),
    result = backupGenerationPageSchema.safeParse(reply);
  if (!input.success || !result.success) return false;
  return (
    input.data.budgetId === result.data.budgetId &&
    result.data.generations.every(
      (g) =>
        g.scope.kind === "budget" &&
        g.scope.budgetId === input.data.budgetId &&
        g.kind === "logical" &&
        g.state === "published",
    ) &&
    matchesBackupPageOrder(
      input.data,
      result.data.generations,
      result.data.nextCursor,
    )
  );
}
export function matchesBackupJobPage(
  request: unknown,
  reply: unknown,
): boolean {
  const input = backupListRequestSchema.safeParse(request),
    result = backupJobPageSchema.safeParse(reply);
  if (!input.success || !result.success) return false;
  return (
    input.data.budgetId === result.data.budgetId &&
    result.data.jobs.every(
      (entry) =>
        entry.job.scope.kind === "budget" &&
        entry.job.scope.id === input.data.budgetId &&
        entry.job.kind === "backup.generate",
    ) &&
    matchesBackupPageOrder(
      input.data,
      result.data.jobs.map((entry) => entry.job),
      result.data.nextCursor,
    )
  );
}
export function matchesBackupRead(request: unknown, reply: unknown): boolean {
  const input = backupReadRequestSchema.safeParse(request),
    result = backupGenerationSchema.safeParse(reply);
  return (
    input.success &&
    result.success &&
    input.data.generationId === result.data.id
  );
}
