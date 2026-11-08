import { z } from "zod";
import {
  countSchema,
  DomainError,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { jobReadRequestSchema, jobStatusSchema } from "./jobs.js";

const preferenceChoice = z.enum(["keep-current", "use-backup"]);
const choices = { settings: preferenceChoice, notifications: preferenceChoice };
export const restoreCommitRequestSchema = z.strictObject({
  requestId: uuidSchema,
  stageId: uuidSchema,
  preferences: z.strictObject({
    ...choices,
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
});
export type RestoreCommitRequest = z.infer<typeof restoreCommitRequestSchema>;
export const restoreCommitReceiptSchema = z.strictObject({
  requestId: uuidSchema,
  jobId: uuidSchema,
});
export type RestoreCommitReceipt = z.infer<typeof restoreCommitReceiptSchema>;
export const restoreJobReadRequestSchema = jobReadRequestSchema;
export type RestoreJobReadRequest = z.infer<typeof restoreJobReadRequestSchema>;
const publicationSchema = z.strictObject({
  state: z.literal("published"),
  requestId: uuidSchema,
  stageId: uuidSchema,
  selectedStages: countSchema.positive(),
  sourceRows: countSchema,
  budgets: z
    .array(uuidSchema)
    .refine((ids) => new Set(ids).size === ids.length),
  images: countSchema,
  preferences: z.strictObject(choices),
  personalRevision: versionSchema,
});
export const restoreJobResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    stageId: uuidSchema,
    job: jobStatusSchema.refine(
      (job) =>
        job.kind === "backup.restore" &&
        job.scope.kind === "personal" &&
        job.progressTotal === 1,
    ),
    publication: publicationSchema.nullable(),
  })
  .refine((value) =>
    value.publication === null
      ? value.job.state !== "succeeded" && value.job.progressDone === 0
      : value.job.state === "succeeded" &&
        value.job.progressDone === 1 &&
        value.publication.requestId === value.requestId &&
        value.publication.stageId === value.stageId,
  );
export type RestoreJobResult = z.infer<typeof restoreJobResultSchema>;

export function requireRestoreJobResult(
  request: unknown,
  input: unknown,
  userId: string,
): RestoreJobResult {
  const requested = restoreJobReadRequestSchema.safeParse(request);
  const parsed = restoreJobResultSchema.safeParse(input);
  if (
    !requested.success ||
    !parsed.success ||
    parsed.data.job.id !== requested.data.jobId ||
    parsed.data.job.scope.id !== userId
  )
    throw new DomainError("invalid_input");
  return parsed.data;
}
