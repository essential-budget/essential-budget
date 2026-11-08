import {
  Decrypter,
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import {
  decodeRecoveryIdentity,
  encodeRecoveryIdentity,
  recoveryCryptoRequestSchema,
  recoveryCryptoReplySchema,
  recoveryIdentitySha256,
  recoveryKeyMaterialSchema,
  recoveryWorkFactor,
  parseRecoveryPrivateIdentity,
  type RecoveryCryptoReply,
} from "@essential-budget/core/recovery-keys";
import { platformError } from "@essential-budget/core/errors";

/** Run only in a dedicated, disposable Worker. Plaintext identities never leave. */
export async function executeRecoveryCrypto(
  input: unknown,
): Promise<RecoveryCryptoReply> {
  const parsed = recoveryCryptoRequestSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  const request = parsed.data;
  let failureCode: "recovery_invalid" | "recovery_failed" =
    request.operation === "prepare" ? "recovery_failed" : "recovery_invalid";
  try {
    if (request.operation === "prepare") {
      const identity = await generateX25519Identity();
      const recipient = await identityToRecipient(identity);
      const encrypt = new Encrypter();
      encrypt.setPassphrase(request.input.passphrase);
      encrypt.setScryptWorkFactor(recoveryWorkFactor);
      const encrypted = await encrypt.encrypt(identity + "\n");
      const encryptedIdentity = encodeRecoveryIdentity(encrypted);
      const decrypt = new Decrypter();
      decrypt.addPassphrase(request.input.passphrase);
      // Do not enroll a key that this installation cannot actually recover.
      if ((await decrypt.decrypt(encrypted, "text")) !== identity + "\n")
        throw new Error("recovery-verification");
      const material = recoveryKeyMaterialSchema.parse({
        format: "essential-budget-recovery-key-v1",
        keyId: crypto.randomUUID(),
        recipient,
        encryptedIdentity,
        identitySha256: await recoveryIdentitySha256(encrypted),
      });
      return recoveryCryptoReplySchema.parse({
        requestId: request.requestId,
        state: "prepared",
        material,
      });
    }
    const { material, passphrase } = request.input;
    const encrypted = decodeRecoveryIdentity(material.encryptedIdentity);
    if ((await recoveryIdentitySha256(encrypted)) !== material.identitySha256)
      return {
        requestId: request.requestId,
        state: "failed",
        code: "recovery_invalid",
      };
    const decrypt = new Decrypter();
    decrypt.addPassphrase(passphrase);
    const recovered = await decrypt.decrypt(encrypted);
    try {
      const identity = parseRecoveryPrivateIdentity(recovered);
      if ((await identityToRecipient(identity)) !== material.recipient)
        return {
          requestId: request.requestId,
          state: "failed",
          code: "recovery_invalid",
        };
      if (request.operation === "rewrap") {
        failureCode = "recovery_failed";
        const encrypt = new Encrypter();
        encrypt.setPassphrase(request.input.replacement.passphrase);
        encrypt.setScryptWorkFactor(recoveryWorkFactor);
        const replacement = await encrypt.encrypt(recovered);
        const verification = new Decrypter();
        verification.addPassphrase(request.input.replacement.passphrase);
        const checked = await verification.decrypt(replacement);
        try {
          if (
            checked.length !== recovered.length ||
            !checked.every((byte, index) => byte === recovered[index])
          )
            throw new Error("recovery-verification");
        } finally {
          checked.fill(0);
        }
        return recoveryCryptoReplySchema.parse({
          requestId: request.requestId,
          state: "rewrapped",
          material: {
            ...material,
            encryptedIdentity: encodeRecoveryIdentity(replacement),
            identitySha256: await recoveryIdentitySha256(replacement),
          },
        });
      }
    } finally {
      recovered.fill(0);
    }
    return {
      requestId: request.requestId,
      state: "verified",
      keyId: material.keyId,
      recipient: material.recipient,
    };
  } catch (error) {
    return {
      requestId: request.requestId,
      state: "failed",
      code: error instanceof RangeError ? "recovery_memory" : failureCode,
    };
  }
}
