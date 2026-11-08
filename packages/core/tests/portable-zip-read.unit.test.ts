import { describe, expect, it } from "vitest";
import {
  capturePortableZipRange,
  requirePortableZipRange,
  advancePortableZipCursor,
  completePortableZipCursor,
  planPortableZipView,
  portableZipRangeMaxBytes,
  requirePortableZipLocatedEntry,
} from "../src/portable-zip-read.js";
import { portableZipLocalBytes } from "../src/portable-zip.js";
const entry = {
  name: "key.age",
  bytes: 300,
  offset: 0,
  crc32: 3335909986,
  time: 0,
  date: 33,
};
const directory = { entries: 1, offset: 381, bytes: 73 };
const initial = { entries: 0, local: 0, central: 381 };

describe("bounded portable ZIP traversal", () => {
  it("binds indexed lookup to actual named records inside the validated directory", () => {
    const locator = { name: "key.age", centralOffset: 381, centralBytes: 73 };
    expect(() =>
      requirePortableZipLocatedEntry(locator, directory, entry),
    ).not.toThrow();
    expect(() =>
      requirePortableZipLocatedEntry(
        { ...locator, name: "manifest.age", centralBytes: 78 },
        directory,
        entry,
      ),
    ).toThrow();
    expect(() =>
      requirePortableZipLocatedEntry(
        { ...locator, centralOffset: 380 },
        directory,
        entry,
      ),
    ).toThrow();
    expect(() =>
      requirePortableZipLocatedEntry(
        { ...locator, centralOffset: 382 },
        directory,
        entry,
      ),
    ).toThrow();
    expect(() =>
      requirePortableZipLocatedEntry(locator, directory, {
        ...entry,
        bytes: 301,
      }),
    ).toThrow();
  });
  it("validates bounded exact ranges at large offsets without a total archive quota", () => {
    expect(portableZipRangeMaxBytes).toBe(4198726);
    expect(
      requirePortableZipRange({ offset: 2 ** 32, length: 98 }, 2 ** 32 + 98),
    ).toEqual({ offset: 2 ** 32, length: 98 });
    expect(requirePortableZipRange({ offset: 0, length: 0 }, 0)).toEqual({
      offset: 0,
      length: 0,
    });
    for (const [value, total] of [
      [{ offset: -1, length: 1 }, 1],
      [{ offset: 0, length: 4198727 }, 4198727],
      [{ offset: 0, length: 2 }, 1],
      [{ offset: Number.MAX_SAFE_INTEGER, length: 1 }, Number.MAX_SAFE_INTEGER],
      [{ offset: 0, length: 1 }, NaN],
      [{ offset: 1.5, length: 1 }, 3],
      [{ offset: 0, length: 1, extra: 1 }, 1],
    ] as const)
      expect(() => requirePortableZipRange(value, total)).toThrow();
  });
  it("owns exact copies and rejects truncation, oversized replies and shared buffers", () => {
    const backing = new Uint8Array([1, 2, 3, 4]),
      view = backing.subarray(1, 3),
      copy = capturePortableZipRange(view, 2);
    view.fill(9);
    expect(Array.from(copy)).toEqual([2, 3]);
    expect(capturePortableZipRange(new Uint8Array(0), 0)).toEqual(
      new Uint8Array(0),
    );
    for (const [input, size] of [
      [null, 0],
      [[], 0],
      [new Uint8Array(new SharedArrayBuffer(2)), 2],
      [new Uint8Array(3), 2],
      [new Uint8Array(1), 2],
      [new Uint8Array(1), 4198727],
    ] as const)
      expect(() => capturePortableZipRange(input, size)).toThrow();
  });
  it("advances contiguous independent local and central ranges and requires full completion", () => {
    const result = advancePortableZipCursor(initial, directory, entry, 73);
    expect(result).toEqual({ entries: 1, local: 381, central: 454 });
    expect(initial).toEqual({ entries: 0, local: 0, central: 381 });
    expect(portableZipLocalBytes(entry)).toBe(381);
    expect(() => completePortableZipCursor(result, directory)).not.toThrow();
    for (const patch of [{ entries: 0 }, { local: 380 }, { central: 453 }])
      expect(() =>
        completePortableZipCursor({ ...result, ...patch }, directory),
      ).toThrow();
  });
  it("rejects hidden bytes, overlaps, excess records, range overrun and cursor overflow", () => {
    for (const cursor of [
      { ...initial, local: 1 },
      { ...initial, central: 380 },
      { ...initial, entries: 1 },
      { ...initial, entries: Number.MAX_SAFE_INTEGER },
      { ...initial, local: Number.MAX_SAFE_INTEGER },
      { ...initial, central: Number.MAX_SAFE_INTEGER },
    ])
      expect(() =>
        advancePortableZipCursor(cursor, directory, entry, 73),
      ).toThrow();
    expect(() =>
      advancePortableZipCursor(
        initial,
        directory,
        { ...entry, bytes: 301 },
        73,
      ),
    ).toThrow();
    expect(() =>
      advancePortableZipCursor(initial, { ...directory, bytes: 72 }, entry, 73),
    ).toThrow();
    for (const length of [72, 115, NaN])
      expect(() =>
        advancePortableZipCursor(initial, directory, entry, length),
      ).toThrow();
    expect(() =>
      portableZipLocalBytes({ ...entry, name: "../key.age" }),
    ).toThrow();
  });
  it("splits source-only, crossing, tail-only and empty virtual ranges exactly", () => {
    expect(planPortableZipView(entry, 171, { offset: 0, length: 57 })).toEqual({
      length: 57,
      source: { offset: 0, length: 57 },
      tail: { offset: 0, length: 0, destination: 57 },
    });
    expect(planPortableZipView(entry, 171, { offset: 379, length: 5 })).toEqual(
      {
        length: 5,
        source: { offset: 379, length: 2 },
        tail: { offset: 0, length: 3, destination: 2 },
      },
    );
    expect(planPortableZipView(entry, 171, { offset: 382, length: 2 })).toEqual(
      {
        length: 2,
        source: { offset: 381, length: 0 },
        tail: { offset: 1, length: 2, destination: 0 },
      },
    );
    expect(planPortableZipView(entry, 171, { offset: 552, length: 0 })).toEqual(
      {
        length: 0,
        source: { offset: 381, length: 0 },
        tail: { offset: 171, length: 0, destination: 0 },
      },
    );
    expect(
      planPortableZipView({ ...entry, offset: 2 ** 32 }, 171, {
        offset: 379,
        length: 5,
      }).source,
    ).toEqual({ offset: 2 ** 32 + 379, length: 2 });
    expect(() =>
      planPortableZipView(entry, 171, { offset: 552, length: 1 }),
    ).toThrow();
    for (const tailBytes of [170, 213, Infinity])
      expect(() =>
        planPortableZipView(entry, tailBytes, { offset: 0, length: 1 }),
      ).toThrow();
  });
});
