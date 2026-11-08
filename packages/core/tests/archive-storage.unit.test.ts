import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  captureArchiveStorageBytes,
  archiveStorageFailure,
  archiveStorageChunkBytes,
  archiveStorageMarginBytes,
  archiveStorageFootprint,
  evaluateArchiveStorage,
  archiveAppendEnd,
  requireArchiveWriteProgress,
  requireArchiveReadProgress,
} from "../src/archive-storage.js";

describe("browser archive storage policy", () => {
  it("distinguishes storage quota from allocation and generic IO failures", () => {
    expect(archiveStorageFailure(new RangeError("synthetic memory"))).toBe(
      "recovery_memory",
    );
    expect(
      archiveStorageFailure(
        new DOMException("synthetic quota", "QuotaExceededError"),
      ),
    ).toBe("recovery_storage");
    expect(archiveStorageFailure(new Error("synthetic private path"))).toBe(
      "recovery_failed",
    );
    expect(archiveStorageFailure(null)).toBe("recovery_failed");
  });
  it("owns only one bounded byte unit and rejects non-byte input", () => {
    const source = new Uint8Array([1, 2, 3]);
    const copy = captureArchiveStorageBytes(source.subarray(1));
    source.fill(0);
    expect(Array.from(copy)).toEqual([2, 3]);
    expect(() => captureArchiveStorageBytes("bytes")).toThrow();
    expect(() =>
      captureArchiveStorageBytes(new Uint8Array(new SharedArrayBuffer(1))),
    ).toThrow();
    expect(() => captureArchiveStorageBytes(new Uint8Array(4198727))).toThrow();
  });
  it("counts the selected destination and all owned temporary files without a 1 GB quota", () => {
    const input = {
      destination: "origin",
      archiveBytes: 5_000_000_000,
      directoryBytes: 2_000_000,
      otherTemporaryBytes: 300,
    };
    expect(archiveStorageFootprint(input)).toBe(5_002_000_300);
    expect(archiveStorageFootprint({ ...input, destination: "external" })).toBe(
      2_000_300,
    );
    expect(() =>
      archiveStorageFootprint({
        ...input,
        archiveBytes: Number.MAX_SAFE_INTEGER,
      }),
    ).toThrow();
    expect(() =>
      archiveStorageFootprint({ ...input, directoryBytes: -1 }),
    ).toThrow();
  });
  it("keeps unknown estimates advisory and exact headroom boundaries explicit", () => {
    const required = 5_000_000_000,
      usage = 7_000_000_000,
      margin = 16 * 1024 * 1024;
    expect(archiveStorageMarginBytes).toBe(margin);
    expect(archiveStorageChunkBytes).toBe(262144);
    expect(evaluateArchiveStorage(null, required)).toBe("unknown");
    expect(
      evaluateArchiveStorage(
        { quota: usage + required + margin, usage },
        required,
      ),
    ).toBe("available");
    expect(
      evaluateArchiveStorage(
        { quota: usage + required + margin - 1, usage },
        required,
      ),
    ).toBe("insufficient");
    expect(
      evaluateArchiveStorage(
        { quota: margin, usage: 0, usageDetails: { fileSystem: 0 } },
        0,
      ),
    ).toBe("available");
    for (const value of [
      undefined,
      {},
      { quota: Infinity, usage: 0 },
      { quota: 1, usage: -1 },
      { quota: "1000", usage: 0 },
      { quota: 100, usage: 101 },
    ])
      expect(evaluateArchiveStorage(value, required)).toBe("insufficient");
    for (const value of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER])
      expect(() => evaluateArchiveStorage(null, value)).toThrow();
  });
  it("validates safe large-offset appends before writing", () => {
    expect(archiveAppendEnd(2 ** 32, 262144)).toBe(4295229440);
    expect(archiveAppendEnd(7, 0)).toBe(7);
    for (const [offset, bytes] of [
      [-1, 1],
      [Number.MAX_SAFE_INTEGER, 1],
      [0, 4198727],
      [0, -1],
    ])
      expect(() => archiveAppendEnd(offset!, bytes!)).toThrow();
  });
  it("accepts positive partial progress only when reported and actual sizes agree", () => {
    expect(
      requireArchiveWriteProgress({
        offset: 100,
        requested: 10,
        written: 3,
        size: 103,
      }),
    ).toBe(103);
    expect(
      requireArchiveWriteProgress({
        offset: 100,
        requested: 10,
        written: 10,
        size: 110,
      }),
    ).toBe(110);
    for (const patch of [
      { written: 0 },
      { written: 11, size: 111 },
      { size: 102 },
      { size: 104 },
      { requested: 262145 },
      { written: 1.5 },
      { offset: Number.MAX_SAFE_INTEGER },
    ])
      expect(() =>
        requireArchiveWriteProgress({
          offset: 100,
          requested: 10,
          written: 3,
          size: 103,
          ...patch,
        }),
      ).toThrow();
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e12 }),
        fc.integer({ min: 1, max: 262144 }),
        (offset, requested) => {
          expect(
            requireArchiveWriteProgress({
              offset,
              requested,
              written: 1,
              size: offset + 1,
            }),
          ).toBe(offset + 1);
          expect(() =>
            requireArchiveWriteProgress({
              offset,
              requested,
              written: requested + 1,
              size: offset + requested + 1,
            }),
          ).toThrow();
        },
      ),
      { seed: 10508, numRuns: 100 },
    );
  });
});

it("requires positive bounded native read progress without accepting fractional or excessive counts", () => {
  expect(requireArchiveReadProgress({ requested: 262144, read: 1 })).toBe(1);
  expect(requireArchiveReadProgress({ requested: 7, read: 7 })).toBe(7);
  for (const value of [
    { requested: 0, read: 0 },
    { requested: 262145, read: 1 },
    { requested: 4, read: 0 },
    { requested: 4, read: -1 },
    { requested: 4, read: 1.5 },
    { requested: 4, read: 5 },
    { requested: 4, read: Infinity },
    { requested: 4, read: "4" },
  ])
    expect(() => requireArchiveReadProgress(value)).toThrow();
});
