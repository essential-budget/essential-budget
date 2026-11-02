import { describe, expect, it } from "vitest";
import {
  archiveSelectionReceiptBytes,
  nextArchiveSelectionRange,
  planArchiveSelection,
} from "../src/archive-selection.js";

describe("selected archive staging arithmetic", () => {
  it("accounts for every receipt, final partial range and owner marker", () => {
    expect(archiveSelectionReceiptBytes).toBe(64);
    expect(planArchiveSelection(262144)).toEqual({
      bytes: 262144,
      chunks: 1,
      receiptsBytes: 64,
      storageBytes: 262720,
    });
    expect(planArchiveSelection(262145)).toEqual({
      bytes: 262145,
      chunks: 2,
      receiptsBytes: 128,
      storageBytes: 262785,
    });
    const large = planArchiveSelection(5_000_000_000);
    expect(large.chunks).toBe(19074);
    expect(large.receiptsBytes).toBe(1220736);
    expect(large.storageBytes).toBe(5001221248);
    expect(Object.isFrozen(large)).toBe(true);
    for (const bytes of [
      0,
      -1,
      1.5,
      Infinity,
      "10",
      Number.MAX_SAFE_INTEGER,
      9005000768224767,
    ])
      expect(() => planArchiveSelection(bytes)).toThrow();
  });
  it("traverses exact fixed ranges and safe offsets beyond 4 GiB", () => {
    expect(nextArchiveSelectionRange(262145, 0)).toEqual({
      offset: 0,
      length: 262144,
      receiptOffset: 0,
    });
    expect(nextArchiveSelectionRange(262145, 262144)).toEqual({
      offset: 262144,
      length: 1,
      receiptOffset: 64,
    });
    expect(nextArchiveSelectionRange(262145, 262145)).toBeNull();
    expect(nextArchiveSelectionRange(5_000_000_000, 2 ** 32)).toEqual({
      offset: 4294967296,
      length: 262144,
      receiptOffset: 1048576,
    });
    for (const [bytes, offset] of [
      [0, 0],
      [1, -1],
      [1, 2],
      [262145, 1],
      [262145, 0.5],
      [Infinity, 0],
    ])
      expect(() => nextArchiveSelectionRange(bytes!, offset!)).toThrow();
  });
});
