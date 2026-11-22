import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { instanceInvitationTokenSchema } from "@essential-budget/core/instance-invitation-token";
import { DomainError } from "@essential-budget/core/primitives";

/** Protocol v1 hashes the UTF-8 bytes of the canonical lowercase hexadecimal token. */
export function instanceInvitationTokenDigest(input: unknown): string {
  const token = instanceInvitationTokenSchema.safeParse(input);
  if (!token.success) throw new DomainError("invalid_input");
  const bytes = new TextEncoder().encode(token.data);
  try {
    return bytesToHex(sha256(bytes));
  } finally {
    bytes.fill(0);
  }
}
