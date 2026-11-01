import { z } from "zod";
import { instantSchema, uuidSchema, versionSchema } from "./primitives.js";
import { searchReindexResultSchema } from "./search.js";

// Internal worker contracts. Claims and tokens never enter public job status.
export const jobClaimRequestSchema = z.strictObject({});
export const jobClaimResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("idle") }),
  z.strictObject({ state: z.literal("settled"), jobId: uuidSchema }),
  z.strictObject({
    state: z.literal("claimed"),
    jobId: uuidSchema,
    kind: z.enum(["search.reindex", "backup.generate"]),
    claimToken: uuidSchema,
    claimFence: versionSchema,
    leaseExpiresAt: instantSchema,
  }),
]);
export type JobClaimResult = z.infer<typeof jobClaimResultSchema>;
export const jobRunRequestSchema = z.strictObject({
  jobId: uuidSchema,
  claimToken: uuidSchema,
  claimFence: versionSchema,
  batchSize: z.number().int().min(1).max(200),
});
export type JobRunRequest = z.infer<typeof jobRunRequestSchema>;
export const jobRunResultSchema = z.union([
  searchReindexResultSchema,
  z.strictObject({ state: z.enum(["retry-wait", "failed"]) }),
]);
export type JobRunResult = z.infer<typeof jobRunResultSchema>;

export const jobYieldRequestSchema = jobRunRequestSchema.omit({
  batchSize: true,
});
export type JobYieldRequest = z.infer<typeof jobYieldRequestSchema>;
export const jobYieldResultSchema = z.strictObject({
  state: z.enum([
    "yielded",
    "complete",
    "lease-lost",
    "no-progress",
    "cancelled",
    "failed",
  ]),
});
export type JobYieldResult = z.infer<typeof jobYieldResultSchema>;
