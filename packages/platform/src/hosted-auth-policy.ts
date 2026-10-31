import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { hostedUserSession } from "./hosted-user.js";

const sessionSchema = z.object({
  access_token: z.string(),
  user: z.object({ id: uuidSchema, email: z.email().optional() }),
});
export interface AuthIdentity {
  readonly userId: string;
  readonly sessionId: string;
  readonly email: string | null;
}
/** Auth metadata scopes the client; bootstrap and the gateway establish access. */
export function authIdentity(
  input: unknown,
  reference: string,
): AuthIdentity | null {
  if (input === null) return null;
  const parsed = sessionSchema.safeParse(input);
  if (!parsed.success) throw platformError("unauthenticated");
  try {
    const session = hostedUserSession(
      { userId: parsed.data.user.id, accessToken: parsed.data.access_token },
      parsed.data.user.id,
      reference,
    );
    return Object.freeze({
      userId: session.userId,
      sessionId: session.sessionId,
      email: parsed.data.user.email ?? null,
    });
  } catch {
    throw platformError("unauthenticated");
  }
}
const failureSchema = z.object({
  status: z.number().optional(),
  code: z.string().optional(),
  name: z.string().optional(),
});
export function authFailure(input: unknown): PlatformError {
  const parsed = failureSchema.safeParse(input);
  if (!parsed.success) return platformError("capability_unavailable");
  const { status, code, name } = parsed.data;
  if (
    status === 429 ||
    name === "AuthRetryableFetchError" ||
    (status !== undefined && status >= 500)
  )
    return platformError("retry_later");
  if (
    status === 401 ||
    status === 403 ||
    code === "invalid_credentials" ||
    code === "refresh_token_not_found" ||
    code === "refresh_token_already_used" ||
    code === "session_not_found"
  )
    return platformError("unauthenticated");
  return platformError("capability_unavailable");
}

/** Fail before dispatch if an SDK change attempts another destination. */
export function authDestination(
  input: string,
  origin: string,
  method: string,
): string {
  const url = new URL(input);
  const allowed =
    (method === "POST" &&
      url.pathname === "/auth/v1/token" &&
      ["?grant_type=password", "?grant_type=refresh_token"].includes(
        url.search,
      )) ||
    (method === "POST" &&
      url.pathname === "/auth/v1/logout" &&
      url.search === "?scope=local") ||
    (method === "GET" && url.pathname === "/auth/v1/user" && url.search === "");
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    !allowed
  )
    throw platformError("invalid_input");
  return url.href;
}

/** Validate stored subject/project before the SDK can send its refresh credential. */
export function storedAuthSession(
  input: string | null,
  reference: string,
): string | null {
  if (input === null) return null;
  try {
    if (input.length > 256 * 1024) throw new Error("size");
    const value: unknown = JSON.parse(input);
    const parsed = sessionSchema
      .extend({
        refresh_token: z.string().min(1).max(16384),
        expires_at: z.number().int().positive(),
      })
      .parse(value);
    authIdentity(parsed, reference);
    return input;
  } catch {
    throw platformError("unauthenticated");
  }
}
