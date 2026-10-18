import { z } from "zod";
import { imageMetadataSchema } from "./images.js";
import { instantSchema, uuidSchema } from "./primitives.js";

export const fileScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("personal") }),
  z.strictObject({ kind: z.literal("budget"), budgetId: uuidSchema }),
]);
export const imageUploadRequestSchema = z.strictObject({
  requestId: uuidSchema,
  scope: fileScopeSchema,
  metadata: imageMetadataSchema,
});
export const imageObjectRequestSchema = z.strictObject({
  objectId: uuidSchema,
});
export const imageVerificationSchema = imageObjectRequestSchema.extend({
  metadata: imageMetadataSchema,
});
export const imageVerificationResultSchema = z.literal(true);
const imageObject = {
  objectId: uuidSchema,
  scope: fileScopeSchema,
  metadata: imageMetadataSchema,
};
export const imageUploadTicketSchema = z.strictObject({
  ...imageObject,
  expiresAt: instantSchema,
});
export const confirmedImageSchema = z.strictObject({
  ...imageObject,
  confirmedAt: instantSchema,
});
export type ImageUploadRequest = z.infer<typeof imageUploadRequestSchema>;
export type ImageUploadTicket = z.infer<typeof imageUploadTicketSchema>;
export type ConfirmedImage = z.infer<typeof confirmedImageSchema>;

export const imageDownloadPinSchema = z.strictObject({
  image: confirmedImageSchema,
  pinId: uuidSchema,
  pinExpiresAt: instantSchema,
});
export const imageRetirementResultSchema = z.literal(true);
export const imageCleanupClaimSchema = z.strictObject({
  objectId: uuidSchema,
  claimId: uuidSchema,
});
export const imageCleanupClaimsSchema = z
  .array(imageCleanupClaimSchema)
  .max(20);
export const imageCleanupFinishSchema = imageCleanupClaimSchema.extend({
  result: z.enum(["deleted", "retry"]),
});
export const imageCleanupAcknowledgementSchema = z.boolean();
export type ImageDownloadPin = z.infer<typeof imageDownloadPinSchema>;
export type ImageCleanupClaim = z.infer<typeof imageCleanupClaimSchema>;

export const imageUploadAllowedSchema = z.boolean();
export const imageCleanupReconciliationSchema = z.number().int().min(0).max(20);
export type ImageObjectRequest = z.infer<typeof imageObjectRequestSchema>;
export type ImageVerification = z.infer<typeof imageVerificationSchema>;
export type ImageCleanupFinish = z.infer<typeof imageCleanupFinishSchema>;
