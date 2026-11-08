import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  archiveReceiptRecordBytes,
  encodeArchiveReceipt,
} from "@essential-budget/core/archive-receipt";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { platformError } from "@essential-budget/core/errors";
import { writePortableZipEntry } from "../src/portable-zip.js";
import { verifyPortableArchive } from "../src/portable-archive-verify.js";
import type { PortableZipSource } from "../src/portable-zip-read.js";
const values = [
  { name: "key.age", bytes: new Uint8Array([1, 2]) },
  {
    name: "00000000-0000-4000-8000-000000000001.age",
    bytes: new Uint8Array(1027).fill(31),
  },
  { name: "manifest.age", bytes: new Uint8Array([4, 5, 6]) },
];
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const signal = () => new AbortController().signal;
function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    output.set(part, at);
    at += part.length;
  }
  return output;
}
function source(bytes: Uint8Array): PortableZipSource {
  return {
    byteLength: bytes.length,
    async read(range) {
      return bytes.subarray(range.offset, range.offset + range.length);
    },
  };
}
function names() {
  const used = new Set<string>();
  return async (name: string) => {
    if (used.has(name)) return false;
    used.add(name);
    return true;
  };
}
let archive: Uint8Array<ArrayBuffer>, receipts: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  const parts: Uint8Array[] = [],
    directory: Uint8Array[] = [];
  let offset = 0;
  for (const value of values) {
    const result = await writePortableZipEntry(
      { ...value, offset },
      async (bytes) => {
        parts.push(bytes);
      },
      signal(),
    );
    directory.push(result.central);
    offset += result.localBytes;
  }
  const central = join(directory);
  archive = join([
    ...parts,
    central,
    encodePortableZipEnd({
      entries: values.length,
      offset,
      bytes: central.length,
    }),
  ]);
  receipts = join(
    values.map((value) =>
      encodeArchiveReceipt({
        name: value.name,
        bytes: value.bytes.length,
        sha256: hash(value.bytes),
      }),
    ),
  );
});
function input() {
  return {
    source: source(archive),
    receipts: source(receipts),
    entries: 3,
    reserveName: names(),
    signal: signal(),
  };
}
async function drain(options: Parameters<typeof verifyPortableArchive>[0]) {
  const result: string[] = [];
  for await (const part of verifyPortableArchive(options))
    result.push(part.entry.name);
  return result;
}
describe("intended archive receipt verification", () => {
  it("reads fixed receipt ranges and authenticates every recovered entry before yielding", async () => {
    let reads = 0,
      observed = 0;
    const options = input();
    options.receipts = {
      byteLength: receipts.length,
      async read(range) {
        expect(range).toEqual({
          offset: reads++ * archiveReceiptRecordBytes,
          length: archiveReceiptRecordBytes,
        });
        expect(Object.isFrozen(range)).toBe(true);
        return receipts.subarray(range.offset, range.offset + range.length);
      },
    };
    for await (const part of verifyPortableArchive(options)) {
      expect(part.entry.name).toBe(values[observed]!.name);
      expect(part.bytes).toEqual(values[observed++]!.bytes);
      part.bytes.fill(0);
    }
    expect(observed).toBe(3);
    expect(reads).toBe(3);
    expect(await drain(input())).toEqual(values.map((value) => value.name));
  });
  it("refuses content, name, byte count and canonical receipt mismatches", async () => {
    for (const replacement of [
      encodeArchiveReceipt({
        name: "manifest.age",
        bytes: 2,
        sha256: hash(values[0]!.bytes),
      }),
      encodeArchiveReceipt({
        name: "key.age",
        bytes: 3,
        sha256: hash(values[0]!.bytes),
      }),
      encodeArchiveReceipt({
        name: "key.age",
        bytes: 2,
        sha256: "0".repeat(64),
      }),
      new Uint8Array(81),
    ]) {
      const changed = new Uint8Array(receipts);
      changed.set(replacement);
      await expect(
        drain({ ...input(), receipts: source(changed) }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
    }
    for (const value of [
      null,
      new Uint8Array(80),
      new Uint8Array(new SharedArrayBuffer(81)),
    ])
      await expect(
        drain({
          ...input(),
          receipts: {
            byteLength: receipts.length,
            async read() {
              return value;
            },
          },
        }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("requires exact receipt size and count, including complete ZIP exhaustion", async () => {
    for (const entries of [0, -1, 1.5, Number.MAX_SAFE_INTEGER])
      await expect(drain({ ...input(), entries })).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    for (const bytes of [
      receipts.subarray(1),
      join([receipts, new Uint8Array(1)]),
    ])
      await expect(
        drain({ ...input(), receipts: source(bytes) }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
    await expect(
      drain({
        ...input(),
        entries: 2,
        receipts: source(receipts.subarray(0, 162)),
      }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    await expect(
      drain({
        ...input(),
        entries: 4,
        receipts: source(join([receipts, receipts.subarray(0, 81)])),
      }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    await expect(
      drain({ ...input(), reserveName: async () => false }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("cancels before work, between yields and during a pending receipt read", async () => {
    const owner = new AbortController();
    owner.abort();
    await expect(
      drain({ ...input(), signal: owner.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    const active = new AbortController();
    const iterator = verifyPortableArchive({
      ...input(),
      signal: active.signal,
    });
    expect((await iterator.next()).done).toBe(false);
    active.abort();
    await expect(iterator.next()).rejects.toMatchObject({ code: "cancelled" });
    const pending = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const result = drain({
      ...input(),
      signal: pending.signal,
      receipts: {
        byteLength: receipts.length,
        async read() {
          started();
          return new Promise(() => {});
        },
      },
    });
    const assertion = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    await ready;
    pending.abort();
    await assertion;
  });
  it("preserves classified storage failures and sanitizes other receipt failures", async () => {
    for (const [error, code] of [
      [platformError("retry_later"), "retry_later"],
      [platformError("recovery_storage"), "recovery_storage"],
      [new RangeError("private details"), "recovery_memory"],
      [new Error("private details"), "recovery_invalid"],
    ] as const) {
      await expect(
        drain({
          ...input(),
          receipts: {
            byteLength: receipts.length,
            read() {
              throw error;
            },
          },
        }),
      ).rejects.toEqual(platformError(code));
    }
  });
  it("does not read remaining entries after a provisional consumer returns early", async () => {
    let reserved = 0;
    const iterator = verifyPortableArchive({
      ...input(),
      reserveName: async () => {
        reserved++;
        return true;
      },
    });
    expect((await iterator.next()).done).toBe(false);
    expect((await iterator.return()).done).toBe(true);
    expect(reserved).toBe(1);
    expect((await iterator.next()).done).toBe(true);
  });
});
