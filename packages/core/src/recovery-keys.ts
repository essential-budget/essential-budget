import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";

export const recoveryWorkFactor = 18;
export const recoveryIdentityMaxBytes = 4096;
const encodedIdentityMaxLength = 5464;

/** Own-format key.age preflight only. The age implementation authenticates it. */
export function isRecoveryIdentityFile(bytes: Uint8Array): boolean {
  if (bytes.byteLength > recoveryIdentityMaxBytes) return false;
  // Canonical unpadded base64: 16-byte salt, 32-byte wrapped key and MAC.
  // Exactly one scrypt stanza, at the approved cost, precedes binary payload.
  const header = new TextDecoder().decode(bytes.subarray(0, 192));
  const matched =
    /^age-encryption\.org\/v1\n-> scrypt [A-Za-z0-9+/]{21}[AQgw] 18\n[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n--- [A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]\n/.exec(
      header,
    );
  return matched !== null && bytes.byteLength > matched[0].length + 32;
}

/** Never propagate decoder diagnostics or untrusted key material into errors. */
export function decodeRecoveryIdentity(value: string): Uint8Array {
  if (value.length > encodedIdentityMaxLength)
    throw new DomainError("invalid_input");
  try {
    const binary = atob(value);
    if (btoa(binary) !== value) throw new Error("noncanonical");
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    if (!isRecoveryIdentityFile(bytes)) throw new Error("invalid-format");
    return bytes;
  } catch {
    throw new DomainError("invalid_input");
  }
}

export function encodeRecoveryIdentity(bytes: Uint8Array): string {
  if (!isRecoveryIdentityFile(bytes)) throw new DomainError("invalid_input");
  return btoa(String.fromCharCode(...bytes));
}

export async function recoveryIdentitySha256(
  bytes: Uint8Array,
): Promise<string> {
  if (!isRecoveryIdentityFile(bytes)) throw new DomainError("invalid_input");
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function validEncodedIdentity(value: string): boolean {
  try {
    decodeRecoveryIdentity(value);
    return true;
  } catch {
    return false;
  }
}

// This validates the wire shape. Crypto additionally validates Bech32 and that
// the recovered identity derives this exact recipient before reporting success.
export const recoveryRecipientSchema = z
  .string()
  .regex(/^age1[ac-hj-np-z02-9]{58}$/);
export const recoveryKeyMaterialSchema = z.strictObject({
  format: z.literal("essential-budget-recovery-key-v1"),
  keyId: uuidSchema,
  recipient: recoveryRecipientSchema,
  encryptedIdentity: z
    .string()
    .max(encodedIdentityMaxLength)
    .refine(validEncodedIdentity),
  identitySha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type RecoveryKeyMaterial = z.infer<typeof recoveryKeyMaterialSchema>;

// Ephemeral only: these schemas are not database/RPC/job or storage inputs.
// Do not trim or normalize a passphrase, including when checking confirmation.
export const recoveryEnrollmentInputSchema = z
  .strictObject({
    passphrase: z
      .string()
      .min(20)
      .max(4096)
      .refine(
        (value) =>
          !Array.from(value).some(
            (character) =>
              character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          ),
      )
      .refine(
        (value) => value.trim().length >= 20 && !/^(.)\1*$/u.test(value.trim()),
      ),
    confirmation: z.string().max(4096),
    independentRecoveryConfirmed: z.literal(true),
  })
  .refine((value) => value.passphrase === value.confirmation);
export type RecoveryEnrollmentInput = z.infer<
  typeof recoveryEnrollmentInputSchema
>;
export const recoveryPassphraseSchema = z.string().min(1).max(4096);
/** Accept precisely the single private identity emitted by enrollment. */
export function parseRecoveryPrivateIdentity(bytes: Uint8Array): string {
  const value = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  if (!/^AGE-SECRET-KEY-1[AC-HJ-NP-Z02-9]{58}\n$/.test(value))
    throw new DomainError("recovery_invalid");
  return value.slice(0, -1);
}
export const recoveryVerificationInputSchema = z.strictObject({
  material: recoveryKeyMaterialSchema,
  // Existing recovery sets remain recoverable independently of enrollment rules.
  passphrase: recoveryPassphraseSchema,
});
export type RecoveryVerificationInput = z.infer<
  typeof recoveryVerificationInputSchema
>;

/** Rewrap only the existing identity; replacement enrollment keeps exact text. */
export const recoveryRewrapInputSchema = z
  .strictObject({
    material: recoveryKeyMaterialSchema,
    passphrase: recoveryPassphraseSchema,
    replacement: recoveryEnrollmentInputSchema,
  })
  .refine((value) => value.passphrase !== value.replacement.passphrase);
export type RecoveryRewrapInput = z.infer<typeof recoveryRewrapInputSchema>;

export const recoveryCryptoRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    requestId: uuidSchema,
    operation: z.literal("prepare"),
    input: recoveryEnrollmentInputSchema,
  }),
  z.strictObject({
    requestId: uuidSchema,
    operation: z.literal("verify"),
    input: recoveryVerificationInputSchema,
  }),
  z.strictObject({
    requestId: uuidSchema,
    operation: z.literal("rewrap"),
    input: recoveryRewrapInputSchema,
  }),
]);
export type RecoveryCryptoRequest = z.infer<typeof recoveryCryptoRequestSchema>;
export const recoveryCryptoFailureSchema = z.enum([
  "invalid_input",
  "recovery_invalid",
  "recovery_memory",
  "recovery_failed",
]);
export type RecoveryCryptoFailure = z.infer<typeof recoveryCryptoFailureSchema>;
export const recoveryCryptoReplySchema = z.discriminatedUnion("state", [
  z.strictObject({
    requestId: uuidSchema,
    state: z.literal("rewrapped"),
    material: recoveryKeyMaterialSchema,
  }),
  z.strictObject({
    requestId: uuidSchema,
    state: z.literal("prepared"),
    material: recoveryKeyMaterialSchema,
  }),
  z.strictObject({
    requestId: uuidSchema,
    state: z.literal("verified"),
    keyId: uuidSchema,
    recipient: recoveryRecipientSchema,
  }),
  z.strictObject({
    requestId: uuidSchema,
    state: z.literal("failed"),
    code: recoveryCryptoFailureSchema,
  }),
]);
export type RecoveryCryptoReply = z.infer<typeof recoveryCryptoReplySchema>;

/** Require operation and key correlation before a Worker result leaves scope. */
export function matchesRecoveryReply(
  request: RecoveryCryptoRequest,
  reply: RecoveryCryptoReply,
): boolean {
  if (reply.requestId !== request.requestId) return false;
  if (reply.state === "failed") return true;
  if (request.operation === "prepare") return reply.state === "prepared";
  if (request.operation === "rewrap")
    return (
      reply.state === "rewrapped" &&
      reply.material.keyId === request.input.material.keyId &&
      reply.material.recipient === request.input.material.recipient &&
      reply.material.encryptedIdentity !==
        request.input.material.encryptedIdentity &&
      reply.material.identitySha256 !== request.input.material.identitySha256
    );
  return (
    reply.state === "verified" &&
    reply.keyId === request.input.material.keyId &&
    reply.recipient === request.input.material.recipient
  );
}
