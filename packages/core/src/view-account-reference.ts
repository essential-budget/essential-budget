import { z } from "zod";
import { uuidSchema } from "./primitives.js";

/** Historical references stay inactive even if a later import contains a matching live ID. */
export const savedViewAccountReferenceSchema = z.strictObject({
  kind: z.enum(["account", "historical-account"]),
  budgetId: uuidSchema,
  accountId: uuidSchema,
});
export type SavedViewAccountReference = z.infer<
  typeof savedViewAccountReferenceSchema
>;
export function viewAccountReferenceKey(
  value: SavedViewAccountReference,
): string {
  return `${value.budgetId}:${value.accountId}`;
}
export const savedViewAccountReferencesSchema = z
  .array(savedViewAccountReferenceSchema)
  .refine(
    (values) =>
      new Set(values.map(viewAccountReferenceKey)).size === values.length,
  );
