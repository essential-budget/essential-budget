import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { archiveJobSchema } from "./archive-staging.js";
import { archiveDeliveryOfferSchema } from "./archive-delivery.js";
import { backupDownloadReadySchema } from "./backup-download-lease.js";
import {
  backupExportContextSchema,
  backupExportRequestSchema,
  backupExportResultSchema,
  requireBackupExportContext,
  requireBackupExportResult,
} from "./backup-export-metadata.js";
import { backupDownloadReferenceSchema } from "./backup-export-image.js";
import { portableCiphertextSize } from "./portable-cipher.js";
import {
  budgetPortableKinds,
  portableManifestSchema,
  portablePageMaxEntries,
  portablePartMaxBytes,
} from "./portable-manifest.js";
import { platformErrorSchema } from "./errors.js";

/** Only the held encrypted recovery material and captured metadata reach this
 * Worker. Current credentials and permission checks remain with the parent. */
export const budgetWorkerStartSchema = z
  .strictObject({
    operation: z.literal("start"),
    job: archiveJobSchema,
    lease: backupDownloadReadySchema,
    context: backupExportContextSchema,
  })
  .refine((value) => {
    if (value.job.state !== "active" || value.job.owner.mode !== "hosted")
      return false;
    try {
      requireBackupExportContext(value.lease, value.context);
      return true;
    } catch {
      return false;
    }
  });
export type BudgetWorkerStart = z.infer<typeof budgetWorkerStartSchema>;
export const budgetExportInputSchema = z.strictObject({
  budgetId: uuidSchema,
  generationId: uuidSchema,
});
export const budgetWorkerCancelSchema = z.strictObject({
  operation: z.literal("cancel"),
  jobId: uuidSchema,
});
const correlation = { jobId: uuidSchema, sequence: countSchema.positive() };
export const budgetWorkerRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...correlation,
    operation: z.literal("metadata"),
    request: backupExportRequestSchema.options[1],
  }),
  z.strictObject({
    ...correlation,
    operation: z.literal("download"),
    reference: backupDownloadReferenceSchema,
  }),
]);
export type BudgetWorkerRequest = z.infer<typeof budgetWorkerRequestSchema>;
export const budgetWorkerReplySchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...correlation,
    state: z.literal("metadata"),
    result: backupExportResultSchema,
  }),
  z.strictObject({
    ...correlation,
    state: z.literal("download"),
    bytes: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) =>
          bytes.buffer instanceof ArrayBuffer &&
          bytes.length > 0 &&
          bytes.length <= portableCiphertextSize(portablePartMaxBytes),
      ),
  }),
  z.strictObject({
    ...correlation,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type BudgetWorkerReply = z.infer<typeof budgetWorkerReplySchema>;
export const budgetWorkerNoticeSchema = z.discriminatedUnion("state", [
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
export type BudgetWorkerNotice = z.infer<typeof budgetWorkerNoticeSchema>;

/** The worker may read only pages and objects belonging to its held generation. */
export function requireBudgetWorkerRequest(
  value: unknown,
  command: BudgetWorkerStart,
  sequence: number,
) {
  const bound = budgetWorkerStartSchema.parse(command),
    request = budgetWorkerRequestSchema.parse(value);
  countSchema.positive().parse(sequence);
  if (
    request.jobId !== bound.job.id ||
    request.sequence !== sequence ||
    (request.operation === "metadata"
      ? request.request.downloadId !== bound.lease.downloadId ||
        request.request.generationId !== bound.lease.generationId
      : request.reference.generationId !== bound.lease.generationId)
  )
    throw new DomainError("recovery_invalid");
  return request;
}

/** Validate transfer shape without copying or erasing caller-owned bytes. The
 * receiver must verify cryptographic content and clear transferred bytes. */
export function requireBudgetWorkerReply(
  value: unknown,
  request: BudgetWorkerRequest,
) {
  const requested = budgetWorkerRequestSchema.parse(request),
    reply = budgetWorkerReplySchema.parse(value);
  if (reply.jobId !== requested.jobId || reply.sequence !== requested.sequence)
    throw new DomainError("recovery_invalid");
  if (reply.state === "failed") return reply;
  if (requested.operation === "metadata" && reply.state === "metadata") {
    requireBackupExportResult(requested.request, reply.result);
    return reply;
  }
  if (
    requested.operation === "download" &&
    reply.state === "download" &&
    reply.bytes.length ===
      ("operation" in requested.reference
        ? requested.reference.metadata.byteSize
        : requested.reference.ciphertextBytes)
  )
    return reply;
  throw new DomainError("recovery_invalid");
}

/** Actual ZIP verification precedes this notice. Every captured root field and
 * portable accounting field remains bound to the exact reviewed generation. */
export function requireBudgetWorkerReady(
  value: unknown,
  command: BudgetWorkerStart,
) {
  const bound = budgetWorkerStartSchema.parse(command),
    notice = budgetWorkerNoticeSchema.parse(value);
  if (
    notice.state !== "ready" ||
    notice.jobId !== bound.job.id ||
    notice.offer.id !== bound.job.id
  )
    throw new DomainError("recovery_invalid");
  const manifest = notice.manifest,
    capture = bound.context.manifest;
  const parts = capture.dataPartCount + capture.imageCount;
  if (
    manifest.scope !== "budget" ||
    manifest.sourceId !== capture.sourceId ||
    manifest.generationId !== capture.generationId ||
    manifest.createdAt !== capture.capturedAt ||
    manifest.currencyLocked !== capture.currencyLocked ||
    manifest.imageCount !== capture.imageCount ||
    manifest.partCount !== parts ||
    manifest.pageCount !== Math.ceil(parts / portablePageMaxEntries) ||
    manifest.key.keyId !== capture.key.keyId ||
    manifest.key.recipient !== capture.key.recipient ||
    manifest.key.identitySha256 !== capture.key.identitySha256 ||
    !budgetPortableKinds.every(
      (kind) => manifest.contents[kind] === capture.contents[kind],
    )
  )
    throw new DomainError("recovery_invalid");
  return notice;
}
