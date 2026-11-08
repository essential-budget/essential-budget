import { describe, expect, it } from "vitest";
import {
  encodePartSpoolBatch,
  decodePartSpoolBatch,
  partSpoolIv,
  partSpoolAad,
  encodePartSpoolLength,
  locatePartSpoolRecord,
  partSpoolPlainMaxBytes,
  partSpoolCipherMaxBytes,
} from "../src/portable-part-spool.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const descriptor = {
  kind: "data",
  id,
  entity: "user-settings",
  offset: 0,
  rows: 1,
  plaintextBytes: 2,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 202,
  ciphertextSha256: "b".repeat(64),
};
const batch = { generationId: id, position: 1, parts: [descriptor] };
describe("bounded encrypted part spool framing", () => {
  it("round trips strict bounded batches and owns decoded metadata", () => {
    const bytes = encodePartSpoolBatch(batch),
      before = bytes.slice();
    const decoded = decodePartSpoolBatch(bytes, {
      generationId: id,
      position: 1,
    });
    expect(decoded).toEqual(batch);
    expect(bytes).toEqual(before);
    decoded.parts[0]!.id = other;
    expect(batch.parts[0]!.id).toBe(id);
    const largest = encodePartSpoolBatch({
      ...batch,
      position: Number.MAX_SAFE_INTEGER,
      parts: Array.from({ length: 256 }, () => ({
        ...descriptor,
        offset: Number.MAX_SAFE_INTEGER - 4194304,
        rows: Number.MAX_SAFE_INTEGER,
        plaintextBytes: 4194304,
        ciphertextBytes: 4195512,
      })),
    });
    expect(largest.byteLength).toBeLessThan(partSpoolPlainMaxBytes);
    expect(
      decodePartSpoolBatch(largest, {
        generationId: id,
        position: Number.MAX_SAFE_INTEGER,
      }).parts,
    ).toHaveLength(256);
  });
  it("refuses malformed batches, unsafe buffers and foreign sequence identities", () => {
    for (const value of [
      null,
      {},
      { ...batch, position: 0 },
      { ...batch, parts: [] },
      { ...batch, parts: Array(257).fill(descriptor) },
      { ...batch, secret: "synthetic" },
    ])
      expect(() => encodePartSpoolBatch(value)).toThrow();
    for (const value of [
      null,
      [],
      new Uint8Array(),
      new Uint8Array(partSpoolPlainMaxBytes + 1),
      new Uint8Array(new SharedArrayBuffer(4)),
      new Uint8Array([255]),
      new TextEncoder().encode("{}"),
    ])
      expect(() =>
        decodePartSpoolBatch(value, { generationId: id, position: 1 }),
      ).toThrow();
    const bytes = encodePartSpoolBatch(batch);
    for (const expected of [
      null,
      { generationId: other, position: 1 },
      { generationId: id, position: 2 },
      { generationId: id, position: 0 },
    ])
      expect(() => decodePartSpoolBatch(bytes, expected)).toThrow();
  });
  it("binds nonces and authenticated data to a safe never-reused sequence", () => {
    const prefix = new Uint8Array([1, 2, 3, 4]),
      first = partSpoolIv(prefix, 1),
      last = partSpoolIv(prefix, Number.MAX_SAFE_INTEGER);
    expect(first).toEqual(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 1]));
    expect(new DataView(last.buffer).getBigUint64(4)).toBe(
      BigInt(Number.MAX_SAFE_INTEGER),
    );
    prefix.fill(0);
    expect(first[0]).toBe(1);
    expect(new TextDecoder().decode(partSpoolAad(id, 1))).toBe(
      `essential-budget-part-spool-v1\n${id}\n1`,
    );
    expect(partSpoolAad(id, 1)).not.toEqual(partSpoolAad(other, 1));
    expect(partSpoolAad(id, 1)).not.toEqual(partSpoolAad(id, 2));
    for (const value of [
      null,
      new Uint8Array(3),
      new Uint8Array(5),
      new Uint8Array(new SharedArrayBuffer(4)),
    ])
      expect(() => partSpoolIv(value, 1)).toThrow();
    for (const value of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => partSpoolIv(new Uint8Array(4), value)).toThrow();
      expect(() => partSpoolAad(id, value)).toThrow();
    }
    expect(() => partSpoolAad("bad", 1)).toThrow();
  });
  it("locates exact reverse records and refuses oversized or truncated spans before reading", () => {
    for (const size of [17, 200, partSpoolCipherMaxBytes]) {
      const trailer = encodePartSpoolLength(size);
      expect(locatePartSpoolRecord(size + 4, trailer)).toEqual({
        offset: 0,
        ciphertextBytes: size,
      });
      expect(locatePartSpoolRecord(size + 104, trailer)).toEqual({
        offset: 100,
        ciphertextBytes: size,
      });
    }
    for (const size of [
      0,
      16,
      partSpoolCipherMaxBytes + 1,
      Number.MAX_SAFE_INTEGER,
    ])
      expect(() => encodePartSpoolLength(size)).toThrow();
    for (const trailer of [
      null,
      new Uint8Array(3),
      new Uint8Array(5),
      new Uint8Array(4),
      new Uint8Array([255, 255, 255, 255]),
    ])
      expect(() => locatePartSpoolRecord(100, trailer)).toThrow();
    expect(() =>
      locatePartSpoolRecord(20, encodePartSpoolLength(17)),
    ).toThrow();
    expect(() =>
      locatePartSpoolRecord(-1, encodePartSpoolLength(17)),
    ).toThrow();
  });
});
