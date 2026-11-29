import {
  Decrypter,
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import type { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// WebKit on Linux rejects X25519 PKCS #8 private keys whose first scalar byte
// is zero with DataError (D2069). The project's age-encryption patch turns that
// refusal into the library's existing JavaScript fallback. Node's WebCrypto
// accepts every key, so these tests take the capability away by refusing the
// same imports WebKit refuses, then check the work still completes.

const pkcs8PrefixLength = 16;
const plaintext = new TextEncoder().encode("synthetic archive part");
const realImportKey = crypto.subtle.importKey.bind(crypto.subtle);

afterEach(() => vi.restoreAllMocks());

// The byte-input overload, the only one age uses for X25519 keys.
type ImportArguments = Parameters<webcrypto.SubtleCrypto["importKey"]>;

function isX25519(algorithm: ImportArguments[2]) {
  return typeof algorithm === "string"
    ? algorithm === "X25519"
    : algorithm.name === "X25519";
}

function bytesOf(data: webcrypto.BufferSource): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

// Refuse X25519 private key imports the way WebKit does when `refuse` says so,
// and pass every other import through to the real implementation.
function refusePrivateImports(
  refuse: (scalar: Uint8Array) => boolean,
  error: () => Error = () =>
    new DOMException(
      "Data provided to an operation does not meet requirements",
      "DataError",
    ),
) {
  const refused: Uint8Array[] = [];
  vi.spyOn(crypto.subtle, "importKey").mockImplementation(
    async (
      ...[format, keyData, algorithm, extractable, keyUsages]: ImportArguments
    ) => {
      if (format === "pkcs8" && isX25519(algorithm)) {
        const scalar = bytesOf(keyData).slice(pkcs8PrefixLength);
        if (refuse(scalar)) {
          refused.push(scalar);
          throw error();
        }
      }
      return realImportKey(format, keyData, algorithm, extractable, keyUsages);
    },
  );
  return refused;
}

// An identity whose scalar starts with a zero byte, built through the
// library's own generator from fixed synthetic bytes.
async function zeroLeadingIdentity() {
  vi.spyOn(crypto, "getRandomValues").mockImplementationOnce((array) => {
    if (!(array instanceof Uint8Array) || array.length !== 32)
      throw new TypeError("Unexpected synthetic random request");
    array.forEach((_, index) => {
      array[index] = index;
    });
    return array;
  });
  const identity = await generateX25519Identity();
  vi.mocked(crypto.getRandomValues).mockRestore();
  return identity;
}

async function encryptTo(recipient: string) {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  return encrypter.encrypt(plaintext);
}

async function decryptWith(identity: string, ciphertext: Uint8Array) {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return decrypter.decrypt(ciphertext);
}

describe("X25519 private key import refusal", () => {
  it("recovers with an identity WebKit refuses, every time", async () => {
    const identity = await zeroLeadingIdentity();
    const refused = refusePrivateImports((scalar) => scalar[0] === 0);
    const recipient = await identityToRecipient(identity);
    const ciphertext = await encryptTo(recipient);
    await expect(decryptWith(identity, ciphertext)).resolves.toEqual(plaintext);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((scalar) => scalar[0] === 0)).toBe(true);
  });

  it("encrypts when every private key import is refused, and the result decrypts on the WebCrypto path", async () => {
    const identity = await generateX25519Identity();
    const recipient = await identityToRecipient(identity);
    const refused = refusePrivateImports(() => true);
    const ciphertext = await encryptTo(recipient);
    expect(refused.length).toBeGreaterThan(0);
    vi.restoreAllMocks();
    await expect(decryptWith(identity, ciphertext)).resolves.toEqual(plaintext);
  });

  it("derives the same recipient on the fallback as on WebCrypto", async () => {
    const identity = await zeroLeadingIdentity();
    const expected = await identityToRecipient(identity);
    refusePrivateImports(() => true);
    await expect(identityToRecipient(identity)).resolves.toBe(expected);
  });

  it("still surfaces import failures other than the refusal", async () => {
    const identity = await generateX25519Identity();
    const recipient = await identityToRecipient(identity);
    refusePrivateImports(
      () => true,
      () => new DOMException("Synthetic operation failure", "OperationError"),
    );
    await expect(encryptTo(recipient)).rejects.toMatchObject({
      name: "OperationError",
    });
  });
});
