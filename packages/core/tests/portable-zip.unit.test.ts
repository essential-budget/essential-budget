import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  capturePortableZipInput,
  completePortableZipEntry,
  encodePortableZipEnd,
  inspectPortableZipEnd,
  inspectPortableZipCentral,
  inspectPortableZipLocal,
  rebasePortableZipCentral,
  portableZipCentralMaxBytes,
  portableZipDescriptorBytes,
  portableZipEndBytes,
  portableZipHeaderMaxBytes,
} from "../src/portable-zip.js";

// Recorded from the approved library's public writer, with strict independent
// CRC/readback and system unzip verification. No production encoder builds them.
const central = Uint8Array.from(
  Buffer.from(
    "504b010214002d00080000000000210062f2d5c6ffffffffffffffff0700140000000000000000000000000000006b65792e616765010010002c010000000000002c01000000000000",
    "hex",
  ),
);
const header = Uint8Array.from(
  Buffer.from(
    "504b03042d00080000000000210000000000ffffffffffffffff070014006b65792e616765010010002c010000000000002c01000000000000",
    "hex",
  ),
);
const descriptor = Uint8Array.from(
  Buffer.from("504b070862f2d5c62c010000000000002c01000000000000", "hex"),
);
const large = Uint8Array.from(
  Buffer.from(
    "504b010214002d000800000000002100fd376024ffffffffffffffff28001c0000000000000000000000ffffffff30303030303030302d303030302d343030302d383030302d3030303030303030303030312e61676501001800001000000000000000100000000000000010000001000000",
    "hex",
  ),
);
const entry = {
  name: "key.age",
  bytes: 300,
  offset: 0,
  crc32: 3335909986,
  time: 0,
  date: 33,
};
function changed(input: Uint8Array, at: number): Uint8Array {
  const result = input.slice();
  result[at] = result[at]! ^ 1;
  return result;
}
function field(
  input: Uint8Array,
  at: number,
  value: number,
  width: 2 | 4 | 8 = 8,
): Uint8Array {
  const result = input.slice(),
    view = new DataView(result.buffer);
  if (width === 8) view.setBigUint64(at, BigInt(value), true);
  else if (width === 4) view.setUint32(at, value, true);
  else view.setUint16(at, value, true);
  return result;
}
function subview(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length + 8);
  out.set(input, 4);
  return out.subarray(4, -4);
}

describe("bounded stored ZIP64 structure", () => {
  it("captures a bounded owned input before asynchronous mutation", () => {
    const bytes = new Uint8Array(300).fill(7);
    const input = subview(bytes);
    const captured = capturePortableZipInput({
      name: "key.age",
      offset: 0,
      bytes: input,
    });
    expect(captured).toEqual({
      name: "key.age",
      offset: 0,
      bytes,
      localBytes: 381,
    });
    input.fill(9);
    expect(captured.bytes[0]).toBe(7);
    for (const value of [
      null,
      { name: "key.age", offset: 0, bytes: new Uint8Array(0) },
      {
        name: "key.age",
        offset: 0,
        bytes: new Uint8Array(new SharedArrayBuffer(300)),
      },
      { name: "key.age", offset: 0, bytes: new Uint8Array(4097) },
      {
        name: "key.age",
        offset: Number.MAX_SAFE_INTEGER,
        bytes: new Uint8Array(1),
      },
    ])
      expect(() => capturePortableZipInput(value)).toThrow();
  });
  it("correlates the library close tail to the exact emitted entry", () => {
    const expected = { name: "key.age", bytes: 300, offset: 0 };
    const tail = (
      record: Uint8Array = central,
      directory = { entries: 1, offset: 381, bytes: record.length },
    ) => {
      const output = new Uint8Array(record.length + 98);
      output.set(record);
      output.set(encodePortableZipEnd(directory), record.length);
      return output;
    };
    expect(completePortableZipEntry(tail(), expected, 381)).toEqual({
      central,
      entry,
      localBytes: 381,
    });
    for (const patch of [{ name: "manifest.age" }, { bytes: 301 }])
      expect(() =>
        completePortableZipEntry(tail(), { ...expected, ...patch }, 381),
      ).toThrow();
    expect(() =>
      completePortableZipEntry(tail(field(central, 42, 1, 4)), expected, 381),
    ).toThrow();
    expect(() =>
      completePortableZipEntry(
        tail(central, { entries: 1, offset: 382, bytes: 73 }),
        expected,
        382,
      ),
    ).toThrow();
    expect(() =>
      completePortableZipEntry(
        tail(central, { entries: 2, offset: 381, bytes: 73 }),
        expected,
        381,
      ),
    ).toThrow();
    expect(() =>
      completePortableZipEntry(
        tail(central, { entries: 1, offset: 380, bytes: 74 }),
        expected,
        381,
      ),
    ).toThrow();
  });
  it("reads independent library records, subviews and immutable rebased views", () => {
    expect(portableZipCentralMaxBytes).toBe(114);
    expect(portableZipHeaderMaxBytes).toBe(90);
    expect(portableZipDescriptorBytes).toBe(24);
    expect(portableZipEndBytes).toBe(98);
    expect(inspectPortableZipCentral(central)).toEqual(entry);
    expect(inspectPortableZipCentral(subview(central))).toEqual(entry);
    expect(() =>
      inspectPortableZipLocal(subview(header), subview(descriptor), entry),
    ).not.toThrow();
    const rebased = rebasePortableZipCentral(large);
    expect(inspectPortableZipCentral(large)).toEqual({
      name: "00000000-0000-4000-8000-000000000001.age",
      bytes: 4096,
      offset: 4294971392,
      crc32: 610285565,
      time: 0,
      date: 33,
    });
    expect(inspectPortableZipCentral(rebased)).toMatchObject({
      offset: 0,
      bytes: 4096,
    });
    expect(rebased.length).toBe(106);
    expect(rebasePortableZipCentral(central)).toEqual(central);
    rebased.fill(0);
    expect(inspectPortableZipCentral(large).offset).toBe(4294971392);
  });
  it("rejects nonowned, malformed and unbounded byte records before inspecting fields", () => {
    for (const input of [
      null,
      [],
      new Uint8Array(new SharedArrayBuffer(98)),
      new Uint8Array(72),
      new Uint8Array(115),
    ])
      expect(() => inspectPortableZipCentral(input)).toThrow();
    expect(() =>
      inspectPortableZipLocal(header.slice(1), descriptor, entry),
    ).toThrow();
    expect(() =>
      inspectPortableZipLocal(header, descriptor.slice(1), entry),
    ).toThrow();
  });
  it("rejects compression, encryption, comments, links, disks and every nonprofile central field", () => {
    for (const at of [0, 4, 6, 8, 10, 20, 24, 32, 34, 36, 38, 53, 55])
      expect(() => inspectPortableZipCentral(changed(central, at))).toThrow();
    for (const input of [
      field(central, 28, 6, 2),
      field(central, 28, 41, 2),
      changed(central, 30),
      central.slice(0, -1),
      large.slice(0, -1),
      new Uint8Array([...central, 0]),
      changed(large, 30),
      changed(central, 46),
      field(central, 57, 0),
      field(central, 57, 4097),
      field(central, 57, Number.MAX_SAFE_INTEGER + 1),
      changed(central, 65),
      field(large, 106, 42),
      field(large, 106, Number.MAX_SAFE_INTEGER - 10),
    ])
      expect(() => inspectPortableZipCentral(input)).toThrow();
    const utf8 = central.slice();
    utf8[46] = 0xff;
    expect(() => inspectPortableZipCentral(utf8)).toThrow();
  });
  it("requires matching local names, headers, sizes and signed CRC descriptors", () => {
    for (const at of [
      0, 4, 6, 8, 10, 12, 14, 18, 22, 26, 28, 37, 39, 30, 41, 49,
    ])
      expect(() =>
        inspectPortableZipLocal(changed(header, at), descriptor, entry),
      ).toThrow();
    for (const at of [0, 4, 8, 16])
      expect(() =>
        inspectPortableZipLocal(header, changed(descriptor, at), entry),
      ).toThrow();
    for (const patch of [
      { name: "../key.age" },
      { bytes: 0 },
      { bytes: 4097 },
      { offset: -1 },
      { offset: Number.MAX_SAFE_INTEGER },
      { crc32: 2 ** 32 },
      { time: 65536 },
      { date: 65536 },
      { extra: 1 },
    ])
      expect(() =>
        inspectPortableZipLocal(header, descriptor, { ...entry, ...patch }),
      ).toThrow();
  });
  it("writes ZIP64 counts and offsets beyond classic limits without truncation", () => {
    const directory = { entries: 65536, offset: 4294971392, bytes: 7_471_104 };
    const bytes = encodePortableZipEnd(directory),
      view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(98);
    expect(Array.from(bytes.slice(0, 16))).toEqual([
      80, 75, 6, 6, 44, 0, 0, 0, 0, 0, 0, 0, 45, 0, 45, 0,
    ]);
    expect(view.getBigUint64(24, true)).toBe(65536n);
    expect(view.getBigUint64(32, true)).toBe(65536n);
    expect(view.getBigUint64(40, true)).toBe(7471104n);
    expect(view.getBigUint64(48, true)).toBe(4294971392n);
    expect(view.getBigUint64(64, true)).toBe(4302442496n);
    expect(Array.from(bytes.slice(76))).toEqual([
      80, 75, 5, 6, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255,
      255, 255, 255, 0, 0,
    ]);
    expect(inspectPortableZipEnd(subview(bytes), 4302442594)).toEqual(
      directory,
    );
    fc.assert(
      fc.property(
        fc.record({
          entries: fc.integer({ min: 1, max: 1e12 }),
          offset: fc.integer({ min: 1, max: 1e12 }),
          bytes: fc.integer({ min: 1, max: 1e12 }),
        }),
        (value) => {
          expect(
            inspectPortableZipEnd(
              encodePortableZipEnd(value),
              value.offset + value.bytes + 98,
            ),
          ).toEqual(value);
        },
      ),
      { seed: 10505, numRuns: 100 },
    );
  });
  it("refuses unsafe arithmetic, disagreement, appended bytes and noncanonical end records", () => {
    const directory = { entries: 1, offset: 381, bytes: 73 },
      bytes = encodePortableZipEnd(directory),
      total = 552;
    expect(inspectPortableZipEnd(bytes, total)).toEqual(directory);
    for (const at of [
      0, 4, 8, 12, 14, 16, 20, 56, 60, 72, 76, 80, 82, 84, 86, 88, 92, 96, 32,
      64,
    ])
      expect(() => inspectPortableZipEnd(changed(bytes, at), total)).toThrow();
    expect(() => inspectPortableZipEnd(bytes, total + 1)).toThrow();
    for (const input of [
      bytes.slice(1),
      new Uint8Array(99),
      field(bytes, 24, 0),
      field(bytes, 40, 0),
      field(bytes, 48, 0),
      field(bytes, 24, Number.MAX_SAFE_INTEGER + 1),
      field(bytes, 48, Number.MAX_SAFE_INTEGER),
    ])
      expect(() => inspectPortableZipEnd(input, total)).toThrow();
    for (const patch of [
      { entries: 0 },
      { entries: 1.5 },
      { entries: Infinity },
      { offset: -1 },
      { offset: Number.MAX_SAFE_INTEGER },
      { bytes: Number.MAX_SAFE_INTEGER },
      { extra: 1 },
    ])
      expect(() => encodePortableZipEnd({ ...directory, ...patch })).toThrow();
  });
});
