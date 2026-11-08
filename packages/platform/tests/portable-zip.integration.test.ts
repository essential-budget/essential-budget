import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  Reader,
  ZipReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
} from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import {
  encodePortableZipEnd,
  inspectPortableZipCentral,
  inspectPortableZipLocal,
  rebasePortableZipCentral,
} from "@essential-budget/core/portable-zip";
import { platformError } from "@essential-budget/core/errors";
import { portableCipherMaxBytes } from "@essential-budget/core/portable-manifest";
import { writePortableZipEntry } from "../src/portable-zip.js";

const uuidName = "00000000-0000-4000-8000-000000000001.age";
function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    output.set(part, at);
    at += part.length;
  }
  return output;
}
async function prepare(name: string, bytes: Uint8Array, offset = 0) {
  const chunks: Uint8Array[] = [];
  const result = await writePortableZipEntry(
    { name, bytes, offset },
    async (chunk) => {
      chunks.push(chunk);
    },
    new AbortController().signal,
  );
  return { ...result, body: concat(chunks) };
}
async function read(archive: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(archive), {
    strictness: "strict",
    checkSignature: true,
    useWebWorkers: false,
  });
  try {
    const entries = await reader.getEntries(),
      output: { name: string; bytes: Uint8Array }[] = [];
    for (const entry of entries) {
      expect(entry.compressionMethod).toBe(0);
      expect(entry.encrypted).toBe(false);
      expect(entry.directory).toBe(false);
      if (entry.directory) throw new Error("Unexpected fixture directory");
      output.push({
        name: entry.filename,
        bytes: await entry.getData(new Uint8ArrayWriter(), {
          checkSignature: true,
        }),
      });
    }
    return output;
  } finally {
    await reader.close();
  }
}

describe("bounded per-entry stored ZIP composition", () => {
  it("streams independent entries into an interoperable strict archive", async () => {
    const inputs = [
      { name: "key.age", bytes: new Uint8Array(300).fill(17) },
      { name: uuidName, bytes: new Uint8Array(4096).fill(29) },
      { name: "manifest.age", bytes: new Uint8Array(512).fill(39) },
    ];
    const bodies: Uint8Array[] = [],
      records: Uint8Array[] = [];
    let offset = 0;
    for (const input of inputs) {
      const result = await prepare(input.name, input.bytes, offset);
      expect(result.localBytes).toBe(result.body.length);
      expect(result.central.length).toBeLessThanOrEqual(114);
      inspectPortableZipLocal(
        result.body.slice(0, 50 + input.name.length),
        result.body.slice(-24),
        result.entry,
      );
      bodies.push(result.body);
      records.push(result.central);
      offset += result.localBytes;
    }
    const directory = concat(records),
      archive = concat([
        ...bodies,
        directory,
        encodePortableZipEnd({
          entries: inputs.length,
          offset,
          bytes: directory.length,
        }),
      ]);
    expect(await read(archive)).toEqual(inputs);
    const owned = mkdtempSync(join(tmpdir(), "portable-zip-"));
    try {
      writeFileSync(join(owned, "synthetic.zip"), archive);
      expect(
        execFileSync("unzip", ["-t", "synthetic.zip"], {
          cwd: owned,
          encoding: "utf8",
        }),
      ).toContain("No errors detected");
    } finally {
      rmSync(owned, { recursive: true, force: true });
    }
    const corrupt = archive.slice();
    corrupt[60] = corrupt[60]! ^ 1;
    await expect(read(corrupt)).rejects.toThrow();
    const badHeader = archive.slice();
    badHeader[6] = badHeader[6]! ^ 1;
    await expect(read(badHeader)).rejects.toThrow();
  });
  it("encodes a large global offset and checks a bounded rebased view without accepting prepended data", async () => {
    const offset = 2 ** 32 + 4096,
      original = new Uint8Array(4096).fill(29),
      part = await prepare(uuidName, original, offset);
    expect(inspectPortableZipCentral(part.central).offset).toBe(offset);
    const central = rebasePortableZipCentral(part.central);
    const local = concat([
      part.body,
      central,
      encodePortableZipEnd({
        entries: 1,
        offset: part.localBytes,
        bytes: central.length,
      }),
    ]);
    expect(await read(local)).toEqual([{ name: uuidName, bytes: original }]);
    const tail = concat([
      part.central,
      encodePortableZipEnd({
        entries: 1,
        offset: offset + part.localBytes,
        bytes: part.central.length,
      }),
    ]);
    let largestRead = 0;
    class PrependedFixture extends Reader<undefined> {
      constructor() {
        super(undefined);
        this.size = offset + part.localBytes + tail.length;
      }
      override async readUint8Array(start: number, length: number) {
        largestRead = Math.max(largestRead, length);
        expect(length).toBeLessThanOrEqual(65557);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(start + length).toBeLessThanOrEqual(this.size);
        const output = new Uint8Array(length);
        for (const [at, bytes] of [
          [offset, part.body],
          [offset + part.localBytes, tail],
        ] as const) {
          const first = Math.max(at, start),
            last = Math.min(at + bytes.length, start + length);
          if (last > first)
            output.set(bytes.subarray(first - at, last - at), first - start);
        }
        return output;
      }
    }
    const reader = new ZipReader(new PrependedFixture(), {
      strictness: "strict",
      checkSignature: true,
      useWebWorkers: false,
    });
    try {
      await expect(reader.getEntries()).rejects.toThrow("Ambiguous archive");
    } finally {
      await reader.close();
    }
    expect(largestRead).toBeGreaterThan(0);
  });
  it("snapshots caller bytes and supports the bounded part maximum", async () => {
    const bytes = new Uint8Array(portableCipherMaxBytes).fill(37),
      saved = bytes.slice(),
      chunks: Uint8Array[] = [];
    const result = await writePortableZipEntry(
      { name: uuidName, bytes, offset: 0 },
      async (chunk) => {
        bytes.fill(0);
        chunks.push(chunk);
      },
      new AbortController().signal,
    );
    const archive = concat([
      ...chunks,
      result.central,
      encodePortableZipEnd({
        entries: 1,
        offset: result.localBytes,
        bytes: result.central.length,
      }),
    ]);
    const recovered = await read(archive);
    expect(recovered.length).toBe(1);
    expect(recovered[0]!.name).toBe(uuidName);
    expect(recovered[0]!.bytes.length).toBe(saved.length);
    expect(createHash("sha256").update(recovered[0]!.bytes).digest("hex")).toBe(
      createHash("sha256").update(saved).digest("hex"),
    );
  });
  it("rejects invalid or already-cancelled input before emitting any bytes", async () => {
    let calls = 0;
    const emit = async () => {
        calls++;
      },
      controller = new AbortController();
    for (const input of [
      null,
      { name: "../key.age", bytes: new Uint8Array(300), offset: 0 },
      { name: "key.age", bytes: new Uint8Array(4097), offset: 0 },
      {
        name: "key.age",
        bytes: new Uint8Array(1),
        offset: Number.MAX_SAFE_INTEGER,
      },
    ])
      await expect(
        writePortableZipEntry(input, emit, controller.signal),
      ).rejects.toMatchObject({ code: "invalid_input" });
    controller.abort();
    await expect(
      writePortableZipEntry(
        { name: "key.age", bytes: new Uint8Array(300), offset: 0 },
        emit,
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(calls).toBe(0);
  });
  it("fails closed on sink errors without returning a successful directory record", async () => {
    for (const [error, code] of [
      [new Error("synthetic IO failure"), "recovery_failed"],
      [new RangeError("synthetic memory failure"), "recovery_memory"],
      [platformError("recovery_storage"), "recovery_storage"],
      [platformError("retry_later"), "retry_later"],
      [platformError("cancelled"), "cancelled"],
    ] as const) {
      let calls = 0;
      await expect(
        writePortableZipEntry(
          { name: "key.age", bytes: new Uint8Array(300), offset: 0 },
          async () => {
            calls++;
            throw error;
          },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code });
      expect(calls).toBe(1);
    }
  });
  it("interrupts a stalled sink and prevents later output after cancellation", async () => {
    const controller = new AbortController();
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const pending = writePortableZipEntry(
      { name: "key.age", bytes: new Uint8Array(300), offset: 0 },
      async () => {
        calls++;
        enter();
        await gate;
      },
      controller.signal,
    );
    await entered;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    release();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
  });
});
