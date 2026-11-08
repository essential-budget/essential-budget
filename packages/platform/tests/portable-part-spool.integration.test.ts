import { z } from "zod";
import { platformError } from "@essential-budget/core/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortablePartSpool } from "../src/portable-part-spool.js";
import type { PortableZipRange } from "@essential-budget/core/portable-zip-read";
import { encodePartSpoolBatch } from "@essential-budget/core/portable-part-spool";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const part = {
  kind: "data",
  id,
  entity: "user-settings",
  offset: 0,
  rows: 1,
  plaintextBytes: 2,
  plaintextSha256: "a".repeat(64),
  ciphertextBytes: 202,
  ciphertextSha256: "b".repeat(64),
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  let file = new Uint8Array(0);
  const owner = new AbortController();
  const read = vi.fn(
    async (
      range: Readonly<PortableZipRange>,
      signal: AbortSignal,
    ): Promise<unknown> => {
      signal.throwIfAborted();
      return file.slice(range.offset, range.offset + range.length);
    },
  );
  const append = vi.fn(
    async (bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) => {
      signal.throwIfAborted();
      const next = new Uint8Array(file.byteLength + bytes.byteLength);
      next.set(file);
      next.set(bytes, file.byteLength);
      file = next;
    },
  );
  const seal = vi.fn(async (signal: AbortSignal) => {
    signal.throwIfAborted();
    return { byteLength: file.byteLength, read };
  });
  return {
    owner,
    read,
    append,
    seal,
    create: () =>
      createPortablePartSpool({
        generationId: id,
        storage: { append, seal },
        signal: owner.signal,
      }),
    get bytes() {
      return file.slice();
    },
    set bytes(value: Uint8Array<ArrayBuffer>) {
      file = value;
    },
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("ephemeral authenticated portable part spool", () => {
  it("preserves a native storage failure that invalidates its owner before rejecting", async () => {
    const h = fixture(),
      spool = await h.create();
    h.append.mockImplementationOnce(async () => {
      h.owner.abort();
      throw platformError("recovery_storage");
    });
    await expect(spool.append([part])).rejects.toMatchObject({
      code: "recovery_storage",
    });
    expect(spool.signal.aborted).toBe(true);
  });
  it("preserves native seal and read failures after owner invalidation", async () => {
    for (const operation of ["seal", "read"]) {
      const h = fixture(),
        spool = await h.create();
      await spool.append([part]);
      const reject = async () => {
        h.owner.abort();
        throw platformError("recovery_storage");
      };
      if (operation === "seal") {
        h.seal.mockImplementationOnce(reject);
        await expect(spool.seal()).rejects.toMatchObject({
          code: "recovery_storage",
        });
      } else {
        await spool.seal();
        h.read.mockImplementationOnce(reject);
        await expect(spool.next()).rejects.toMatchObject({
          code: "recovery_storage",
        });
      }
      expect(spool.signal.aborted).toBe(true);
    }
  });
  it("refuses storage success after caller cancellation and bounds a port ignoring cancellation", async () => {
    for (const settle of [true, false]) {
      const h = fixture(),
        spool = await h.create(),
        pending = deferred<void>(),
        caller = new AbortController();
      vi.useFakeTimers();
      vi.spyOn(crypto.subtle, "encrypt").mockResolvedValueOnce(
        new ArrayBuffer(200),
      );
      h.append.mockImplementationOnce(() => pending.promise);
      const checked = expect(
        spool.append([part], caller.signal),
      ).rejects.toMatchObject({ code: "cancelled" });
      await vi.advanceTimersByTimeAsync(0);
      expect(h.append).toHaveBeenCalledTimes(1);
      caller.abort();
      expect(h.append.mock.calls[0]![1].aborted).toBe(true);
      if (settle) pending.resolve();
      else await vi.advanceTimersByTimeAsync(10000);
      await checked;
      expect(spool.signal.aborted).toBe(true);
      expect(h.append.mock.calls[0]![0].every((byte) => byte === 0)).toBe(true);
      await expect(spool.seal()).rejects.toMatchObject({ code: "cancelled" });
      expect(vi.getTimerCount()).toBe(0);
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
  it("writes only ciphertext and recovers bounded batches in reverse with a nonextractable key", async () => {
    const generated = vi.spyOn(crypto.subtle, "generateKey"),
      encrypt = vi.spyOn(crypto.subtle, "encrypt"),
      decrypt = vi.spyOn(crypto.subtle, "decrypt");
    const h = fixture(),
      spool = await h.create();
    const first = Array.from({ length: 256 }, () => ({ ...part }));
    const writing = spool.append(first);
    first[0]!.id = other;
    await writing;
    await spool.append([{ ...part, id: other }]);
    expect(new TextDecoder().decode(h.bytes)).not.toContain("user-settings");
    expect(new TextDecoder().decode(h.bytes)).not.toContain(id);
    expect(generated).toHaveBeenCalledWith(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const key = await generated.mock.results[0]!.value;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toBeDefined();
    expect(await spool.seal()).toBe(2);
    expect(await spool.next()).toEqual({
      generationId: id,
      position: 2,
      parts: [{ ...part, id: other }],
    });
    const recovered = await spool.next();
    expect(recovered?.position).toBe(1);
    expect(recovered?.parts).toHaveLength(256);
    expect(recovered?.parts[0]!.id).toBe(id);
    expect(await spool.next()).toBeNull();
    for (const call of encrypt.mock.calls) {
      const plain = call[2];
      expect(plain).toBeInstanceOf(Uint8Array);
      expect(
        new Uint8Array(plain as Uint8Array).every((byte) => byte === 0),
      ).toBe(true);
    }
    for (const result of decrypt.mock.results)
      expect(
        new Uint8Array(await result.value).every((byte) => byte === 0),
      ).toBe(true);
    const parameters = z.strictObject({
      name: z.literal("AES-GCM"),
      iv: z.instanceof(Uint8Array),
      additionalData: z.instanceof(Uint8Array),
      tagLength: z.literal(128),
    });
    const nonce0 = parameters.parse(encrypt.mock.calls[0]![0]),
      nonce1 = parameters.parse(encrypt.mock.calls[1]![0]);
    expect(nonce0.iv).not.toEqual(nonce1.iv);
    expect(nonce0.additionalData).not.toEqual(nonce1.additionalData);
    expect(nonce0.tagLength).toBe(128);
    expect(h.read.mock.calls.every(([range]) => range.length <= 4194320)).toBe(
      true,
    );
    spool.dispose();
    spool.dispose();
    expect(spool.signal.aborted).toBe(true);
  });
  it("supports an empty temporary spool without inventing a batch", async () => {
    const h = fixture(),
      spool = await h.create();
    expect(await spool.seal()).toBe(0);
    expect(await spool.next()).toBeNull();
    expect(h.read).not.toHaveBeenCalled();
    spool.dispose();
  });
  it("rejects modified authenticated bytes and closes the failed reader", async () => {
    const h = fixture(),
      spool = await h.create();
    await spool.append([part]);
    await spool.seal();
    const bytes = h.bytes;
    bytes[0] = bytes[0]! ^ 1;
    h.bytes = bytes;
    await expect(spool.next()).rejects.toMatchObject({
      code: "recovery_invalid",
    });
    expect(spool.signal.aborted).toBe(true);
    await expect(spool.next()).rejects.toMatchObject({ code: "cancelled" });
  });
  it("rejects reordered or duplicated complete records even when framing is valid", async () => {
    for (const mutation of ["reverse", "duplicate"]) {
      const h = fixture(),
        spool = await h.create();
      await spool.append([part]);
      const boundary = h.bytes.byteLength;
      await spool.append([part]);
      await spool.seal();
      const file = h.bytes,
        first = file.slice(0, boundary),
        second = file.slice(boundary),
        changed = new Uint8Array(file.byteLength);
      expect(first.byteLength).toBe(second.byteLength);
      changed.set(mutation === "reverse" ? second : first);
      changed.set(first, boundary);
      h.bytes = changed;
      await expect(spool.next()).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    }
  });
  it("rejects forged lengths before large reads and refuses incomplete source bytes", async () => {
    for (const mutation of ["length", "short", "shared", "type"]) {
      const h = fixture(),
        spool = await h.create();
      await spool.append([part]);
      await spool.seal();
      if (mutation === "length") {
        const bytes = h.bytes;
        bytes.fill(255, bytes.length - 4);
        h.bytes = bytes;
      } else if (mutation === "short")
        h.read.mockResolvedValueOnce(new Uint8Array(3));
      else if (mutation === "shared")
        h.read.mockResolvedValueOnce(new Uint8Array(new SharedArrayBuffer(4)));
      else h.read.mockResolvedValueOnce("synthetic");
      await expect(spool.next()).rejects.toMatchObject({
        code: "recovery_invalid",
      });
      expect(h.read).toHaveBeenCalledTimes(1);
      expect(h.read.mock.calls[0]![0].length).toBe(4);
    }
  });
  it("refuses untracked or truncated storage on seal", async () => {
    for (const change of [-1, 1]) {
      const h = fixture(),
        spool = await h.create();
      await spool.append([part]);
      h.seal.mockResolvedValueOnce({
        byteLength: h.bytes.byteLength + change,
        read: h.read,
      });
      await expect(spool.seal()).rejects.toMatchObject({
        code: "recovery_invalid",
      });
      expect(h.read).not.toHaveBeenCalled();
    }
  });
  it("clears encoded plaintext after encryption failure and prevents nonce reuse", async () => {
    const h = fixture(),
      spool = await h.create(),
      encrypt = vi
        .spyOn(crypto.subtle, "encrypt")
        .mockRejectedValueOnce(new Error("Synthetic failure"));
    await expect(spool.append([part])).rejects.toMatchObject({
      code: "recovery_invalid",
    });
    const bytes = encrypt.mock.calls[0]![2] as Uint8Array;
    expect(bytes.every((byte) => byte === 0)).toBe(true);
    expect(h.append).not.toHaveBeenCalled();
    await expect(spool.append([part])).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("clears a late decrypted buffer after cancellation without delivering metadata", async () => {
    const h = fixture(),
      spool = await h.create();
    await spool.append([part]);
    await spool.seal();
    const late = deferred<ArrayBuffer>(),
      decrypt = vi
        .spyOn(crypto.subtle, "decrypt")
        .mockReturnValueOnce(late.promise);
    const checked = expect(spool.next()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect.poll(() => decrypt.mock.calls.length).toBe(1);
    h.owner.abort();
    await checked;
    const plaintext = encodePartSpoolBatch({
      generationId: id,
      position: 1,
      parts: [part],
    });
    late.resolve(plaintext.buffer);
    await expect.poll(() => plaintext.every((byte) => byte === 0)).toBe(true);
  });
  it("serializes writes and retains the active operation when another caller is refused", async () => {
    const h = fixture(),
      spool = await h.create(),
      pending = deferred<void>();
    const original = h.append.getMockImplementation()!;
    h.append.mockImplementationOnce(async (bytes, signal) => {
      await original(bytes, signal);
      await pending.promise;
    });
    const writing = spool.append([part]);
    await expect.poll(() => h.append.mock.calls.length).toBe(1);
    await expect(spool.append([part])).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(spool.signal.aborted).toBe(false);
    pending.resolve();
    await writing;
    expect(await spool.seal()).toBe(1);
    expect((await spool.next())?.parts).toEqual([part]);
    spool.dispose();
  });
  it("bounds stalled writes and clears all temporary buffers and operation timers", async () => {
    const h = fixture(),
      spool = await h.create();
    vi.useFakeTimers();
    const encrypt = vi
      .spyOn(crypto.subtle, "encrypt")
      .mockResolvedValueOnce(new ArrayBuffer(200));
    h.append.mockImplementationOnce(() => new Promise(() => {}));
    const checked = expect(spool.append([part])).rejects.toMatchObject({
      code: "retry_later",
    });
    await vi.advanceTimersByTimeAsync(10000);
    await checked;
    expect(h.append).toHaveBeenCalledTimes(1);
    expect(h.append.mock.calls[0]![1].aborted).toBe(true);
    expect(h.append.mock.calls[0]![0].every((byte) => byte === 0)).toBe(true);
    expect(
      (encrypt.mock.calls[0]![2] as Uint8Array).every((byte) => byte === 0),
    ).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects invalid identity, pre-cancellation, invalid batches and incorrect lifecycle ordering", async () => {
    const h = fixture();
    await expect(
      createPortablePartSpool({
        generationId: "bad",
        storage: h,
        signal: h.owner.signal,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    h.owner.abort();
    await expect(h.create()).rejects.toMatchObject({ code: "cancelled" });
    for (const operation of ["read", "batch", "sealed"]) {
      const current = fixture(),
        spool = await current.create();
      if (operation === "read")
        await expect(spool.next()).rejects.toMatchObject({
          code: "file_in_use",
        });
      else if (operation === "batch")
        await expect(spool.append([])).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      else {
        await spool.seal();
        await expect(spool.append([part])).rejects.toMatchObject({
          code: "file_in_use",
        });
      }
      expect(spool.signal.aborted).toBe(true);
    }
  });
});
