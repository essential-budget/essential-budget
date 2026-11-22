import { z } from "zod";
import { DomainError } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";

export const hostedServiceSecretKeySchema = z
  .string()
  .max(512)
  .regex(/^sb_secret_[A-Za-z0-9_-]{20,}$/);
const keyListSchema = z.array(
  z.object({
    name: z.string(),
    type: z.enum(["legacy", "publishable", "secret"]).nullish(),
    api_key: z.string().nullish(),
    secret_jwt_template: z.record(z.string(), z.unknown()).nullish(),
  }),
);

/** Transient privileged material for the default names already used by the hosted runtime. */
export function provisioningDefaultProjectKeys(input: unknown) {
  const parsed = keyListSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const publishable = parsed.data.filter(
      (key) => key.type === "publishable" && key.name === "default",
    ),
    secret = parsed.data.filter(
      (key) => key.type === "secret" && key.name === "default",
    );
  if (publishable.length !== 1 || secret.length !== 1)
    throw new DomainError("recovery_required");
  const publicKey = hostedConnectionSchema.shape.publishableKey.safeParse(
      publishable[0]!.api_key,
    ),
    secretKey = hostedServiceSecretKeySchema.safeParse(secret[0]!.api_key);
  if (!publicKey.success || !secretKey.success)
    throw new DomainError("capability_unavailable");
  if (secret[0]!.secret_jwt_template != null)
    throw new DomainError("capability_unavailable");
  return Object.freeze({
    publishableKey: publicKey.data,
    secretKey: secretKey.data,
  });
}
