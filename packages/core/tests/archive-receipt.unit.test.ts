import { describe, expect, it } from "vitest";
import {
  archiveReceiptRecordBytes,
  archiveReceiptBytesFor,
  encodeArchiveReceipt,
  decodeArchiveReceipt,
  matchesArchiveReceipt,
} from "../src/archive-receipt.js";
import { portableCipherMaxBytes } from "../src/portable-manifest.js";
const hash = "0123456789abcdef".repeat(4);
const record = { name: "key.age", bytes: 300, sha256: hash };
describe("bounded archive receipt sidecar", () => {
  it("encodes canonical fixed records with exact owned subview boundaries", () => {
    expect(archiveReceiptRecordBytes).toBe(81);
    for (const value of [
      record,
      { ...record, name: "manifest.age", bytes: portableCipherMaxBytes },
      { ...record, name: "00000000-0000-4000-8000-000000000001.age", bytes: 1 },
    ]) {
      const bytes = encodeArchiveReceipt(value);
      expect(bytes.length).toBe(81);
      const larger = new Uint8Array(89);
      larger.set(bytes, 4);
      expect(decodeArchiveReceipt(larger.subarray(4, 85))).toEqual(value);
      const decoded = decodeArchiveReceipt(bytes);
      bytes.fill(0);
      expect(decoded).toEqual(value);
    }
  });
  it("rejects malformed fields, native buffers, padding and counts", () => {
    for (const value of [
      null,
      { ...record, secret: true },
      { ...record, name: "../key.age" },
      { ...record, bytes: 0 },
      { ...record, bytes: 4097 },
      { ...record, sha256: hash.toUpperCase() },
    ])
      expect(() => encodeArchiveReceipt(value)).toThrow();
    for (const value of [
      null,
      "bytes",
      new Uint8Array(new SharedArrayBuffer(81)),
      new Uint8Array(80),
      new Uint8Array(82),
      new Uint8Array(81),
    ])
      expect(() => decodeArchiveReceipt(value)).toThrow();
    for (const mutate of [
      (bytes: Uint8Array) => {
        bytes[0] = 41;
      },
      (bytes: Uint8Array) => {
        bytes[8] = 1;
      },
      (bytes: Uint8Array) => {
        bytes[1] = 255;
      },
      (bytes: Uint8Array) => {
        bytes[1] = 47;
      },
      (bytes: Uint8Array) => {
        new DataView(bytes.buffer).setBigUint64(41, 0n, true);
      },
      (bytes: Uint8Array) => {
        new DataView(bytes.buffer).setBigUint64(41, 2n ** 63n, true);
      },
    ]) {
      const bytes = encodeArchiveReceipt(record);
      mutate(bytes);
      expect(() => decodeArchiveReceipt(bytes)).toThrow();
    }
    expect(archiveReceiptBytesFor(1)).toBe(81);
    const maximum = Math.floor(Number.MAX_SAFE_INTEGER / 81);
    expect(archiveReceiptBytesFor(maximum)).toBe(maximum * 81);
    for (const count of [0, -1, 0.5, Infinity, maximum + 1])
      expect(() => archiveReceiptBytesFor(count)).toThrow();
  });
  it("requires the intended name, exact byte count and cryptographic digest", () => {
    expect(matchesArchiveReceipt(record, { ...record })).toBe(true);
    expect(
      matchesArchiveReceipt(record, { ...record, name: "manifest.age" }),
    ).toBe(false);
    expect(matchesArchiveReceipt(record, { ...record, bytes: 301 })).toBe(
      false,
    );
    expect(
      matchesArchiveReceipt(record, { ...record, sha256: "a".repeat(64) }),
    ).toBe(false);
    expect(() =>
      matchesArchiveReceipt(record, { ...record, unexpected: true }),
    ).toThrow();
  });
});
