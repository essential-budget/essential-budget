import { createHash } from "node:crypto";
import { _SHA256 } from "@noble/hashes/sha2.js";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  Decrypter,
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { encryptReportDocument } from "../src/report-encryption.js";
import { platformError } from "@essential-budget/core/errors";

let identity: string, recipient: string;
beforeAll(async () => {
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const hash = (value: Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
const decrypt = async (value: Uint8Array, key = identity) => {
  const reader = new Decrypter();
  reader.addIdentity(key);
  return reader.decrypt(value);
};
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function encrypt(size: number, sourceChunk = 65536) {
  let offset = 0;
  const chunks: Uint8Array[] = [],
    sizes: number[] = [];
  const expected = createHash("sha256");
  const receipt = await encryptReportDocument({
    recipient,
    signal: new AbortController().signal,
    async read() {
      if (offset === size) return null;
      const value = Uint8Array.from(
        { length: Math.min(sourceChunk, size - offset) },
        (_, index) => (offset + index) % 251,
      );
      offset += value.byteLength;
      expected.update(value);
      return value;
    },
    async emit(value) {
      sizes.push(value.byteLength);
      chunks.push(value.slice());
    },
  });
  return {
    receipt,
    bytes: new Uint8Array(Buffer.concat(chunks)),
    sizes,
    digest: expected.digest("hex"),
  };
}

describe("provisional streaming report encryption", () => {
  it("destroys partial plaintext and ciphertext hash state after failure", async () => {
    const updates = vi.spyOn(_SHA256.prototype, "update");
    let ciphertextState: unknown;
    let reads = 0;
    await expect(
      encryptReportDocument({
        recipient,
        signal: new AbortController().signal,
        async read() {
          if (reads++ > 0) throw new Error("Synthetic source failure");
          return new Uint8Array(37).fill(9);
        },
        async emit() {
          ciphertextState = updates.mock.contexts.at(-1);
        },
      }),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    const plaintextIndex = updates.mock.calls.findIndex(
      ([bytes]) => bytes.byteLength === 37,
    );
    expect(plaintextIndex).toBeGreaterThanOrEqual(0);
    const plaintextState = updates.mock.contexts[plaintextIndex];
    expect(ciphertextState).toBeDefined();
    expect(plaintextState).not.toBe(ciphertextState);
    for (const value of [plaintextState, ciphertextState])
      expect(value).toMatchObject({
        destroyed: true,
        buffer: new Uint8Array(64),
      });
  });
  it("permits ongoing bounded progress beyond a single idle deadline", async () => {
    vi.useFakeTimers();
    const entered = [gate(), gate(), gate()];
    let reads = 0;
    const running = encryptReportDocument({
      recipient,
      signal: new AbortController().signal,
      async read() {
        const current = reads++;
        if (current === 3) return null;
        entered[current]!.resolve();
        await new Promise((resolve) => setTimeout(resolve, 6000));
        return new Uint8Array(65536);
      },
      async emit() {},
    });
    for (const checkpoint of entered) {
      await checkpoint.promise;
      await vi.advanceTimersByTimeAsync(6000);
    }
    expect((await running).plaintextBytes).toBe(3 * 65536);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects malformed cryptographic output and a premature end", async () => {
    for (const chunks of [
      [],
      [new Uint8Array(168)],
      [new Uint8Array(65553)],
      [new Uint8Array()],
      [new Uint8Array(new SharedArrayBuffer(1))],
    ]) {
      const stream = Object.assign(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
          },
        }),
        { size: (value: number) => value },
      );
      vi.spyOn(Encrypter.prototype, "encrypt").mockResolvedValueOnce(stream);
      await expect(
        encryptReportDocument({
          recipient,
          signal: new AbortController().signal,
          read: async () => new Uint8Array([1]),
          emit: async () => {},
        }),
      ).rejects.toEqual(platformError("recovery_failed"));
    }
  });
  it("cancels a late encryption stream after invalidation during key preparation", async () => {
    const owner = new AbortController(),
      release = gate(),
      cancelled = gate();
    const stream = Object.assign(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled.resolve();
        },
      }),
      { size: (value: number) => value },
    );
    const encrypt = vi
      .spyOn(Encrypter.prototype, "encrypt")
      .mockImplementationOnce(async () => {
        await release.promise;
        return stream;
      });
    const read = vi.fn(),
      emit = vi.fn();
    const running = encryptReportDocument({
      recipient,
      signal: owner.signal,
      read,
      emit,
    });
    const rejection = expect(running).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(encrypt).toHaveBeenCalledOnce();
    owner.abort();
    await rejection;
    release.resolve();
    await cancelled.promise;
    expect(read).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
  it("clears outstanding plaintext loans after a source failure", async () => {
    const write = vi.spyOn(WritableStreamDefaultWriter.prototype, "write");
    let reads = 0;
    await expect(
      encryptReportDocument({
        recipient,
        signal: new AbortController().signal,
        async read() {
          if (reads++ > 0) throw new Error("Synthetic source failure");
          return new Uint8Array([7, 8, 9]);
        },
        async emit() {},
      }),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    const owned = write.mock.calls
      .map(([value]) => value)
      .filter((value): value is Uint8Array => value instanceof Uint8Array);
    expect(owned.length).toBeGreaterThan(0);
    expect(owned.every((value) => value.every((byte) => byte === 0))).toBe(
      true,
    );
  });

  it.each([1, 65535, 65536, 65537, 4194305, 16777217])(
    "round-trips %s bytes through standard age with bounded writes",
    async (size) => {
      const result = await encrypt(size);
      expect(result.receipt.plaintextBytes).toBe(size);
      expect(result.receipt.ciphertextBytes).toBe(result.bytes.byteLength);
      expect(result.receipt.plaintextSha256).toBe(result.digest);
      expect(result.receipt.ciphertextSha256).toBe(hash(result.bytes));
      expect(Math.max(...result.sizes)).toBeLessThanOrEqual(65536);
      expect(hash(await decrypt(result.bytes))).toBe(result.digest);
    },
  );
  it("accepts partial input chunks and uses independent encryption randomness", async () => {
    const first = await encrypt(70001, 137),
      second = await encrypt(70001, 137);
    expect(first.receipt.plaintextBytes).toBe(second.receipt.plaintextBytes);
    expect(first.receipt.ciphertextBytes).toBe(second.receipt.ciphertextBytes);
    expect(first.receipt.plaintextSha256).toBe(second.receipt.plaintextSha256);
    expect(first.receipt.ciphertextSha256).not.toBe(
      second.receipt.ciphertextSha256,
    );
    expect(hash(first.bytes)).not.toBe(hash(second.bytes));
    expect(hash(await decrypt(first.bytes))).toBe(
      hash(await decrypt(second.bytes)),
    );
  });
  it("erases owned plaintext and acknowledged ciphertext without mutating caller bytes", async () => {
    const write = vi.spyOn(WritableStreamDefaultWriter.prototype, "write");
    const source = new Uint8Array([1, 2, 3]);
    let read = false;
    const output: Uint8Array[] = [],
      loans: Uint8Array[] = [];
    await encryptReportDocument({
      recipient,
      signal: new AbortController().signal,
      async read() {
        if (read) return null;
        read = true;
        return source;
      },
      async emit(value) {
        loans.push(value);
        output.push(value.slice());
      },
    });
    expect(source).toEqual(new Uint8Array([1, 2, 3]));
    const owned = write.mock.calls
      .map(([value]) => value)
      .filter((value): value is Uint8Array => value instanceof Uint8Array);
    expect(owned.length).toBeGreaterThan(0);
    expect(
      owned.every(
        (value) => value !== source && value.every((byte) => byte === 0),
      ),
    ).toBe(true);
    expect(loans.every((value) => value.every((byte) => byte === 0))).toBe(
      true,
    );
    expect(await decrypt(new Uint8Array(Buffer.concat(output)))).toEqual(
      source,
    );
  });
  it("requires final authentication and rejects tampering, truncation and a wrong identity", async () => {
    const { bytes } = await encrypt(65537);
    const changed = bytes.slice();
    changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
    await expect(decrypt(changed)).rejects.toBeDefined();
    await expect(decrypt(bytes.slice(0, -1))).rejects.toBeDefined();
    await expect(
      decrypt(bytes, await generateX25519Identity()),
    ).rejects.toBeDefined();
  });
  it("rejects invalid recipients and pre-cancellation before calling sources or sinks", async () => {
    const read = vi.fn(),
      emit = vi.fn();
    const owner = new AbortController();
    await expect(
      encryptReportDocument({
        recipient: "invalid",
        signal: owner.signal,
        read,
        emit,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    owner.abort();
    await expect(
      encryptReportDocument({ recipient, signal: owner.signal, read, emit }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(read).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
  it.each(
    [
      null,
      [],
      new Uint8Array(),
      new Uint8Array(65537),
      new Uint8Array(new SharedArrayBuffer(1)),
    ].map((value) => ({ value })),
  )(
    "rejects empty documents or invalid source units without claiming completion %s",
    async ({ value }) => {
      await expect(
        encryptReportDocument({
          recipient,
          signal: new AbortController().signal,
          read: async () => value,
          emit: async () => {},
        }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    },
  );
  it.each(["read", "emit"] as const)(
    "cancels a held %s and propagates invalidation to callbacks",
    async (boundary) => {
      const owner = new AbortController(),
        entered = gate(),
        release = gate();
      const signals: AbortSignal[] = [];
      let reads = 0;
      const running = encryptReportDocument({
        recipient,
        signal: owner.signal,
        async read(signal) {
          signals.push(signal);
          reads++;
          if (boundary === "read") {
            entered.resolve();
            await release.promise;
          }
          return reads === 1 ? new Uint8Array([1]) : null;
        },
        async emit(_bytes, signal) {
          signals.push(signal);
          if (boundary === "emit") {
            entered.resolve();
            await release.promise;
          }
        },
      });
      const rejection = expect(running).rejects.toMatchObject({
        code: "cancelled",
      });
      await entered.promise;
      owner.abort();
      await rejection;
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      release.resolve();
    },
  );
  it("bounds producer read-ahead while the sink holds its first write", async () => {
    const owner = new AbortController(),
      entered = gate(),
      release = gate();
    let reads = 0;
    const running = encryptReportDocument({
      recipient,
      signal: owner.signal,
      async read() {
        reads++;
        return new Uint8Array(65536);
      },
      async emit() {
        entered.resolve();
        await release.promise;
      },
    });
    const rejection = expect(running).rejects.toMatchObject({
      code: "cancelled",
    });
    await entered.promise;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reads).toBeLessThanOrEqual(4);
    owner.abort();
    await rejection;
    release.resolve();
  });
  it.each(["read", "emit"] as const)(
    "fails a stalled %s after its progress deadline",
    async (boundary) => {
      vi.useFakeTimers();
      const entered = gate(),
        release = gate();
      const running = encryptReportDocument({
        recipient,
        signal: new AbortController().signal,
        async read() {
          if (boundary === "read") {
            entered.resolve();
            await release.promise;
          }
          return new Uint8Array([1]);
        },
        async emit() {
          if (boundary === "emit") {
            entered.resolve();
            await release.promise;
          }
        },
      });
      const rejection = expect(running).rejects.toMatchObject({
        code: "recovery_failed",
      });
      await entered.promise;
      await vi.advanceTimersByTimeAsync(10001);
      await rejection;
      release.resolve();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each(["read", "emit"] as const)(
    "sanitizes private %s failures while preserving known storage errors",
    async (boundary) => {
      for (const [error, code] of [
        [new Error("Synthetic private detail"), "recovery_failed"],
        [new RangeError("Synthetic allocation detail"), "recovery_memory"],
        [platformError("recovery_storage"), "recovery_storage"],
      ] as const) {
        await expect(
          encryptReportDocument({
            recipient,
            signal: new AbortController().signal,
            async read() {
              if (boundary === "read") throw error;
              return new Uint8Array([1]);
            },
            async emit() {
              if (boundary === "emit") throw error;
            },
          }),
        ).rejects.toEqual(platformError(code));
      }
    },
  );
});
