import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import {
  hostedFileConfiguration,
  hostedUserToken,
  type HostedFileConfiguration,
} from "./hosted-file-policy.js";

const environmentSchema = z.strictObject({
  url: z.string(),
  publishableKeys: z.string(),
  secretKeys: z.string(),
});
const keyDictionarySchema = z.object({ default: z.string() });
export function imageServiceEnvironment(
  input: unknown,
): HostedFileConfiguration {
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
    return hostedFileConfiguration({
      projectReference: environment.url.slice(8, -12),
      publishableKey: publishable.default,
      secretKey: secret.default,
    });
  } catch {
    throw new DomainError("capability_unavailable");
  }
}
export function imageUserAuthorization(value: string | null): string {
  if (value === null || !value.startsWith("Bearer "))
    throw new DomainError("unauthenticated");
  return hostedUserToken(value.slice(7));
}
export function requireImageServiceKey(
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
export function requireImageJson(value: string | null): void {
  if (
    value === null ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(value)
  )
    throw new DomainError("invalid_input");
}
export function emptyImageCleanupRequest(value: unknown): void {
  if (!z.strictObject({}).safeParse(value).success)
    throw new DomainError("invalid_input");
}
