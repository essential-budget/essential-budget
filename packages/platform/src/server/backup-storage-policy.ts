import { z } from "zod";
import { uuidSchema, DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { storedImageAbsent } from "./hosted-file-policy.js";

const backupStorageObjectSchema = z.strictObject({
  generationId: uuidSchema,
  id: uuidSchema,
});
const operationSchema = z.enum(["read", "upload"]);
export type BackupStorageOperation = z.infer<typeof operationSchema>;
export function backupStorageKey(input: unknown): string {
  const parsed = backupStorageObjectSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return `${parsed.data.generationId}/${parsed.data.id}.age`;
}
export function backupStorageRequest(
  reference: string,
  operation: BackupStorageOperation,
  input: unknown,
) {
  const selected = operationSchema.safeParse(operation);
  if (!selected.success) throw new DomainError("invalid_input");
  const origin = hostedFileOrigin(reference),
    key = backupStorageKey(input);
  return selected.data === "read"
    ? {
        url: `${origin}/storage/v1/object/authenticated/eb-backups/${key}`,
        method: "GET" as const,
        response: { kind: "storage-read" as const, maximum: 4195512 },
      }
    : {
        url: `${origin}/storage/v1/object/eb-backups/${key}`,
        method: "POST" as const,
        response: { kind: "storage-write" as const },
      };
}
const uploadReply = z.object({
  Key: z.string().max(100),
  Id: uuidSchema.optional(),
});
export function requireBackupUploadReply(input: unknown, body: unknown): void {
  const key = backupStorageKey(input),
    parsed = uploadReply.safeParse(body);
  if (!parsed.success || parsed.data.Key !== `eb-backups/${key}`)
    throw new DomainError("transport_outcome_unknown");
}
const modernAbsent = z.object({
  code: z.literal("NoSuchKey"),
  statusCode: z.union([z.literal(404), z.literal("404")]).optional(),
  error: z.literal("not_found").optional(),
});
/** A missing bucket, denied request or generic HTTP 404 never proves object absence. */
export function backupStorageAbsent(status: number, body: unknown): boolean {
  return (
    storedImageAbsent(status, body) ||
    (status === 404 && modernAbsent.safeParse(body).success)
  );
}
