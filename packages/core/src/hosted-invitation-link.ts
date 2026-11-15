import { z } from "zod";
import { instanceInvitationTokenSchema } from "./instance-invitation-token.js";
import { DomainError, uuidSchema } from "./primitives.js";
import { connectionLink, hostedConnectionSchema } from "./hosted-connection.js";

/** A copied capability is transient; it is never remembered connection metadata. */
export const hostedInvitationLinkSchema = z.strictObject({
  version: z.literal(1),
  connection: hostedConnectionSchema,
  invitationId: uuidSchema,
  token: instanceInvitationTokenSchema,
});
export type HostedInvitationLink = z.infer<typeof hostedInvitationLinkSchema>;

function strictLinkText(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    /[\s\p{Cc}]/u.test(value)
  )
    throw new DomainError("invalid_input");
  return value;
}

/** Only the server can establish current expiry, single use and membership authority. */
export function parseHostedInvitationLink(
  input: unknown,
): HostedInvitationLink {
  try {
    const url = new URL(strictLinkText(input));
    if (
      url.username ||
      url.password ||
      url.search ||
      url.pathname !== "/" ||
      !url.hash.startsWith("#join=") ||
      url.hash.length > 4096
    )
      throw new DomainError("invalid_input");
    const result = hostedInvitationLinkSchema.parse(
      JSON.parse(
        decodeURIComponent(url.hash.slice("#join=".length)),
      ) as unknown,
    );
    // Reuse the connection contract's HTTPS/loopback origin policy.
    connectionLink(result.connection, url.origin);
    return result;
  } catch {
    // URL/JSON/schema diagnostics can contain capability material.
    throw new DomainError("invalid_input");
  }
}

export function hostedInvitationLink(
  value: unknown,
  appOrigin: unknown,
): string {
  try {
    const result = hostedInvitationLinkSchema.parse(value);
    const url = new URL(
      connectionLink(result.connection, strictLinkText(appOrigin)),
    );
    url.hash = "join=" + encodeURIComponent(JSON.stringify(result));
    return url.href;
  } catch {
    throw new DomainError("invalid_input");
  }
}
