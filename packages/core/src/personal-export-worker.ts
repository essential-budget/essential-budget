import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { archiveJobSchema } from "./archive-staging.js";
import { archiveDeliveryOfferSchema } from "./archive-delivery.js";
import { recoveryKeyMaterialSchema } from "./recovery-keys.js";
import {
  personalExportContextSchema,
  personalExportRequestSchema,
  personalExportPartSchema,
  requirePersonalExportResult,
} from "./personal-export.js";
import { preferencesSchema } from "./localization.js";
import { imageVerificationSchema } from "./files.js";
import { IMAGE_MAX_BYTES } from "./images.js";
import { platformErrorSchema } from "./errors.js";
import {
  personalPortableKinds,
  portableManifestSchema,
} from "./portable-manifest.js";

/** Credentials and passphrases never belong in the archive Worker's command. */
export const personalWorkerStartSchema = z
  .strictObject({
    operation: z.literal("start"),
    job: archiveJobSchema,
    capture: personalExportContextSchema,
    material: recoveryKeyMaterialSchema,
  })
  .refine(
    (value) =>
      value.job.state === "active" &&
      value.job.owner.mode === "hosted" &&
      value.job.owner.userId === value.capture.sourceId,
  );
export type PersonalWorkerStart = z.infer<typeof personalWorkerStartSchema>;
export const personalExportInputSchema = z.strictObject({
  material: recoveryKeyMaterialSchema,
  devicePreferences: preferencesSchema.nullable(),
});
export const personalWorkerCancelSchema = z.strictObject({
  operation: z.literal("cancel"),
  jobId: uuidSchema,
});
const correlation = { jobId: uuidSchema, sequence: countSchema.positive() };
export const personalWorkerRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...correlation,
    operation: z.literal("read"),
    request: personalExportRequestSchema,
  }),
  z.strictObject({
    ...correlation,
    operation: z.literal("image"),
    image: imageVerificationSchema,
  }),
]);
export type PersonalWorkerRequest = z.infer<typeof personalWorkerRequestSchema>;
export const personalWorkerReplySchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...correlation,
    state: z.literal("read"),
    part: personalExportPartSchema,
  }),
  z.strictObject({
    ...correlation,
    state: z.literal("image"),
    bytes: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) =>
          bytes.buffer instanceof ArrayBuffer &&
          bytes.length > 0 &&
          bytes.length <= IMAGE_MAX_BYTES,
      ),
  }),
  z.strictObject({
    ...correlation,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type PersonalWorkerReply = z.infer<typeof personalWorkerReplySchema>;
export const personalWorkerNoticeSchema = z.discriminatedUnion("state", [
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("progress"),
    sequence: countSchema.positive(),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("ready"),
    offer: archiveDeliveryOfferSchema,
    manifest: portableManifestSchema,
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("complete"),
    delivery: z.enum(["delivered", "cancelled"]),
    cleanup: z.enum(["complete", "pending", "foreign"]),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type PersonalWorkerNotice = z.infer<typeof personalWorkerNoticeSchema>;

/** Parent accepts only sequential reads of its held capture, never worker writes. */
export function requirePersonalWorkerRequest(
  value: unknown,
  command: PersonalWorkerStart,
  sequence: number,
) {
  const bound = personalWorkerStartSchema.parse(command),
    request = personalWorkerRequestSchema.parse(value);
  countSchema.positive().parse(sequence);
  if (
    request.jobId !== bound.job.id ||
    request.sequence !== sequence ||
    (request.operation === "read" &&
      (request.request.operation !== "read" ||
        request.request.exportId !== bound.capture.exportId))
  )
    throw new DomainError("recovery_invalid");
  return request;
}

/** Transfer ownership is enforced by effects. This validates without copying or
 * modifying a message's image bytes; the receiver must clear them after use. */
export function requirePersonalWorkerReply(
  value: unknown,
  request: PersonalWorkerRequest,
  sourceId: string,
) {
  const requested = personalWorkerRequestSchema.parse(request),
    reply = personalWorkerReplySchema.parse(value);
  if (reply.jobId !== requested.jobId || reply.sequence !== requested.sequence)
    throw new DomainError("recovery_invalid");
  if (reply.state === "failed") return reply;
  if (requested.operation === "read" && reply.state === "read") {
    requirePersonalExportResult(requested.request, reply.part, sourceId);
    return reply;
  }
  if (
    requested.operation === "image" &&
    reply.state === "image" &&
    reply.bytes.length === requested.image.metadata.byteSize
  )
    return reply;
  throw new DomainError("recovery_invalid");
}

/** Ready means the exact captured source and selected encrypted key were composed.
 * Actual ZIP receipt verification remains mandatory in the Worker before notice. */
export function requirePersonalWorkerReady(
  value: unknown,
  command: PersonalWorkerStart,
) {
  const bound = personalWorkerStartSchema.parse(command),
    notice = personalWorkerNoticeSchema.parse(value);
  if (
    notice.state !== "ready" ||
    notice.jobId !== bound.job.id ||
    notice.offer.id !== bound.job.id
  )
    throw new DomainError("recovery_invalid");
  const manifest = notice.manifest,
    capture = bound.capture,
    key = bound.material;
  if (
    manifest.scope !== "personal-assets" ||
    manifest.generationId !== capture.exportId ||
    manifest.sourceId !== capture.sourceId ||
    manifest.createdAt !== capture.capturedAt ||
    manifest.imageCount !== capture.imageCount ||
    manifest.key.keyId !== key.keyId ||
    manifest.key.recipient !== key.recipient ||
    manifest.key.identitySha256 !== key.identitySha256 ||
    !personalPortableKinds.every(
      (kind) => manifest.contents[kind] === capture.contents[kind],
    )
  )
    throw new DomainError("recovery_invalid");
  return notice;
}
