import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
export const backupJobFailureSchema = z.enum([
  "invalid_image",
  "file_unavailable",
  "recovery_required",
  "dependency_conflict",
  "invalid_input",
]);
export const backupJobRequestSchema = z.discriminatedUnion("operation", [
  jobYieldRequestSchema.extend({ operation: z.literal("next") }),
  jobYieldRequestSchema.extend({
    operation: z.literal("fail"),
    errorCode: backupJobFailureSchema,
  }),
]);
export const backupJobResultSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("backup-work"),
    jobId: uuidSchema,
    generationId: uuidSchema,
    phase: z.enum(["data", "catalog", "image"]),
    progressDone: countSchema.min(1),
  }),
  z.strictObject({
    state: z.literal("complete"),
    jobId: uuidSchema,
    generationId: uuidSchema,
    progressDone: countSchema.min(1),
  }),
  z.strictObject({
    state: z.enum(["cancelled", "denied", "lease-lost", "failed"]),
    jobId: uuidSchema,
  }),
]);
export type BackupJobRequest = z.infer<typeof backupJobRequestSchema>;
export type BackupJobResult = z.infer<typeof backupJobResultSchema>;
/** SQL selects the phase and supplies durable progress; callers cannot declare completion. */
export function requireBackupJob(
  request: unknown,
  reply: unknown,
): BackupJobResult {
  const input = backupJobRequestSchema.safeParse(request),
    result = backupJobResultSchema.safeParse(reply);
  if (
    !input.success ||
    !result.success ||
    input.data.jobId !== result.data.jobId
  )
    throw new DomainError("invalid_input");
  if (input.data.operation === "fail" && result.data.state === "backup-work")
    throw new DomainError("invalid_input");
  return result.data;
}
