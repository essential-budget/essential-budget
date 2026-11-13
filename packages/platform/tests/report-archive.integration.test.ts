import { createHash } from "node:crypto";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { Decrypter } from "age-encryption";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import {
  decodeRecoveryIdentity,
  type RecoveryKeyMaterial,
} from "@essential-budget/core/recovery-keys";
import { decodeReportManifest } from "@essential-budget/core/report-archive";
import { platformError } from "@essential-budget/core/errors";
import { encryptReportDocument } from "../src/report-encryption.js";
import { writeReportArchive } from "../src/report-archive-write.js";
import { verifyReportArchive } from "../src/report-archive-read.js";
import type { PortableZipSource } from "../src/portable-zip-read.js";
import {
  prepareExportFixtureKey,
  exportFixturePassphrase,
} from "../probes/portable-export-fixture.js";

const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
let key: RecoveryKeyMaterial, decrypt: Decrypter;
beforeAll(async () => {
  key = await prepareExportFixtureKey();
  const unlock = new Decrypter();
  unlock.addPassphrase(exportFixturePassphrase);
  decrypt = new Decrypter();
  decrypt.addIdentity(
    (
      await unlock.decrypt(
        decodeRecoveryIdentity(key.encryptedIdentity),
        "text",
      )
    ).trim(),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function source(bytes: Uint8Array<ArrayBuffer>) {
  return {
    byteLength: bytes.byteLength,
    read: vi.fn(
      async (
        range: { offset: number; length: number },
        signal: AbortSignal,
      ) => {
        if (signal.aborted) throw platformError("cancelled");
        return bytes.slice(range.offset, range.offset + range.length);
      },
    ),
  };
}
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function document(size = 65537) {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const receipt = await encryptReportDocument({
    recipient: key.recipient,
    signal: new AbortController().signal,
    async read() {
      if (offset === size) return null;
      const bytes = Uint8Array.from(
        { length: Math.min(65536, size - offset) },
        (_, index) => (offset + index) % 251,
      );
      offset += bytes.length;
      return bytes;
    },
    async emit(bytes) {
      chunks.push(bytes.slice());
    },
  });
  const bytes = new Uint8Array(Buffer.concat(chunks));
  return {
    bytes,
    source: source(bytes),
    facts: { kind: "csv", title: 'Synthetic café "budget"', ...receipt },
  };
}
async function archive(size = 65537) {
  const prepared = await document(size);
  const chunks: Uint8Array[] = [],
    loans: Uint8Array[] = [];
  const receipt = await writeReportArchive({
    key,
    createdAt: "2026-01-01T12:00:00.000Z",
    document: prepared.facts,
    source: prepared.source,
    signal: new AbortController().signal,
    async emit(bytes) {
      loans.push(bytes);
      chunks.push(bytes.slice());
    },
  });
  const bytes = new Uint8Array(Buffer.concat(chunks));
  return { prepared, receipt, bytes, source: source(bytes), loans };
}
describe("protected report ZIP packaging and complete readback", () => {
  it.each([1, 65536, 65537, 4194305, 16777217])(
    "streams and verifies a %s-byte document with standard ZIP and age",
    async (size) => {
      const result = await archive(size);
      await verifyReportArchive({
        source: result.source,
        receipt: result.receipt,
        signal: new AbortController().signal,
      });
      expect(result.receipt.bytes).toBe(result.bytes.length);
      expect(result.receipt.sha256).toBe(hash(result.bytes));
      expect(
        Math.max(...result.loans.map((value) => value.length)),
      ).toBeLessThanOrEqual(65536);
      expect(
        result.loans.every((value) => value.every((byte) => byte === 0)),
      ).toBe(true);
      for (const read of [result.source.read, result.prepared.source.read])
        expect(read.mock.calls.every(([range]) => range.length <= 65536)).toBe(
          true,
        );
      const reader = new ZipReader(new Uint8ArrayReader(result.bytes), {
        useWebWorkers: false,
        checkSignature: true,
      });
      try {
        const entries = (await reader.getEntries()).map((entry) => {
          if (entry.directory)
            throw new Error("Synthetic archive has a directory");
          return entry;
        });
        expect(entries.map((entry) => entry.filename)).toEqual([
          "key.age",
          "manifest.age",
          "document.age",
        ]);
        const identity = await entries[0]!.getData(new Uint8ArrayWriter());
        expect(identity).toEqual(decodeRecoveryIdentity(key.encryptedIdentity));
        const manifest = decodeReportManifest(
          await decrypt.decrypt(
            await entries[1]!.getData(new Uint8ArrayWriter()),
          ),
        );
        expect(manifest.document).toEqual(result.prepared.facts);
        expect(manifest.key.identitySha256).toBe(hash(identity));
        const ciphertext = await entries[2]!.getData(new Uint8ArrayWriter());
        expect(hash(ciphertext)).toBe(result.receipt.document.sha256);
        const recovered = await decrypt.decrypt(ciphertext);
        expect(recovered.length).toBe(size);
        expect(hash(recovered)).toBe(manifest.document.plaintextSha256);
      } finally {
        await reader.close();
      }
    },
  );
  it("captures caller metadata before the first asynchronous read", async () => {
    const prepared = await document(1),
      owner = new AbortController();
    const entered = gate(),
      release = gate();
    const inputKey = { ...key },
      facts = { ...prepared.facts };
    const chunks: Uint8Array[] = [];
    const writing = writeReportArchive({
      key: inputKey,
      document: facts,
      createdAt: "2026-01-01T12:00:00.000Z",
      signal: owner.signal,
      source: {
        byteLength: prepared.bytes.length,
        async read(range, signal) {
          entered.resolve();
          await release.promise;
          return prepared.source.read(range, signal);
        },
      },
      async emit(bytes) {
        chunks.push(bytes.slice());
      },
    });
    await entered.promise;
    inputKey.recipient = "invalid";
    facts.title = "Late private title";
    facts.ciphertextSha256 = "0".repeat(64);
    release.resolve();
    const receipt = await writing;
    await verifyReportArchive({
      source: source(new Uint8Array(Buffer.concat(chunks))),
      receipt,
      signal: owner.signal,
    });
    expect(receipt.document.sha256).toBe(prepared.facts.ciphertextSha256);
  });
  it("refuses mismatched identity, document length and invalid metadata before emitting", async () => {
    const prepared = await document(1);
    for (const patch of [
      { key: { ...key, identitySha256: "0".repeat(64) } },
      { source: { ...prepared.source, byteLength: prepared.bytes.length - 1 } },
      { document: { ...prepared.facts, title: "" } },
      { document: { ...prepared.facts, plaintextBytes: 0 } },
    ]) {
      const emit = vi.fn(async () => {});
      await expect(
        writeReportArchive({
          key,
          document: prepared.facts,
          source: prepared.source,
          createdAt: "2026-01-01T12:00:00.000Z",
          signal: new AbortController().signal,
          emit,
          ...patch,
        }),
      ).rejects.toMatchObject({ code: "invalid_input" });
      expect(emit).not.toHaveBeenCalled();
    }
  });
  it("rejects changed encrypted source bytes without returning a receipt", async () => {
    const prepared = await document(1);
    prepared.bytes[prepared.bytes.length - 1] =
      prepared.bytes[prepared.bytes.length - 1]! ^ 1;
    const emit = vi.fn(async () => {});
    await expect(
      writeReportArchive({
        key,
        document: prepared.facts,
        source: prepared.source,
        createdAt: "2026-01-01T12:00:00.000Z",
        signal: new AbortController().signal,
        emit,
      }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    expect(emit).toHaveBeenCalled();
  });
  it("requires entry hashes and the complete file digest independently", async () => {
    const result = await archive(1);
    for (const patch of [
      { sha256: "0".repeat(64) },
      { key: { ...result.receipt.key, sha256: "0".repeat(64) } },
      { manifest: { ...result.receipt.manifest, sha256: "0".repeat(64) } },
      { document: { ...result.receipt.document, sha256: "0".repeat(64) } },
    ])
      await expect(
        verifyReportArchive({
          source: result.source,
          receipt: { ...result.receipt, ...patch },
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("checks CRC even when modified payload hashes have been rebound", async () => {
    const result = await archive(1),
      bytes = result.bytes.slice();
    const start = 57,
      end = start + result.receipt.key.bytes;
    bytes[end - 1] = bytes[end - 1]! ^ 1;
    const receipt = {
      ...result.receipt,
      sha256: hash(bytes),
      key: { ...result.receipt.key, sha256: hash(bytes.subarray(start, end)) },
    };
    await expect(
      verifyReportArchive({
        source: source(bytes),
        receipt,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("rejects altered framing and file sizes before document extraction", async () => {
    const result = await archive(1);
    for (const offset of [
      0,
      30,
      result.bytes.length - 98,
      result.bytes.length - 1,
    ]) {
      const bytes = result.bytes.slice();
      bytes[offset] = bytes[offset]! ^ 1;
      const readback = source(bytes);
      await expect(
        verifyReportArchive({
          source: readback,
          receipt: result.receipt,
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
      expect(readback.read.mock.calls.length).toBeLessThan(10);
    }
    await expect(
      verifyReportArchive({
        source: source(result.bytes.slice(0, -1)),
        receipt: result.receipt,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
  });
  it("preserves known storage errors and sanitizes private callback failures", async () => {
    const prepared = await document(1);
    for (const error of [
      new Error("Synthetic private source"),
      platformError("recovery_storage"),
    ]) {
      await expect(
        writeReportArchive({
          key,
          document: prepared.facts,
          createdAt: "2026-01-01T12:00:00.000Z",
          source: prepared.source,
          signal: new AbortController().signal,
          async emit() {
            throw error;
          },
        }),
      ).rejects.toEqual(
        platformError(
          error instanceof Error ? "recovery_failed" : "recovery_storage",
        ),
      );
    }
  });
  it.each(["read", "emit"] as const)(
    "cancels a held %s and clears acknowledged output loans",
    async (boundary) => {
      const prepared = await document(1),
        owner = new AbortController();
      const entered = gate(),
        release = gate();
      const signals: AbortSignal[] = [],
        loans: Uint8Array[] = [];
      const pending = writeReportArchive({
        key,
        document: prepared.facts,
        createdAt: "2026-01-01T12:00:00.000Z",
        signal: owner.signal,
        source: {
          byteLength: prepared.bytes.length,
          async read(range, signal) {
            signals.push(signal);
            if (boundary === "read") {
              entered.resolve();
              await release.promise;
            }
            return prepared.source.read(range, signal);
          },
        },
        async emit(bytes, signal) {
          signals.push(signal);
          loans.push(bytes);
          if (boundary === "emit") {
            entered.resolve();
            await release.promise;
          }
        },
      });
      const rejected = expect(pending).rejects.toMatchObject({
        code: "cancelled",
      });
      await entered.promise;
      owner.abort();
      await rejected;
      release.resolve();
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(loans.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
        true,
      );
    },
  );
  it("bounds a stalled readback and cancels its callback", async () => {
    const result = await archive(1),
      entered = gate(),
      release = gate();
    let heldSignal: AbortSignal | undefined;
    vi.useFakeTimers();
    const pending = verifyReportArchive({
      source: {
        byteLength: result.bytes.length,
        async read(range, signal) {
          heldSignal = signal;
          entered.resolve();
          await release.promise;
          return result.source.read(range, signal);
        },
      },
      receipt: result.receipt,
      signal: new AbortController().signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      code: "recovery_failed",
    });
    await entered.promise;
    await vi.advanceTimersByTimeAsync(10001);
    await rejected;
    release.resolve();
    expect(heldSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects invalid readback buffers and pre-canceled operations", async () => {
    const result = await archive(1);
    for (const value of [
      null,
      new Uint8Array(97),
      new Uint8Array(new SharedArrayBuffer(98)),
    ]) {
      const broken: PortableZipSource = {
        byteLength: result.bytes.length,
        async read() {
          return value;
        },
      };
      await expect(
        verifyReportArchive({
          source: broken,
          receipt: result.receipt,
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
    }
    const owner = new AbortController();
    owner.abort();
    await expect(
      verifyReportArchive({
        source: result.source,
        receipt: result.receipt,
        signal: owner.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    const emit = vi.fn(async () => {});
    await expect(
      writeReportArchive({
        key,
        document: result.prepared.facts,
        source: result.prepared.source,
        createdAt: "2026-01-01T12:00:00.000Z",
        signal: owner.signal,
        emit,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(emit).not.toHaveBeenCalled();
  });
});
