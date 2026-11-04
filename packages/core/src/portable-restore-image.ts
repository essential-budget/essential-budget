import { z } from "zod";
import { requireBackupImageMetadata } from "./backup-image-work.js";
import { DomainError, uuidSchema, instantSchema } from "./primitives.js";
import { imageMetadataSchema, type ImageMetadata } from "./images.js";

export const restoreImageRequestSchema = z.strictObject({
  stageId: uuidSchema,
  sourceObjectId: uuidSchema,
});
export const restoreImageWorkSchema = restoreImageRequestSchema.extend({
  state: z.enum(["image-reserved", "image-verified"]),
  objectId: uuidSchema,
  metadata: imageMetadataSchema,
  leaseExpiresAt: instantSchema,
});
export type RestoreImageRequest = z.infer<typeof restoreImageRequestSchema>;
export type RestoreImageWork = z.infer<typeof restoreImageWorkSchema>;
export function requireRestoreImageWork(
  input: unknown,
  request: RestoreImageRequest,
  now: number,
) {
  const parsed = restoreImageWorkSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.stageId !== request.stageId ||
    parsed.data.sourceObjectId !== request.sourceObjectId ||
    parsed.data.objectId === parsed.data.sourceObjectId
  )
    throw new DomainError("invalid_input");
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    Date.parse(parsed.data.leaseExpiresAt) <= now
  )
    throw new DomainError("recovery_failed");
  return parsed.data;
}
export function requireRestoreImageMetadata(
  input: unknown,
  expected: ImageMetadata,
) {
  return requireBackupImageMetadata(input, { metadata: expected });
}
export function requireRestoreImageReceipt(
  input: unknown,
  work: RestoreImageWork,
  now: number,
) {
  const reply = requireRestoreImageWork(input, work, now);
  if (
    reply.state !== "image-verified" ||
    reply.objectId !== work.objectId ||
    reply.leaseExpiresAt !== work.leaseExpiresAt
  )
    throw new DomainError("invalid_input");
  requireRestoreImageMetadata(reply.metadata, work.metadata);
  return reply;
}
