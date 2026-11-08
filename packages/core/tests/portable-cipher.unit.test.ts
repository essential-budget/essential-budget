import { describe, expect, it } from "vitest";
import {
  portableEncryptionInputSchema,
  inspectPortableCiphertext,
  portableCiphertextSize,
  portableBytesSha256,
} from "../src/portable-cipher.js";
import { portablePartMaxBytes } from "../src/portable-manifest.js";
const header = new TextEncoder().encode(
  `age-encryption.org/v1\n-> X25519 ${"A".repeat(43)}\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`,
);
function fixture(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(header);
  return bytes;
}
describe("bounded portable X25519 preflight", () => {
  it("accepts owned bounded buffers and rejects malformed envelopes and shared memory", () => {
    const recipient = "age1" + "q".repeat(58);
    const detached = new Uint8Array(2);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    expect(
      portableEncryptionInputSchema.safeParse({
        recipient,
        plaintext: new Uint8Array([1]),
      }).success,
    ).toBe(true);
    for (const plaintext of [
      [],
      new Uint8Array(),
      new Uint8Array(portablePartMaxBytes + 1),
      new Uint8Array(new SharedArrayBuffer(1)),
      detached,
    ])
      expect(
        portableEncryptionInputSchema.safeParse({ recipient, plaintext })
          .success,
      ).toBe(false);
    expect(
      portableEncryptionInputSchema.safeParse({
        recipient,
        plaintext: new Uint8Array([1]),
        extra: true,
      }).success,
    ).toBe(false);
  });
  it("hashes exact bytes with a standard known vector and bounded inputs", async () => {
    expect(await portableBytesSha256(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    await expect(portableBytesSha256(new Uint8Array())).rejects.toThrow(
      "invalid_input",
    );
    await expect(portableBytesSha256(new Uint8Array(4195513))).rejects.toThrow(
      "invalid_input",
    );
  });
  it("matches independently known STREAM chunk boundaries and maximum output", () => {
    for (const [plaintextBytes, ciphertextBytes] of [
      [1, 201],
      [65535, 65735],
      [65536, 65736],
      [65537, 65753],
      [4194304, 4195512],
    ] as const) {
      expect(portableCiphertextSize(plaintextBytes)).toBe(ciphertextBytes);
      expect(inspectPortableCiphertext(fixture(ciphertextBytes))).toEqual({
        plaintextBytes,
        ciphertextBytes,
      });
    }
  });
  it("refuses empty, fractional, unsafe or oversized plaintext work units", () => {
    for (const value of [
      0,
      -1,
      0.5,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER,
      portablePartMaxBytes + 1,
    ])
      expect(() => portableCiphertextSize(value)).toThrow("invalid_input");
  });
  it("rejects truncation, incomplete tags, oversized input and noncanonical headers", () => {
    for (const length of [0, 200, 65737, 65752, 4195513]) {
      const bytes =
        length >= header.length ? fixture(length) : new Uint8Array(length);
      expect(() => inspectPortableCiphertext(bytes)).toThrow("invalid_input");
    }
    for (const offset of [0, 25, 73, 117, 166]) {
      const bytes = fixture(201);
      bytes[offset] = 255;
      expect(() => inspectPortableCiphertext(bytes)).toThrow("invalid_input");
    }
    for (const offset of [74, 118, 166]) {
      const bytes = fixture(201);
      bytes[offset] = "B".charCodeAt(0);
      expect(() => inspectPortableCiphertext(bytes)).toThrow("invalid_input");
    }
  });
});
