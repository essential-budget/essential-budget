import { z } from "zod";
import {
  occurrenceMutationIntentSchema,
  matchesOccurrenceIntent,
} from "./occurrence-intent.js";
import { occurrenceMutationResultSchema } from "./occurrence-changes.js";
import {
  resolutionMutationIntentSchema,
  matchesResolutionIntent,
} from "./resolution-intent.js";
import { resolutionMutationResultSchema } from "./resolutions.js";

/** One scoped financial owner accepts both command families without changing old journals. */
export const occurrenceWriteIntentSchema = z.union([
  occurrenceMutationIntentSchema,
  resolutionMutationIntentSchema,
]);
export const occurrenceWriteResultSchema = z.union([
  occurrenceMutationResultSchema,
  resolutionMutationResultSchema,
]);
export type OccurrenceWriteIntent = z.infer<typeof occurrenceWriteIntentSchema>;
export type OccurrenceWriteResult = z.infer<typeof occurrenceWriteResultSchema>;

export function matchesOccurrenceWrite(intentInput: unknown, result: unknown) {
  const intent = occurrenceWriteIntentSchema.safeParse(intentInput);
  if (!intent.success) return false;
  return intent.data.command === "occurrence.update" ||
    intent.data.command === "occurrence.reset"
    ? matchesOccurrenceIntent(intent.data, result)
    : matchesResolutionIntent(intent.data, result);
}
