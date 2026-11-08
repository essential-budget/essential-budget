import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { preferencesSchema } from "./localization.js";
import {
  restoreCommitRequestSchema,
  restoreCommitReceiptSchema,
  requireRestoreJobResult,
} from "./restore-jobs.js";

const expectedSchema = z
  .strictObject({
    stages: countSchema.positive(),
    sourceRows: countSchema,
    budgets: countSchema,
    images: countSchema,
    personal: z.boolean(),
  })
  .refine((value) => value.stages === value.budgets + Number(value.personal));

/** Recovery tracking contains only admission, counts and explicitly chosen device
 * preferences. Files, passphrases, source rows and keys never enter this record. */
export const restoreIntentSchema = z
  .strictObject({
    format: z.literal(1),
    request: restoreCommitRequestSchema,
    expected: expectedSchema,
    devicePreferences: preferencesSchema.nullable(),
  })
  .refine(
    (value) =>
      value.expected.personal ||
      (value.devicePreferences === null &&
        value.request.preferences.settings === "keep-current" &&
        value.request.preferences.notifications === "keep-current"),
  );
export type RestoreIntent = z.infer<typeof restoreIntentSchema>;
export const restoreJournalRecordSchema = z
  .strictObject({
    intent: restoreIntentSchema,
    receipt: restoreCommitReceiptSchema.nullable(),
  })
  .refine(
    (value) =>
      value.receipt === null ||
      value.receipt.requestId === value.intent.request.requestId,
  );
export type RestoreJournalRecord = z.infer<typeof restoreJournalRecordSchema>;

const admissionTarget = { requestId: uuidSchema, stageId: uuidSchema };
export const restoreAdmissionSchema = z.discriminatedUnion("state", [
  z.strictObject({ ...admissionTarget, state: z.enum(["prepared", "absent"]) }),
  z.strictObject({
    ...admissionTarget,
    state: z.literal("submitted"),
    receipt: restoreCommitReceiptSchema,
  }),
]);
export type RestoreAdmission = z.infer<typeof restoreAdmissionSchema>;
/** Absence is authoritative only from serialized SQL admission resolution. */
export function requireRestoreAdmission(
  request: unknown,
  value: unknown,
): RestoreAdmission {
  const expected = restoreCommitRequestSchema.parse(request),
    result = restoreAdmissionSchema.parse(value);
  if (
    result.requestId !== expected.requestId ||
    result.stageId !== expected.stageId ||
    (result.state === "submitted" &&
      result.receipt.requestId !== expected.requestId)
  )
    throw new DomainError("recovery_invalid");
  return result;
}

const submissionSchema = z.strictObject({
  request: restoreCommitRequestSchema,
  summary: z.strictObject({
    stageIds: z
      .array(uuidSchema)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length),
    sourceRows: countSchema,
    images: countSchema,
    budgets: countSchema,
    personalStageId: uuidSchema.nullable(),
  }),
  devicePreferences: preferencesSchema.nullable(),
});
export function createRestoreIntent(value: unknown): RestoreIntent {
  const { request, summary, devicePreferences } = submissionSchema.parse(value);
  if (
    request.stageId !== summary.stageIds[0] ||
    (summary.personalStageId !== null &&
      !summary.stageIds.includes(summary.personalStageId))
  )
    throw new DomainError("recovery_invalid");
  return restoreIntentSchema.parse({
    format: 1,
    request,
    devicePreferences,
    expected: {
      stages: summary.stageIds.length,
      sourceRows: summary.sourceRows,
      images: summary.images,
      budgets: summary.budgets,
      personal: summary.personalStageId !== null,
    },
  });
}

/** Completion must match the admitted request and every reviewed publication count. */
export function requireRestoreIntentResult(
  record: unknown,
  value: unknown,
  userId: string,
) {
  const saved = restoreJournalRecordSchema.parse(record);
  if (saved.receipt === null) throw new DomainError("recovery_invalid");
  const result = requireRestoreJobResult(
      { jobId: saved.receipt.jobId },
      value,
      userId,
    ),
    { request, expected } = saved.intent;
  if (
    result.requestId !== request.requestId ||
    result.stageId !== request.stageId
  )
    throw new DomainError("recovery_invalid");
  const published = result.publication;
  if (
    published !== null &&
    (published.selectedStages !== expected.stages ||
      published.sourceRows !== expected.sourceRows ||
      published.budgets.length !== expected.budgets ||
      published.images !== expected.images ||
      published.preferences.settings !== request.preferences.settings ||
      published.preferences.notifications !== request.preferences.notifications)
  )
    throw new DomainError("recovery_invalid");
  return result;
}
