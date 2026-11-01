import { imageMetadataSchema } from "./images.js";
import { z } from "zod";
import { countSchema, uuidSchema } from "./primitives.js";
import { jobYieldRequestSchema } from "./job-execution.js";
import { snapshotReadRequestSchema } from "./backup-snapshot.js";
import { snapshotUploadDescriptorSchema } from "./backup-upload.js";

export const backupWorkerRequestSchema = z.discriminatedUnion("operation", [
  jobYieldRequestSchema.extend({
    operation: z.enum([
      "capture",
      "context",
      "catalog-prepare",
      "image-prepare",
      "publish",
    ]),
  }),
  snapshotReadRequestSchema.extend({ operation: z.literal("read") }),
  jobYieldRequestSchema.extend({
    operation: z.literal("reserve"),
    descriptor: snapshotUploadDescriptorSchema,
  }),
  jobYieldRequestSchema.extend({
    operation: z.literal("verify"),
    partId: uuidSchema,
    ciphertextBytes: countSchema.min(201).max(4195512),
    ciphertextSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  jobYieldRequestSchema.extend({
    operation: z.literal("abandon"),
    partId: uuidSchema,
  }),
  jobYieldRequestSchema.extend({
    operation: z.enum(["catalog-reserve", "catalog-verify"]),
    objectId: uuidSchema,
    ciphertextBytes: countSchema.min(201).max(262392),
    ciphertextSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  jobYieldRequestSchema.extend({
    operation: z.literal("catalog-abandon"),
    objectId: uuidSchema,
  }),
  jobYieldRequestSchema.extend({
    operation: z.literal("image-verify"),
    position: countSchema.positive(),
    objectId: uuidSchema,
    metadata: imageMetadataSchema,
  }),
]);
export const backupCaptureResultSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("snapshot-ready"),
    generationId: uuidSchema,
    rowCount: countSchema.positive(),
    byteCount: countSchema.positive(),
    imageCount: countSchema,
  }),
  z.strictObject({
    state: z.enum([
      "lease-lost",
      "cancelled",
      "denied",
      "recovery-required",
      "dependency-required",
      "generation-closed",
    ]),
  }),
]);
