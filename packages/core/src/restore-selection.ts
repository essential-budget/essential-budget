import { z } from "zod";
import { countSchema, DomainError, uuidSchema } from "./primitives.js";
import { portableManifestSchema } from "./portable-manifest.js";
import {
  restoreStageResultSchema,
  requireRestoreStageResult,
} from "./restore-staging.js";
import {
  restoreCommitRequestSchema,
  restoreCommitReceiptSchema,
} from "./restore-jobs.js";

const selectedSchema = z
  .array(
    z.strictObject({ stageId: uuidSchema, manifest: portableManifestSchema }),
  )
  .min(1);
export type RestoreSelection = z.infer<typeof selectedSchema>;

/** Selection counts describe authenticated source rows, never expanded trial rows. */
export function restoreSelectionSummary(value: unknown) {
  const selected = selectedSchema.parse(value),
    stages = new Set<string>(),
    sources = new Set<string>();
  let sourceRows = 0,
    images = 0,
    budgets = 0,
    personalStageId: string | null = null;
  for (const { stageId, manifest } of selected) {
    const source = `${manifest.scope}/${manifest.sourceId}`;
    if (stages.has(stageId) || sources.has(source))
      throw new DomainError("recovery_invalid");
    stages.add(stageId);
    sources.add(source);
    if (manifest.scope === "personal-assets") {
      if (personalStageId !== null) throw new DomainError("recovery_invalid");
      personalStageId = stageId;
    } else budgets++;
    for (const rows of Object.values(manifest.contents))
      sourceRows = countSchema.parse(sourceRows + rows);
    images = countSchema.parse(images + manifest.imageCount);
  }
  return {
    stageIds: [...stages],
    sourceRows,
    images,
    budgets,
    personalStageId,
  };
}

/** Bind review to the complete selected group before presenting any choices. */
export function requireRestoreSelectionReview(
  selected: unknown,
  value: unknown,
) {
  const summary = restoreSelectionSummary(selected),
    review = restoreStageResultSchema.parse(value);
  if (
    review.operation !== "review" ||
    review.stageId !== summary.stageIds[0] ||
    review.validation.selectedStages !== summary.stageIds.length ||
    review.validation.sourceRows !== summary.sourceRows ||
    review.validation.budgets !== summary.budgets ||
    review.images.images !== summary.images ||
    review.preferences.personalStageId !== summary.personalStageId
  )
    throw new DomainError("recovery_invalid");
  requireRestoreStageResult(
    { operation: "review", stageId: review.stageId },
    review,
  );
  return { summary, review };
}

const choicesSchema = restoreCommitRequestSchema.shape.preferences.omit({
  expectedSha256: true,
});
export const restoreSelectionChoicesSchema = choicesSchema.extend({
  device: choicesSchema.shape.settings,
});
export type RestoreSelectionChoices = z.infer<
  typeof restoreSelectionChoicesSchema
>;

export function requireRestoreSelectionDevice(
  selected: unknown,
  value: unknown,
) {
  const summary = restoreSelectionSummary(selected),
    result = restoreStageResultSchema.parse(value);
  if (
    result.operation !== "device-preferences" ||
    result.stageId !== summary.stageIds[0] ||
    result.personalStageId !== summary.personalStageId
  )
    throw new DomainError("recovery_invalid");
  return result;
}

/** Device adoption remains a separate explicit choice and occurs only after the
 * durable restore succeeds. A candidate is never written by preparation. */
export function restoreSelectionSubmission(
  selected: unknown,
  review: unknown,
  device: unknown,
  requestId: string,
  value: unknown,
) {
  const choices = restoreSelectionChoicesSchema.parse(value),
    candidate = requireRestoreSelectionDevice(selected, device);
  if (choices.device === "use-backup" && candidate.preferences === null)
    throw new DomainError("recovery_invalid");
  return {
    request: restoreSelectionCommit(selected, review, requestId, {
      settings: choices.settings,
      notifications: choices.notifications,
    }),
    devicePreferences:
      choices.device === "use-backup" ? candidate.preferences : null,
  };
}
export function restoreSelectionCommit(
  selected: unknown,
  review: unknown,
  requestId: string,
  choices: unknown,
) {
  const checked = requireRestoreSelectionReview(selected, review),
    preferences = choicesSchema.parse(choices);
  if (
    checked.summary.personalStageId === null &&
    (preferences.settings !== "keep-current" ||
      preferences.notifications !== "keep-current")
  )
    throw new DomainError("recovery_invalid");
  return restoreCommitRequestSchema.parse({
    requestId,
    stageId: checked.review.stageId,
    preferences: {
      ...preferences,
      expectedSha256: checked.review.preferences.sha256,
    },
  });
}

export function requireRestoreSelectionCommitReceipt(
  request: unknown,
  value: unknown,
) {
  const submitted = restoreCommitRequestSchema.parse(request),
    receipt = restoreCommitReceiptSchema.parse(value);
  if (receipt.requestId !== submitted.requestId)
    throw new DomainError("recovery_invalid");
  return receipt;
}
