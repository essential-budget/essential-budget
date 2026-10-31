import { z } from "zod";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";

const tokenSchema = z
  .string()
  .max(16384)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
export function hostedUserToken(input: unknown): string {
  const parsed = tokenSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("unauthenticated");
  return parsed.data;
}
const credentialSchema = z.strictObject({
  userId: uuidSchema,
  accessToken: tokenSchema,
});
const claimsSchema = z.object({
  sub: uuidSchema,
  role: z.literal("authenticated"),
  session_id: uuidSchema,
  iss: z.string(),
  aud: z.union([
    z.literal("authenticated"),
    z.array(z.string()).refine((values) => values.includes("authenticated")),
  ]),
});

/** A scope-mismatch check only. The hosted gateway and SQL verify authenticity. */
export function hostedUserSession(
  input: unknown,
  expectedUserId: string,
  reference: string,
): { userId: string; accessToken: string; sessionId: string } {
  try {
    const credential = credentialSchema.parse(input);
    if (credential.userId !== uuidSchema.parse(expectedUserId))
      throw new Error("subject");
    const token = credential.accessToken;
    const payload = token
      .slice(token.indexOf(".") + 1, token.lastIndexOf("."))
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const bytes = Uint8Array.from(atob(payload), (character) =>
      character.charCodeAt(0),
    );
    const decoded: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    const claims = claimsSchema.parse(decoded);
    if (
      claims.sub !== credential.userId ||
      claims.iss !== hostedFileOrigin(reference) + "/auth/v1"
    )
      throw new Error("scope");
    return { ...credential, sessionId: claims.session_id };
  } catch {
    throw new DomainError("unauthenticated");
  }
}

export function hostedUserCredential(
  input: unknown,
  expectedUserId: string,
  reference: string,
): string {
  return hostedUserSession(input, expectedUserId, reference).accessToken;
}
