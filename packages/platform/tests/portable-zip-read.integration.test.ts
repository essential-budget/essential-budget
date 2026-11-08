import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { writePortableZipEntry } from "../src/portable-zip.js";
import {
  scanPortableZip,
  readPortableZipEntry,
  type PortableZipSource,
} from "../src/portable-zip-read.js";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { portableCipherMaxBytes } from "@essential-budget/core/portable-manifest";
import { platformError } from "@essential-budget/core/errors";
import type {
  PortableZipRange,
  PortableZipLocator,
} from "@essential-budget/core/portable-zip-read";
const opaque = "00000000-0000-4000-8000-000000000001.age";
const inputs = [
  { name: "key.age", bytes: new Uint8Array(300).fill(17) },
  { name: opaque, bytes: new Uint8Array(portableCipherMaxBytes).fill(29) },
  { name: "manifest.age", bytes: new Uint8Array(512).fill(39) },
];
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return bytes;
}
async function fixture(values: typeof inputs) {
  const bodies: Uint8Array[] = [],
    central: Uint8Array[] = [];
  let offset = 0;
  for (const value of values) {
    const result = await writePortableZipEntry(
      { ...value, offset },
      async (chunk) => {
        bodies.push(chunk);
      },
      new AbortController().signal,
    );
    offset += result.localBytes;
    central.push(result.central);
  }
  const directory = join(central),
    archive = join([
      ...bodies,
      directory,
      encodePortableZipEnd({
        entries: values.length,
        offset,
        bytes: directory.length,
      }),
    ]);
  return {
    archive,
    directoryOffset: offset,
    directoryBytes: directory.length,
    central,
  };
}
let valid: Awaited<ReturnType<typeof fixture>>;
beforeAll(async () => {
  valid = await fixture(inputs);
});
function source(
  bytes: Uint8Array,
  observe: (range: Readonly<PortableZipRange>) => void = () => {},
): PortableZipSource {
  return {
    byteLength: bytes.length,
    async read(range) {
      observe(range);
      return bytes.subarray(range.offset, range.offset + range.length);
    },
  };
}
function names() {
  const claimed = new Set<string>();
  return async (name: string) => {
    if (claimed.has(name)) return false;
    claimed.add(name);
    return true;
  };
}
async function drain(bytes: Uint8Array) {
  let count = 0;
  const entries = scanPortableZip({
    source: source(bytes),
    reserveName: names(),
    signal: new AbortController().signal,
  });
  while (!(await entries.next()).done) count++;
  return count;
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("bounded portable archive reading", () => {
  it("preserves classified source and reservation failures through bounded traversal", async () => {
    for (const code of [
      "recovery_storage",
      "recovery_memory",
      "retry_later",
    ] as const) {
      for (const reserveFailure of [false, true]) {
        const iterator = scanPortableZip({
          source: reserveFailure
            ? source(valid.archive)
            : {
                byteLength: valid.archive.length,
                read: async () => {
                  throw platformError(code);
                },
              },
          reserveName: async () => {
            throw platformError(code);
          },
          signal: new AbortController().signal,
        });
        await expect(iterator.next()).rejects.toEqual(platformError(code));
        await iterator.return();
      }
    }
  });
  it("recovers indexed entries in reverse order after a complete bounded structural scan", async () => {
    const locators: Readonly<PortableZipLocator>[] = [];
    const selected = source(valid.archive),
      signal = new AbortController().signal;
    for await (const item of scanPortableZip({
      source: selected,
      signal,
      reserveName: async (name, active, locator) => {
        expect(active).toBe(signal);
        expect(locator.name).toBe(name);
        expect(Object.isFrozen(locator)).toBe(true);
        locators.push(locator);
        return true;
      },
    }))
      expect(item.locator).toBe(locators.at(-1));
    expect(locators).toHaveLength(3);
    for (const locator of locators.reverse()) {
      const bytes = await readPortableZipEntry({
        source: selected,
        locator,
        signal,
      });
      const expected = inputs.find((value) => value.name === locator.name)!;
      expect(hash(bytes)).toBe(hash(expected.bytes));
      bytes.fill(0);
      expect(
        hash(await readPortableZipEntry({ source: selected, locator, signal })),
      ).toBe(hash(expected.bytes));
    }
  });
  it("refuses forged indexed locations, changed records and CRC-corrupt entry contents", async () => {
    const locator = {
        name: "key.age",
        centralOffset: valid.directoryOffset,
        centralBytes: valid.central[0]!.length,
      },
      signal = new AbortController().signal;
    for (const patch of [
      { centralOffset: 1 },
      { centralOffset: valid.archive.length - 1 },
      { centralOffset: Number.MAX_SAFE_INTEGER },
      {
        centralOffset: valid.directoryOffset + valid.central[0]!.length,
        name: "manifest.age",
        centralBytes: 78,
      },
      { name: "../key.age" },
    ])
      await expect(
        readPortableZipEntry({
          source: source(valid.archive),
          locator: { ...locator, ...patch },
          signal,
        }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
    const corrupt = valid.archive.slice();
    corrupt[57] = corrupt[57]! ^ 1;
    await expect(
      readPortableZipEntry({ source: source(corrupt), locator, signal }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("cancels an indexed read awaiting native bytes and ignores a late reply", async () => {
    const owner = new AbortController(),
      wait = deferred();
    const pending = readPortableZipEntry({
      source: { byteLength: valid.archive.length, read: () => wait.promise },
      locator: {
        name: "key.age",
        centralOffset: valid.directoryOffset,
        centralBytes: valid.central[0]!.length,
      },
      signal: owner.signal,
    });
    owner.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(valid.archive.slice(-98));
  });
  it("scans small records and independently extracts exact maximum-sized bytes", async () => {
    let extracting = false,
      maxStructural = 0,
      maxExtract = 0;
    const found: string[] = [];
    const iterable = scanPortableZip({
      source: source(valid.archive, (range) => {
        if (extracting) maxExtract = Math.max(maxExtract, range.length);
        else maxStructural = Math.max(maxStructural, range.length);
      }),
      reserveName: names(),
      signal: new AbortController().signal,
    });
    for await (const item of iterable) {
      found.push(item.entry.name);
      expect(Object.isFrozen(item.entry)).toBe(true);
      expect(Reflect.set(item.entry, "bytes", 1)).toBe(false);
      extracting = true;
      const bytes = await item.read();
      extracting = false;
      const expected = inputs.find((value) => value.name === item.entry.name)!;
      expect(bytes.length).toBe(expected.bytes.length);
      expect(hash(bytes)).toBe(hash(expected.bytes));
    }
    expect(found).toEqual(inputs.map((value) => value.name));
    expect(maxStructural).toBeLessThanOrEqual(114);
    expect(maxExtract).toBeLessThanOrEqual(portableCipherMaxBytes);
    expect(maxExtract).toBeGreaterThan(114);
  });
  it("walks a directory larger than one processing record without reading it wholesale", async () => {
    const values = Array.from({ length: 1024 }, (_, index) => ({
      name: `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}.age`,
      bytes: new Uint8Array([index % 256]),
    }));
    const made = await fixture(values);
    let count = 0,
      maximum = 0;
    for await (const item of scanPortableZip({
      source: source(made.archive, (range) => {
        maximum = Math.max(maximum, range.length);
      }),
      reserveName: names(),
      signal: new AbortController().signal,
    })) {
      expect(item.entry.name).toBe(values[count]!.name);
      count++;
    }
    expect(count).toBe(1024);
    expect(made.directoryBytes).toBeGreaterThan(65536);
    expect(maximum).toBe(106);
  });
  it("rejects gaps, overlapping physical entries, inconsistent counts and trailing bytes", async () => {
    const cases: Uint8Array[] = [];
    for (const [at, value] of [
      [valid.directoryOffset + 42, 1],
      [valid.directoryOffset + valid.central[0]!.length + 42, 0],
    ] as const) {
      const bytes = valid.archive.slice();
      new DataView(bytes.buffer).setUint32(at, value, true);
      cases.push(bytes);
    }
    for (const entries of [2, 4]) {
      const bytes = valid.archive.slice();
      bytes.set(
        encodePortableZipEnd({
          entries,
          offset: valid.directoryOffset,
          bytes: valid.directoryBytes,
        }),
        bytes.length - 98,
      );
      cases.push(bytes);
    }
    cases.push(join([valid.archive, new Uint8Array(1)]));
    for (const bytes of cases)
      await expect(drain(bytes)).rejects.toMatchObject({
        code: "recovery_invalid",
      });
  });
  it("rejects repeated canonical names through the owned atomic reservation boundary", async () => {
    const duplicate = await fixture([inputs[0]!, inputs[0]!]);
    await expect(drain(duplicate.archive)).rejects.toMatchObject({
      code: "recovery_invalid",
    });
  });
  it("checks local headers again at extraction and fails CRC on altered payloads", async () => {
    for (const at of [6, 60, valid.directoryOffset]) {
      const bytes = valid.archive.slice(),
        controller = new AbortController();
      const iterable = scanPortableZip({
        source: source(bytes),
        reserveName: names(),
        signal: controller.signal,
      });
      try {
        const first = await iterable.next();
        expect(first.done).toBe(false);
        if (first.done) throw new Error("Missing fixture entry");
        const changedAt = at === valid.directoryOffset ? 361 : at;
        bytes[changedAt] = bytes[changedAt]! ^ 1;
        await expect(first.value.read()).rejects.toMatchObject({
          code: "recovery_invalid",
        });
        bytes[changedAt] = bytes[changedAt]! ^ 1;
        expect(hash(await first.value.read())).toBe(hash(inputs[0]!.bytes));
      } finally {
        controller.abort();
        await iterable.return();
      }
    }
  });
  it("rejects short, nonowned and failed IO replies without leaking diagnostics", async () => {
    for (const reply of [
      undefined,
      new Uint8Array(97),
      new Uint8Array(99),
      new Uint8Array(new SharedArrayBuffer(98)),
    ]) {
      const iterable = scanPortableZip({
        source: {
          byteLength: valid.archive.length,
          async read() {
            return reply;
          },
        },
        reserveName: names(),
        signal: new AbortController().signal,
      });
      await expect(iterable.next()).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    }
    const io = scanPortableZip({
      source: {
        byteLength: valid.archive.length,
        async read() {
          throw new Error("synthetic private detail");
        },
      },
      reserveName: names(),
      signal: new AbortController().signal,
    });
    await expect(io.next()).rejects.toEqual({
      code: "recovery_failed",
      parameters: {},
      retryable: false,
    });
    const reservation = scanPortableZip({
      source: source(valid.archive),
      async reserveName() {
        throw new Error("synthetic staging failure");
      },
      signal: new AbortController().signal,
    });
    await expect(reservation.next()).rejects.toMatchObject({
      code: "recovery_failed",
    });
  });
  it("cancels stalled range reads and ignores their late replies", async () => {
    const controller = new AbortController(),
      gate = deferred();
    let calls = 0;
    const iterable = scanPortableZip({
      source: {
        byteLength: valid.archive.length,
        async read() {
          calls++;
          return gate.promise;
        },
      },
      reserveName: names(),
      signal: controller.signal,
    });
    const pending = iterable.next();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    gate.resolve(new Uint8Array(98));
    expect(calls).toBe(1);
  });
  it("cancels stalled reservation without yielding an entry", async () => {
    const controller = new AbortController(),
      gate = deferred(),
      entered = deferred();
    const iterable = scanPortableZip({
      source: source(valid.archive),
      async reserveName() {
        entered.resolve(null);
        return (await gate.promise) === true;
      },
      signal: controller.signal,
    });
    const pending = iterable.next();
    await entered.promise;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    gate.resolve(true);
  });
  it("admits only one extraction and cancels its stalled IO without retaining admission", async () => {
    const controller = new AbortController(),
      gate = deferred(),
      entered = deferred();
    let block = false;
    const iterable = scanPortableZip({
      source: {
        byteLength: valid.archive.length,
        async read(range) {
          if (block) {
            entered.resolve(null);
            return gate.promise;
          }
          return valid.archive.subarray(
            range.offset,
            range.offset + range.length,
          );
        },
      },
      reserveName: names(),
      signal: controller.signal,
    });
    const first = await iterable.next();
    if (first.done) throw new Error("Missing fixture entry");
    block = true;
    const pending = first.value.read();
    await entered.promise;
    await expect(first.value.read()).rejects.toMatchObject({
      code: "retry_later",
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    gate.resolve(new Uint8Array(0));
    await iterable.return();
    await expect(first.value.read()).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("stops reserving entries on early return and denies already-cancelled work", async () => {
    const controller = new AbortController();
    let count = 0;
    const iterable = scanPortableZip({
      source: source(valid.archive),
      async reserveName() {
        count++;
        return true;
      },
      signal: controller.signal,
    });
    await iterable.next();
    await iterable.return();
    expect(count).toBe(1);
    controller.abort();
    const stopped = scanPortableZip({
      source: source(valid.archive),
      reserveName: names(),
      signal: controller.signal,
    });
    await expect(stopped.next()).rejects.toMatchObject({ code: "cancelled" });
  });
});
