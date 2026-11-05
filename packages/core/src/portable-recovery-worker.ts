import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { archiveJobSchema } from "./archive-staging.js";
import { platformErrorSchema } from "./errors.js";
import { recoveryPassphraseSchema } from "./recovery-keys.js";
import {
  portableManifestSchema,
  portablePartSchema,
} from "./portable-manifest.js";
import { restoreStageRequestSchema } from "./restore-staging.js";
import { IMAGE_MAX_BYTES } from "./images.js";

const start = {
  operation: z.literal("start"),
  job: archiveJobSchema.refine(
    (job) => job.state === "active" && job.owner.mode === "hosted",
  ),
  passphrase: recoveryPassphraseSchema,
};
/** Ephemeral Worker-only input. It must never enter storage, logs or observable UI state. */
export const recoveryWorkerStartSchema = z.discriminatedUnion("phase", [
  z.strictObject({ ...start, phase: z.literal("stage") }),
  z.strictObject({
    ...start,
    phase: z.literal("images"),
    stageId: uuidSchema,
    expected: portableManifestSchema,
  }),
]);
export type RecoveryWorkerStart = z.infer<typeof recoveryWorkerStartSchema>;
export const recoveryWorkerCancelSchema = z.strictObject({
  operation: z.literal("cancel"),
  jobId: uuidSchema,
});
const correlation = { jobId: uuidSchema, sequence: countSchema.positive() };
export const recoveryWorkerRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...correlation,
    operation: z.literal("manifest"),
    manifest: portableManifestSchema,
  }),
  z.strictObject({
    ...correlation,
    operation: z.literal("append"),
    request: restoreStageRequestSchema.refine(
      (request) => request.operation === "append",
    ),
  }),
  z.strictObject({ ...correlation, operation: z.literal("rows-ready") }),
  z
    .strictObject({
      ...correlation,
      operation: z.literal("image"),
      part: portablePartSchema.refine((part) => part.kind === "image"),
      bytes: z
        .instanceof(Uint8Array)
        .refine(
          (bytes) =>
            bytes.buffer instanceof ArrayBuffer &&
            bytes.byteLength > 0 &&
            bytes.byteLength <= IMAGE_MAX_BYTES,
        ),
    })
    .refine(
      (request) => request.bytes.byteLength === request.part.plaintextBytes,
    ),
]);
export type RecoveryWorkerRequest = z.infer<typeof recoveryWorkerRequestSchema>;
export const recoveryWorkerReplySchema = z.discriminatedUnion("state", [
  z.strictObject({
    ...correlation,
    state: z.literal("accepted"),
    stageId: uuidSchema,
  }),
  z.strictObject({ ...correlation, state: z.literal("acknowledged") }),
  z.strictObject({
    ...correlation,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type RecoveryWorkerReply = z.infer<typeof recoveryWorkerReplySchema>;
export const recoveryWorkerNoticeSchema = z.discriminatedUnion("state", [
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("progress"),
    sequence: countSchema.positive(),
    phase: z.enum([
      "copying",
      "verifying",
      "indexing",
      "unlocking",
      "rows",
      "images",
    ]),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("complete"),
    manifest: portableManifestSchema,
    entries: countSchema,
    pages: countSchema,
    parts: countSchema,
    images: countSchema,
    cleanup: z.enum(["complete", "pending", "foreign"]),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type RecoveryWorkerNotice = z.infer<typeof recoveryWorkerNoticeSchema>;

/** The authenticated first root binds every descriptor/page across independent reads. */
export function requireSameRecoveryManifest(
  expected: unknown,
  actual: unknown,
) {
  const left = portableManifestSchema.parse(expected),
    right = portableManifestSchema.parse(actual);
  const { contents: first, ...firstRoot } = left,
    { contents: next, ...nextRoot } = right;
  const counts: Record<string, number> = next;
  if (
    JSON.stringify(firstRoot) !== JSON.stringify(nextRoot) ||
    !Object.entries(first).every(([kind, count]) => counts[kind] === count)
  )
    throw new DomainError("recovery_invalid");
  return right;
}

/** A Worker can prepare only its current held stage and cannot publish a restore. */
export function requireRecoveryWorkerRequest(
  value: unknown,
  command: RecoveryWorkerStart,
  sequence: number,
  phase: "manifest" | "rows" | "images",
  stageId?: string,
) {
  const bound = recoveryWorkerStartSchema.parse(command),
    request = recoveryWorkerRequestSchema.parse(value);
  countSchema.positive().parse(sequence);
  if (request.jobId !== bound.job.id || request.sequence !== sequence)
    throw new DomainError("recovery_invalid");
  if (request.operation === "manifest") {
    if (phase !== "manifest") throw new DomainError("recovery_invalid");
    if (bound.phase === "images")
      requireSameRecoveryManifest(bound.expected, request.manifest);
    return request;
  }
  if (
    !stageId ||
    phase === "manifest" ||
    (bound.phase === "images" && stageId !== bound.stageId)
  )
    throw new DomainError("recovery_invalid");
  if (request.operation === "rows-ready" && phase === "rows") return request;
  if (
    request.operation === "append" &&
    bound.phase === "stage" &&
    phase === "rows" &&
    request.request.operation === "append" &&
    request.request.stageId === stageId
  )
    return request;
  if (
    request.operation === "image" &&
    bound.phase === "images" &&
    phase === "images"
  )
    return request;
  throw new DomainError("recovery_invalid");
}

const receiptSchema = z.strictObject({
  ...correlation,
  operation: z.enum(["manifest", "append", "rows-ready", "image"]),
});
/** Correlate a previously validated request after transfer without retaining or
 * inspecting its detached image buffer or its plaintext row payload. */
export function requireRecoveryWorkerReply(
  value: unknown,
  request: Pick<RecoveryWorkerRequest, "operation" | "jobId" | "sequence">,
  command: RecoveryWorkerStart,
) {
  const sent = receiptSchema.parse({
      operation: request.operation,
      jobId: request.jobId,
      sequence: request.sequence,
    }),
    reply = recoveryWorkerReplySchema.parse(value),
    bound = recoveryWorkerStartSchema.parse(command);
  if (
    sent.jobId !== bound.job.id ||
    reply.jobId !== sent.jobId ||
    reply.sequence !== sent.sequence
  )
    throw new DomainError("recovery_invalid");
  if (reply.state === "failed") return reply;
  if (
    sent.operation === "manifest" &&
    reply.state === "accepted" &&
    (bound.phase === "stage" || reply.stageId === bound.stageId)
  )
    return reply;
  if (sent.operation !== "manifest" && reply.state === "acknowledged")
    return reply;
  throw new DomainError("recovery_invalid");
}

export function requireRecoveryWorkerComplete(
  value: unknown,
  jobId: string,
  manifest: unknown,
) {
  const notice = recoveryWorkerNoticeSchema.parse(value),
    expected = portableManifestSchema.parse(manifest);
  if (notice.state !== "complete" || notice.jobId !== jobId)
    throw new DomainError("recovery_invalid");
  requireSameRecoveryManifest(expected, notice.manifest);
  if (
    notice.entries !== 2 + expected.pageCount + expected.partCount ||
    notice.pages !== expected.pageCount ||
    notice.parts !== expected.partCount ||
    notice.images !== expected.imageCount
  )
    throw new DomainError("recovery_invalid");
  return notice;
}
