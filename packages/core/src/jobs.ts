import { z } from "zod";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { platformErrorSchema } from "./errors.js";
import { resourceScopeSchema } from "./changes.js";

export const jobStateSchema = z.enum([
  "queued",
  "running",
  "retry-wait",
  "uncertain",
  "succeeded",
  "failed",
  "cancelled",
]);
export const jobKindSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/);
// A descriptive persisted kind is not an executable command selector.
export const jobStatusSchema = z
  .strictObject({
    id: uuidSchema,
    scope: resourceScopeSchema,
    kind: jobKindSchema,
    state: jobStateSchema,
    attempts: countSchema,
    maxAttempts: versionSchema,
    nextRunAt: instantSchema,
    progressDone: countSchema,
    progressTotal: countSchema.nullable(),
    cancelRequestedAt: instantSchema.nullable(),
    finishedAt: instantSchema.nullable(),
    error: platformErrorSchema.nullable(),
    createdAt: instantSchema,
    updatedAt: instantSchema,
    version: versionSchema,
  })
  .refine((value) => value.attempts <= value.maxAttempts)
  .refine(
    (value) =>
      value.progressTotal === null || value.progressDone <= value.progressTotal,
  )
  .refine(
    (value) =>
      (value.state === "succeeded" ||
        value.state === "failed" ||
        value.state === "cancelled") ===
      (value.finishedAt !== null),
  )
  .refine((value) => value.state !== "running" || value.attempts > 0)
  .refine(
    (value) => value.state !== "cancelled" || value.cancelRequestedAt !== null,
  );
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const jobReadRequestSchema = z.strictObject({ jobId: uuidSchema });
export type JobReadRequest = z.infer<typeof jobReadRequestSchema>;
export const jobCancelRequestSchema = jobReadRequestSchema.extend({
  requestId: uuidSchema,
  expectedVersion: versionSchema,
});
export type JobCancelRequest = z.infer<typeof jobCancelRequestSchema>;

export const jobCancellationResultSchema = z.strictObject({
  requestId: uuidSchema,
  job: jobStatusSchema,
});
export type JobCancellationResult = z.infer<typeof jobCancellationResultSchema>;
