import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
import { backupCapacityObservationSchema } from "./backup-capacity.js";
export const backupJobFailureSchema = z.enum([
  "invalid_image",
  "file_unavailable",
  "recovery_required",
  "dependency_conflict",
  "invalid_input",
  "backup_storage",
  "backup_capacity_unavailable",
]);
export const backupJobRequestSchema = z.discriminatedUnion("operation", [
  jobYieldRequestSchema.extend({ operation: z.literal("next") }),
  jobYieldRequestSchema.extend({
    operation: z.literal("start"),
    capacity: backupCapacityObservationSchema,
  }),
  jobYieldRequestSchema.extend({
    operation: z.literal("fail"),
    errorCode: backupJobFailureSchema,
  }),
]);
export const backupJobResultSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("backup-capacity"),
    jobId: uuidSchema,
  }),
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
  if (
    (input.data.operation === "fail" && result.data.state === "backup-work") ||
    (input.data.operation !== "next" && result.data.state === "backup-capacity")
  )
    throw new DomainError("invalid_input");
  return result.data;
}

/** A service transition cannot switch generations or undo durable work. */
export function requireBackupJobTransition(
  before: unknown,
  after: unknown,
): BackupJobResult {
  const first = backupJobResultSchema.safeParse(before),
    second = backupJobResultSchema.safeParse(after);
  if (
    !first.success ||
    !second.success ||
    first.data.state !== "backup-work" ||
    second.data.state === "backup-capacity" ||
    first.data.jobId !== second.data.jobId
  )
    throw new DomainError("invalid_input");
  if (
    "generationId" in second.data &&
    (first.data.generationId !== second.data.generationId ||
      second.data.progressDone < first.data.progressDone)
  )
    throw new DomainError("invalid_input");
  return second.data;
}
export const backupJobStepResultSchema = z.union([
  backupJobResultSchema.refine(
    (value) =>
      value.state !== "backup-work" && value.state !== "backup-capacity",
  ),
  z.strictObject({
    state: z.literal("backup-progress"),
    jobId: uuidSchema,
    generationId: uuidSchema,
    progressDone: countSchema.min(1),
  }),
  z.strictObject({ state: z.literal("interrupted") }),
]);
export function requireBackupJobStep(request: unknown, reply: unknown) {
  const input = jobYieldRequestSchema.safeParse(request),
    result = backupJobStepResultSchema.safeParse(reply);
  if (
    !input.success ||
    !result.success ||
    ("jobId" in result.data && result.data.jobId !== input.data.jobId)
  )
    throw new DomainError("invalid_input");
  return result.data;
}
