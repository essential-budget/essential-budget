import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as storagePolicy from "@essential-budget/core/archive-storage";
import {
  openBrowserArchiveAccess,
  type ArchiveFileAccessHandle,
} from "../src/browser-archive-access.js";
const signal = () => new AbortController().signal;
class MemoryHandle implements ArchiveFileAccessHandle {
  bytes = new Uint8Array(0);
  closed = false;
  writes: { at: number; requested: number; written: number }[] = [];
  flushes = 0;
  closes = 0;
  limit = Infinity;
  getSize() {
    if (this.closed) throw new Error("closed fixture");
    return this.bytes.length;
  }
  write(
    bytes: Uint8Array<ArrayBuffer>,
    { at }: { at: number },
  ): number | Promise<number> {
    if (this.closed || at !== this.bytes.length)
      throw new Error("invalid fixture append");
    const n = Math.min(this.limit, bytes.length),
      next = new Uint8Array(at + n);
    next.set(this.bytes);
    next.set(bytes.subarray(0, n), at);
    this.bytes = next;
    this.writes.push({ at, requested: bytes.length, written: n });
    return n;
  }
  flush() {
    if (this.closed) throw new Error("closed fixture");
    this.flushes++;
  }
  close(): void | Promise<void> {
    this.closes++;
    this.closed = true;
  }
}
function gate() {
  let resolve!: (n: number) => void;
  const promise = new Promise<number>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("owned browser archive access", () => {
  it("reports input-copy allocation failure before any file write", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal());
    vi.spyOn(
      storagePolicy,
      "captureArchiveStorageBytes",
    ).mockImplementationOnce(() => {
      throw new RangeError("synthetic allocation failure");
    });
    await expect(
      access.append(new Uint8Array([1]), signal()),
    ).rejects.toMatchObject({ code: "recovery_memory" });
    expect(handle.writes).toEqual([]);
    expect(handle.closed).toBe(true);
  });
  it("handles real positive partial progress and seals only after flush, size and close", async () => {
    const handle = new MemoryHandle();
    handle.limit = 3;
    const access = await openBrowserArchiveAccess(handle, signal()),
      bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(await access.append(bytes, signal())).toBe(10);
    expect(Array.from(handle.bytes)).toEqual(Array.from(bytes));
    expect(handle.writes.map((write) => write.at)).toEqual([0, 3, 6, 9]);
    expect(await access.seal(signal())).toBe(10);
    expect(handle.flushes).toBe(1);
    expect(handle.closes).toBe(1);
    expect(await access.dispose()).toBe("confirmed");
    expect(handle.closes).toBe(1);
    await expect(access.append(bytes, signal())).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("copies one input unit and bounds each native write", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      bytes = new Uint8Array(300000).fill(29),
      expected = hash(bytes);
    const pending = access.append(bytes, signal());
    bytes.fill(0);
    expect(await pending).toBe(300000);
    expect(hash(handle.bytes)).toBe(expected);
    expect(handle.writes.map((write) => write.requested)).toEqual([
      262144, 37856,
    ]);
    await access.dispose();
  });
  it("refuses an existing file without truncating it and closes the owned handle", async () => {
    const handle = new MemoryHandle();
    handle.bytes = new Uint8Array([7]);
    await expect(
      openBrowserArchiveAccess(handle, signal()),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    expect(Array.from(handle.bytes)).toEqual([7]);
    expect(handle.writes).toEqual([]);
    expect(handle.closes).toBe(1);
  });
  it("fails on zero progress, excessive counts and disagreement with actual file size", async () => {
    for (const mode of ["zero", "excess", "size"]) {
      const handle = new MemoryHandle(),
        access = await openBrowserArchiveAccess(handle, signal());
      if (mode === "zero") vi.spyOn(handle, "write").mockReturnValue(0);
      else if (mode === "excess") vi.spyOn(handle, "write").mockReturnValue(2);
      else vi.spyOn(handle, "getSize").mockReturnValue(0);
      await expect(
        access.append(new Uint8Array([1]), signal()),
      ).rejects.toMatchObject({ code: "recovery_failed" });
      expect(handle.closed).toBe(true);
      await expect(access.seal(signal())).rejects.toMatchObject({
        code: "cancelled",
      });
    }
  });
  it("does not seal after a failed flush or changed final size", async () => {
    for (const mode of ["flush", "size"]) {
      const handle = new MemoryHandle(),
        access = await openBrowserArchiveAccess(handle, signal());
      await access.append(new Uint8Array([1]), signal());
      if (mode === "flush")
        vi.spyOn(handle, "flush").mockImplementation(() => {
          throw new Error("synthetic flush failure");
        });
      else handle.bytes = new Uint8Array(2);
      await expect(access.seal(signal())).rejects.toMatchObject({
        code: "recovery_failed",
      });
      expect(handle.closed).toBe(true);
    }
  });
  it("invalidates and closes idle access when its owner ends", async () => {
    const owner = new AbortController(),
      handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, owner.signal);
    owner.abort();
    await vi.waitFor(() => expect(handle.closed).toBe(true));
    await expect(
      access.append(new Uint8Array([1]), signal()),
    ).rejects.toMatchObject({ code: "cancelled" });
    const already = new MemoryHandle();
    await expect(
      openBrowserArchiveAccess(already, owner.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(already.closed).toBe(true);
  });
  it("cancels an unconfirmed write and prevents late size reads or further writes", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      wait = gate(),
      request = new AbortController(),
      size = vi.spyOn(handle, "getSize");
    vi.spyOn(handle, "write").mockImplementation(() => wait.promise);
    const pending = access.append(new Uint8Array([1]), request.signal);
    request.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(1);
    await Promise.resolve();
    expect(size).not.toHaveBeenCalled();
    expect(handle.closed).toBe(true);
    expect(access.bytes).toBe(0);
  });
  it("retains exclusive admission until a pending append settles", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      wait = gate(),
      write = handle.write.bind(handle);
    vi.spyOn(handle, "write").mockImplementation((bytes, options) => {
      const n = write(bytes, options);
      return wait.promise.then(() => n);
    });
    const pending = access.append(new Uint8Array([1]), signal());
    await expect(access.seal(signal())).rejects.toMatchObject({
      code: "retry_later",
    });
    wait.resolve(1);
    expect(await pending).toBe(1);
    expect(await access.seal(signal())).toBe(1);
  });
  it("disposal aborts active work and remains idempotent", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      wait = gate();
    vi.spyOn(handle, "write").mockImplementation(() => wait.promise);
    const pending = access.append(new Uint8Array([1]), signal()),
      rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(await access.dispose()).toBe("confirmed");
    await rejected;
    wait.resolve(1);
    expect(await access.dispose()).toBe("confirmed");
    expect(handle.closes).toBe(1);
  });
  it("preserves uncertain cleanup and retries a synchronous close failure", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      close = handle.close.bind(handle);
    vi.spyOn(handle, "close")
      .mockImplementationOnce(() => {
        throw new Error("synthetic close failure");
      })
      .mockImplementation(close);
    expect(await access.dispose()).toBe("unconfirmed");
    expect(handle.closed).toBe(false);
    expect(await access.dispose()).toBe("confirmed");
    expect(handle.closed).toBe(true);
  });
  it("sanitizes memory and malformed input failures before accepting partial output", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal());
    vi.spyOn(handle, "write").mockImplementation(() => {
      throw new RangeError("synthetic allocation failure");
    });
    await expect(access.append(new Uint8Array([1]), signal())).rejects.toEqual({
      code: "recovery_memory",
      parameters: {},
      retryable: false,
    });
    expect(handle.closed).toBe(true);
    const invalid = new MemoryHandle(),
      other = await openBrowserArchiveAccess(invalid, signal());
    await expect(other.append("bytes", signal())).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(invalid.writes).toEqual([]);
    expect(invalid.closed).toBe(true);
  });
  it("bounds stalled IO without weakening its deadline", async () => {
    const handle = new MemoryHandle(),
      access = await openBrowserArchiveAccess(handle, signal()),
      wait = gate();
    vi.useFakeTimers();
    vi.spyOn(handle, "write").mockImplementation(() => wait.promise);
    const pending = access.append(new Uint8Array([1]), signal()),
      rejected = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(10000);
    await rejected;
    expect(handle.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    wait.resolve(1);
  });
});
