import { z } from "zod";
import { instantSchema, uuidSchema } from "./primitives.js";

export const secretProviderSchema = z.enum(["openai", "anthropic", "gemini"]);
export const personalSecretRequestSchema = z.strictObject({
  provider: secretProviderSchema,
});
export type PersonalSecretRequest = z.infer<typeof personalSecretRequestSchema>;
export const personalSecretStatusSchema = personalSecretRequestSchema
  .extend({ configured: z.boolean(), updatedAt: instantSchema.nullable() })
  .refine((value) => value.configured === (value.updatedAt !== null));
export type PersonalSecretStatus = z.infer<typeof personalSecretStatusSchema>;
export const personalSecretAuthorizationRequestSchema =
  personalSecretRequestSchema.extend({
    operation: z.enum(["store", "remove", "use"]),
  });
export const personalSecretAuthorizationSchema =
  personalSecretAuthorizationRequestSchema.extend({
    authorizationId: uuidSchema,
    expiresAt: instantSchema,
  });
export type PersonalSecretAuthorizationRequest = z.infer<
  typeof personalSecretAuthorizationRequestSchema
>;
export type PersonalSecretAuthorization = z.infer<
  typeof personalSecretAuthorizationSchema
>;
export const personalSecretConsumeSchema = z.strictObject({
  authorizationId: uuidSchema,
});
export type PersonalSecretConsume = z.infer<typeof personalSecretConsumeSchema>;
// Provider credentials are opaque printable ASCII. Do not trim or normalize a
// value, or attach it to validation errors, receipts or persisted client state.
export const personalSecretStoreSchema = personalSecretConsumeSchema.extend({
  value: z
    .string()
    .min(1)
    .max(8192)
    .refine((value) => !/[^\x21-\x7e]/.test(value)),
});
export type PersonalSecretStore = z.infer<typeof personalSecretStoreSchema>;
