import { createHash } from "node:crypto";
import { Decrypter } from "age-encryption";
import { decodeRecoveryIdentity } from "@essential-budget/core/recovery-keys";
import { executeRecoveryCrypto } from "../src/recovery-crypto.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";

/** Synthetic SQL-to-encryption proof; no private identity leaves this fixture. */
export async function createPortableCryptoFixture() {
  const passphrase = "synthetic creek maple moon lantern";
  const reply = await executeRecoveryCrypto({
    requestId: "00000000-0000-4000-8000-000000000001",
    operation: "prepare",
    input: {
      passphrase,
      confirmation: passphrase,
      independentRecoveryConfirmed: true,
    },
  });
  if (reply.state !== "prepared")
    throw new Error("Synthetic recovery preparation failed");
  const keyReader = new Decrypter();
  keyReader.addPassphrase(passphrase);
  const identity = await keyReader.decrypt(
    decodeRecoveryIdentity(reply.material.encryptedIdentity),
    "text",
  );
  const reader = new Decrypter();
  reader.addIdentity(identity.trim());
  return {
    material: reply.material,
    async recoverSummary(ciphertext: Uint8Array) {
      const bytes = await reader.decrypt(ciphertext);
      return {
        bytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
    },
    async encryptAndRecover(bytes: Uint8Array) {
      const encrypted = await encryptPortableBytes({
        recipient: reply.material.recipient,
        plaintext: bytes,
      });
      const recovered = await reader.decrypt(encrypted.ciphertext);
      return {
        matches: Buffer.from(recovered).equals(Buffer.from(bytes)),
        plaintextSha256: encrypted.plaintextSha256,
        ciphertextBytes: encrypted.ciphertextBytes,
      };
    },
  };
}
