import { createHash } from "node:crypto";
import {
  Encrypter,
  Decrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { encryptPortableBytes } from "../src/portable-encryption.js";
import { inspectPortableCiphertext } from "@essential-budget/core/portable-cipher";
let identity: string, recipient: string;
beforeAll(async () => {
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});
afterEach(() => vi.restoreAllMocks());
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const decrypt = async (bytes: Uint8Array, key = identity) => {
  const reader = new Decrypter();
  reader.addIdentity(key);
  return reader.decrypt(bytes);
};
describe("independent portable public-key encryption", () => {
  it("clears its owned plaintext after successful encryption without changing caller bytes", async () => {
    const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
    const plaintext = new Uint8Array([1, 2, 3]);
    const result = await encryptPortableBytes({ recipient, plaintext });
    const owned = encrypt.mock.calls[0]![0];
    expect(owned).not.toBe(plaintext);
    expect(owned).toEqual(new Uint8Array(3));
    expect(plaintext).toEqual(new Uint8Array([1, 2, 3]));
    expect(await decrypt(result.ciphertext)).toEqual(plaintext);
  });
  it("clears its owned plaintext when encryption fails", async () => {
    const encrypt = vi
      .spyOn(Encrypter.prototype, "encrypt")
      .mockRejectedValueOnce(new Error("Synthetic encryption failure"));
    const plaintext = new Uint8Array([1, 2, 3]);
    await expect(
      encryptPortableBytes({ recipient, plaintext }),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    expect(encrypt.mock.calls[0]![0]).not.toBe(plaintext);
    expect(encrypt.mock.calls[0]![0]).toEqual(new Uint8Array(3));
    expect(plaintext).toEqual(new Uint8Array([1, 2, 3]));
  });
  it("round-trips exact binary bytes across STREAM and 4 MiB boundaries", async () => {
    for (const size of [1, 65535, 65536, 65537, 4194304]) {
      const plaintext = Uint8Array.from({ length: size }, (_, i) => i % 251);
      const result = await encryptPortableBytes({ recipient, plaintext });
      expect(inspectPortableCiphertext(result.ciphertext)).toEqual({
        plaintextBytes: size,
        ciphertextBytes: result.ciphertext.byteLength,
      });
      expect(result.plaintextSha256).toBe(hash(plaintext));
      expect(result.ciphertextSha256).toBe(hash(result.ciphertext));
      expect(
        Buffer.from(await decrypt(result.ciphertext)).equals(
          Buffer.from(plaintext),
        ),
      ).toBe(true);
    }
  });
  it("binds an owned plaintext copy before asynchronous work and uses fresh independent randomness", async () => {
    const plaintext = Uint8Array.from([1, 2, 3, 4]);
    const before = plaintext.slice();
    const pending = encryptPortableBytes({ recipient, plaintext });
    plaintext.fill(9);
    const first = await pending;
    const second = await encryptPortableBytes({ recipient, plaintext: before });
    expect(await decrypt(first.ciphertext)).toEqual(before);
    expect(first.plaintextSha256).toBe(hash(before));
    expect(first.ciphertextSha256).not.toBe(second.ciphertextSha256);
  });
  it("requires authentication after format preflight and refuses the wrong identity", async () => {
    const result = await encryptPortableBytes({
      recipient,
      plaintext: new Uint8Array([1, 2, 3]),
    });
    const corrupted = result.ciphertext.slice();
    corrupted[corrupted.length - 1] =
      (corrupted[corrupted.length - 1] ?? 0) ^ 1;
    expect(inspectPortableCiphertext(corrupted).plaintextBytes).toBe(3);
    await expect(decrypt(corrupted)).rejects.toBeDefined();
    await expect(
      decrypt(result.ciphertext, await generateX25519Identity()),
    ).rejects.toBeDefined();
  });
  it("rejects malformed envelopes and unsafe buffers before encryption", async () => {
    const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
    for (const input of [
      null,
      {},
      { recipient, plaintext: [] },
      { recipient, plaintext: new Uint8Array() },
      { recipient, plaintext: new Uint8Array(4194305) },
      { recipient, plaintext: new Uint8Array(new SharedArrayBuffer(4)) },
      { recipient, plaintext: new Uint8Array([1]), unexpected: true },
      { recipient: "bad", plaintext: new Uint8Array([1]) },
    ])
      await expect(encryptPortableBytes(input)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(encrypt).not.toHaveBeenCalled();
  });
  it("sanitizes malformed recipients, allocation failures and invalid crypto output", async () => {
    await expect(
      encryptPortableBytes({
        recipient: "age1" + "q".repeat(58),
        plaintext: new Uint8Array([1]),
      }),
    ).rejects.toEqual({
      code: "recovery_failed",
      parameters: {},
      retryable: false,
    });
    const encrypt = vi.spyOn(Encrypter.prototype, "encrypt");
    encrypt.mockRejectedValueOnce(new RangeError("synthetic private detail"));
    await expect(
      encryptPortableBytes({ recipient, plaintext: new Uint8Array([1]) }),
    ).rejects.toEqual({
      code: "recovery_memory",
      parameters: {},
      retryable: false,
    });
    encrypt.mockRejectedValueOnce(new Error("synthetic private detail"));
    await expect(
      encryptPortableBytes({ recipient, plaintext: new Uint8Array([1]) }),
    ).rejects.toEqual({
      code: "recovery_failed",
      parameters: {},
      retryable: false,
    });
    encrypt.mockResolvedValueOnce(
      Object.assign(new ReadableStream<Uint8Array>(), { size: () => 201 }),
    );
    await expect(
      encryptPortableBytes({ recipient, plaintext: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ code: "recovery_failed" });
  });
});
