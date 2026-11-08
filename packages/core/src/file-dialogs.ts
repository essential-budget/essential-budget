import { z } from "zod";
import { databaseTextSchema } from "./entity-fields.js";
import { uuidSchema } from "./primitives.js";
import { fileScopeSchema } from "./files.js";

export const fileSelectionPurposeSchema = z.enum([
  "image-import",
  "recovery-import",
  "recovery-export",
]);
export const fileSelectionRequestSchema = z.strictObject({
  purpose: fileSelectionPurposeSchema,
});
export type FileSelectionRequest = z.infer<typeof fileSelectionRequestSchema>;
// Display text grants no path authority. Implementations retain the selected
// native/browser handle privately for the current instance/user generation.
export const fileSelectionGrantSchema = z.strictObject({
  id: uuidSchema,
  purpose: fileSelectionPurposeSchema,
  displayName: databaseTextSchema
    .min(1)
    .max(255)
    .refine(
      (value) => ![".", ".."].includes(value) && !/[/\\\p{Cc}]/u.test(value),
    ),
});
export type FileSelectionGrant = z.infer<typeof fileSelectionGrantSchema>;
export const fileSelectionResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("cancelled") }),
  z.strictObject({
    state: z.literal("selected"),
    grant: fileSelectionGrantSchema,
  }),
]);
export type FileSelectionResult = z.infer<typeof fileSelectionResultSchema>;
export const fileGrantRequestSchema = z.strictObject({ grantId: uuidSchema });
export type FileGrantRequest = z.infer<typeof fileGrantRequestSchema>;
export const selectedImageImportSchema = fileGrantRequestSchema.extend({
  requestId: uuidSchema,
  scope: fileScopeSchema,
});
export type SelectedImageImport = z.infer<typeof selectedImageImportSchema>;
