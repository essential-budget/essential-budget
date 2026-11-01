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
    const recovered = await decrypt.decrypt(encrypted, "text");
    // Only the single identity format emitted by this application is accepted.
    if (
      !/^AGE-SECRET-KEY-1[AC-HJ-NP-Z02-9]{58}\n$/.test(recovered) ||
      (await identityToRecipient(recovered.slice(0, -1))) !== material.recipient
    )
      return {
        requestId: request.requestId,
        state: "failed",
        code: "recovery_invalid",
      };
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
      code:
        error instanceof RangeError
          ? "recovery_memory"
          : request.operation === "verify"
            ? "recovery_invalid"
            : "recovery_failed",
    };
  }
}
