import { describe, expect, it } from "vitest";
import {
  ageStreamChunkBytes,
  ageX25519HeaderBytes,
  ageX25519CiphertextSize,
  ageStreamConsumedPlaintext,
  captureAgePlaintextChunk,
  requireAgeX25519Header,
} from "../src/age-stream.js";
const header = new TextEncoder().encode(
  `age-encryption.org/v1\n-> X25519 ${"A".repeat(43)}\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n`,
);
describe("shared age stream boundaries", () => {
  it("releases only whole emitted plaintext frames and checks safe prefix sizes", () => {
    for (const [cipher, plain] of [
      [0, 0],
      [183, 0],
      [184, 0],
      [65735, 0],
      [65736, 65536],
      [131287, 65536],
      [131288, 131072],
    ] as const)
      expect(ageStreamConsumedPlaintext(cipher)).toBe(plain);
    expect(ageStreamConsumedPlaintext(Number.MAX_SAFE_INTEGER)).toBe(
      Number(((BigInt(Number.MAX_SAFE_INTEGER) - 184n) / 65552n) * 65536n),
    );
    expect(() => ageStreamConsumedPlaintext(-1)).toThrow();
  });
  it.each([
    [0, 200],
    [1, 201],
    [65535, 65735],
    [65536, 65736],
    [65537, 65753],
    [4194305, 4195529],
    [4294967296, 4296016056],
  ])("preserves exact framing for %s bytes", (plain, cipher) => {
    expect(ageX25519CiphertextSize(plain!)).toBe(cipher);
  });
  it.each([
    -1,
    0.1,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER + 1,
  ])("rejects invalid or overflowing byte counts %s", (value) => {
    expect(() => ageX25519CiphertextSize(value)).toThrow();
  });
  it("checks a canonical single-recipient header without authenticating its ciphertext", () => {
    expect(header.byteLength).toBe(ageX25519HeaderBytes);
    expect(() => requireAgeX25519Header(header)).not.toThrow();
    for (const value of [
      null,
      [],
      new Uint8Array(),
      new Uint8Array(new SharedArrayBuffer(ageX25519HeaderBytes)),
      new Uint8Array(ageX25519HeaderBytes),
      header.slice(1),
    ])
      expect(() => requireAgeX25519Header(value)).toThrow("invalid_input");
    const noncanonical = header.slice();
    noncanonical[74] = 66;
    expect(() => requireAgeX25519Header(noncanonical)).toThrow("invalid_input");
  });
  it("copies only the view's bytes and refuses empty, shared, detached or oversized chunks", () => {
    const source = new Uint8Array([1, 2, 3, 4]);
    const captured = captureAgePlaintextChunk(source.subarray(1, 3));
    source.fill(9);
    expect(captured).toEqual(new Uint8Array([2, 3]));
    expect(
      captureAgePlaintextChunk(new Uint8Array(ageStreamChunkBytes)).length,
    ).toBe(ageStreamChunkBytes);
    const detached = new Uint8Array(1);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    for (const value of [
      null,
      [],
      detached,
      new Uint8Array(),
      new Uint8Array(new SharedArrayBuffer(1)),
      new Uint8Array(ageStreamChunkBytes + 1),
    ])
      expect(() => captureAgePlaintextChunk(value)).toThrow("invalid_input");
  });
});
