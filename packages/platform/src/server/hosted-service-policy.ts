import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { hostedServiceSecretKeySchema } from "@essential-budget/core/hosted-provisioning-keys";
export { hostedServiceSecretKeySchema } from "@essential-budget/core/hosted-provisioning-keys";
const configurationSchema = z.strictObject({
  projectReference: z.string().regex(/^[a-z]{20}$/),
  publishableKey: z
    .string()
    .max(512)
    .regex(/^sb_publishable_[A-Za-z0-9_-]{20,}$/),
  secretKey: hostedServiceSecretKeySchema,
  timeoutMs: z.number().int().min(1).max(10000).default(10000),
});
type HostedServiceConfiguration = z.infer<typeof configurationSchema>;
export function hostedServiceConfiguration(
  input: unknown,
): HostedServiceConfiguration {
  const parsed = configurationSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
const environmentSchema = z.strictObject({
  url: z.string(),
  publishableKeys: z.string(),
  secretKeys: z.string(),
});
const keyDictionarySchema = z.object({ default: z.string() });
export function hostedServiceEnvironment(
  input: unknown,
): HostedServiceConfiguration {
  try {
    const environment = environmentSchema.parse(input);
    if (!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(environment.url))
      throw new Error("origin");
    const publishable = keyDictionarySchema.parse(
      JSON.parse(environment.publishableKeys),
    );
    const secret = keyDictionarySchema.parse(
      JSON.parse(environment.secretKeys),
    );
    return hostedServiceConfiguration({
      projectReference: environment.url.slice(8, -12),
      publishableKey: publishable.default,
      secretKey: secret.default,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
export function requireServiceKey(
  value: string | null,
  expected: string,
): void {
  if (value === null || value.length > 512)
    throw new DomainError("unauthenticated");
  const encoder = new TextEncoder();
  const candidate = encoder.encode(value);
  const trusted = encoder.encode(expected);
  if (
    candidate.length !== trusted.length ||
    !timingSafeEqual(candidate, trusted)
  )
    throw new DomainError("unauthenticated");
}
export function requireServiceJson(value: string | null): void {
  if (
    value === null ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(value)
  )
    throw new DomainError("invalid_input");
}
