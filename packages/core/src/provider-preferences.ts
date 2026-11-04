import { z } from "zod";
import { DomainError } from "./primitives.js";
import { secretProviderSchema } from "./personal-secrets.js";

export const aiProviderSchema = z.enum([
  ...secretProviderSchema.options,
  "ollama",
]);
/** Portable model identifiers are printable non-space ASCII, retained without normalization. */
export const providerModelIdSchema = z
  .string()
  .min(1)
  .refine((value) => !/[^\x21-\x7e]/.test(value));
const modelChoicesSchema = z.strictObject({
  structured: providerModelIdSchema.optional(),
  vision: providerModelIdSchema.optional(),
  imageGeneration: providerModelIdSchema.optional(),
});
/** Saved model choices do not attest runtime availability or capabilities. */
export const savedProviderPreferencesSchema = z.union([
  z.strictObject({}),
  z.strictObject({
    version: z.literal(1),
    selectedProvider: aiProviderSchema.optional(),
    models: z
      .strictObject({
        openai: modelChoicesSchema.optional(),
        anthropic: modelChoicesSchema.optional(),
        gemini: modelChoicesSchema.optional(),
        ollama: modelChoicesSchema.optional(),
      })
      .optional(),
  }),
]);
export type SavedProviderPreferences = z.infer<
  typeof savedProviderPreferencesSchema
>;
export function requireSavedProviderPreferences(
  input: unknown,
): SavedProviderPreferences {
  const parsed = savedProviderPreferencesSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
