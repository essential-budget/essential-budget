import { Encrypter } from "age-encryption";
import {
  portableEncryptionInputSchema,
  inspectPortableCiphertext,
  portableBytesSha256,
} from "@essential-budget/core/portable-cipher";
import { platformError } from "@essential-budget/core/errors";

/** One independent public-key encryption unit; no passphrase or identity is needed. */
export async function encryptPortableBytes(input: unknown) {
  const parsed = portableEncryptionInputSchema.safeParse(input);
  if (!parsed.success) throw platformError("invalid_input");
  let plaintext: Uint8Array | undefined;
  try {
    // Bind one owned copy before the first asynchronous operation.
    plaintext = new Uint8Array(parsed.data.plaintext);
    const encrypt = new Encrypter();
    encrypt.addRecipient(parsed.data.recipient);
    const ciphertext = await encrypt.encrypt(plaintext);
    const sizes = inspectPortableCiphertext(ciphertext);
    if (sizes.plaintextBytes !== plaintext.byteLength)
      throw new Error("portable-size");
    const [plaintextSha256, ciphertextSha256] = await Promise.all([
      portableBytesSha256(plaintext),
      portableBytesSha256(ciphertext),
    ]);
    return { ciphertext, ...sizes, plaintextSha256, ciphertextSha256 };
  } catch (error) {
    throw platformError(
      error instanceof RangeError ? "recovery_memory" : "recovery_failed",
    );
  } finally {
    plaintext?.fill(0);
  }
}
