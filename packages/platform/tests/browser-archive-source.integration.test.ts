import { afterEach, describe, expect, it, vi } from "vitest";
import {
  openBrowserArchiveSource,
  type ArchiveReadAccessHandle,
} from "../src/browser-archive-source.js";
const signal = () => new AbortController().signal;
function memory(bytes = new Uint8Array([120])) {
  const owned = new Uint8Array(bytes);
  return {
    getSize: vi.fn<ArchiveReadAccessHandle["getSize"]>(() => owned.length),
    read: vi.fn<ArchiveReadAccessHandle["read"]>((view, options) => {
      const source = owned.subarray(options.at, options.at + view.length);
      view.set(source);
      return source.length;
    }),
    close: vi.fn<ArchiveReadAccessHandle["close"]>(),
  };
}
function open(handle: ArchiveReadAccessHandle, lifetime = signal()) {
  return openBrowserArchiveSource(
    { createSyncAccessHandle: async () => handle },
    lifetime,
  );
}
function gate() {
  let resolve!: (value: number) => void;
  const promise = new Promise<number>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("exclusive native browser archive source", () => {
  it("retains its exclusive lease until disposal or owner invalidation", async () => {
    for (const cancelled of [false, true]) {
      const handle = memory(),
        owner = new AbortController();
      const source = await open(handle, owner.signal);
      expect(handle.close).not.toHaveBeenCalled();
      if (cancelled) owner.abort();
      expect(await source.dispose()).toBe("confirmed");
      expect(await source.dispose()).toBe("confirmed");
      expect(handle.close).toHaveBeenCalledOnce();
      await expect(
        source.read({ offset: 0, length: 1 }, signal()),
      ).rejects.toMatchObject({ code: "cancelled" });
    }
  });
  it("retries a failed synchronous close without reactivating its source", async () => {
    const handle = memory();
    handle.close.mockImplementationOnce(() => {
      throw new Error("synthetic close");
    });
    const source = await open(handle);
    expect(await source.dispose()).toBe("unconfirmed");
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(await source.dispose()).toBe("confirmed");
    expect(handle.close).toHaveBeenCalledTimes(2);
  });
  it("refuses unsafe native file sizes and closes the acquired lease", async () => {
    for (const size of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      const handle = memory();
      handle.getSize.mockReturnValue(size);
      await expect(open(handle)).rejects.toMatchObject({
        code: "recovery_failed",
      });
      expect(handle.close).toHaveBeenCalledOnce();
      expect(handle.read).not.toHaveBeenCalled();
    }
  });
  it("closes a lease when owner cancellation interrupts native size capture", async () => {
    const handle = memory(),
      owner = new AbortController(),
      wait = gate();
    handle.getSize.mockReturnValue(wait.promise);
    const pending = open(handle, owner.signal),
      rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(handle.getSize).toHaveBeenCalledOnce());
    owner.abort();
    await rejected;
    expect(handle.close).toHaveBeenCalledOnce();
    wait.resolve(1);
  });
  it("closes a late native lease after cancellation or acquisition timeout", async () => {
    vi.useFakeTimers();
    for (const timeout of [false, true]) {
      const handle = memory(),
        owner = new AbortController();
      let release!: (handle: ArchiveReadAccessHandle) => void;
      const pending = openBrowserArchiveSource(
        {
          createSyncAccessHandle: () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        },
        owner.signal,
      );
      const rejected = expect(pending).rejects.toMatchObject({
        code: timeout ? "retry_later" : "cancelled",
      });
      await vi.advanceTimersByTimeAsync(0);
      if (timeout) await vi.advanceTimersByTimeAsync(10000);
      else owner.abort();
      await rejected;
      release(handle);
      await vi.advanceTimersByTimeAsync(0);
      expect(handle.close).toHaveBeenCalledOnce();
      expect(handle.getSize).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("bounds a stalled close and preserves an honest retryable cleanup result", async () => {
    vi.useFakeTimers();
    const handle = memory();
    handle.close.mockImplementationOnce(() => new Promise<void>(() => {}));
    const source = await open(handle),
      disposing = source.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await disposing).toBe("unconfirmed");
    expect(await source.dispose()).toBe("confirmed");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("sanitizes failure while capturing native file size", async () => {
    for (const [error, code] of [
      [new RangeError("synthetic allocation"), "recovery_memory"],
      [new Error("synthetic private path"), "recovery_failed"],
    ] as const) {
      const handle = memory();
      handle.getSize.mockImplementation(() => {
        throw error;
      });
      await expect(open(handle)).rejects.toEqual({
        code,
        parameters: {},
        retryable: false,
      });
      expect(handle.close).toHaveBeenCalledOnce();
    }
  });
  it("reads exact ranges, owns returned bytes and never uses the failing Blob path", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]),
      handle = memory(bytes),
      source = await open(handle);
    const blob = vi
      .spyOn(Blob.prototype, "arrayBuffer")
      .mockRejectedValue(
        new DOMException("Synthetic native Blob failure", "NotReadableError"),
      );
    bytes.fill(9);
    expect(source.byteLength).toBe(4);
    expect(Object.isFrozen(source)).toBe(true);
    const first = await source.read({ offset: 1, length: 2 }, signal());
    expect(first).toEqual(new Uint8Array([2, 3]));
    expect(first).toBeInstanceOf(Uint8Array);
    if (!(first instanceof Uint8Array)) throw new Error("Missing owned bytes");
    first.fill(0);
    expect(await source.read({ offset: 1, length: 2 }, signal())).toEqual(
      new Uint8Array([2, 3]),
    );
    expect(await source.read({ offset: 4, length: 0 }, signal())).toEqual(
      new Uint8Array(),
    );
    expect(blob).not.toHaveBeenCalled();
    await source.dispose();
  });
  it("rejects unsafe or out-of-bounds ranges before native IO", async () => {
    const handle = memory(new Uint8Array(3)),
      source = await open(handle);
    for (const range of [
      { offset: -1, length: 1 },
      { offset: 0, length: 4 },
      { offset: Number.MAX_SAFE_INTEGER, length: 1 },
      { offset: 0, length: 4198727 },
    ])
      await expect(source.read(range, signal())).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(handle.read).not.toHaveBeenCalled();
    await source.dispose();
  });
  it("bounds each native read and accepts checked partial progress at large offsets", async () => {
    const handle = memory();
    handle.getSize.mockReturnValue(5_000_000_000);
    handle.read.mockImplementation((bytes, { at }) => {
      const count = Math.min(bytes.length, 100001);
      for (let n = 0; n < count; n++) bytes[n] = (at + n) % 251;
      return count;
    });
    const source = await open(handle),
      offset = 2 ** 32,
      length = 600000;
    const result = await source.read({ offset, length }, signal());
    expect(result).toBeInstanceOf(Uint8Array);
    if (!(result instanceof Uint8Array)) throw new Error("Missing owned bytes");
    expect(result.length).toBe(length);
    expect(result.every((byte, n) => byte === (offset + n) % 251)).toBe(true);
    expect(handle.read).toHaveBeenCalledTimes(6);
    expect(
      handle.read.mock.calls.every(([view]) => view.length <= 262144),
    ).toBe(true);
    await source.dispose();
  });
  it("shares bounded admission across concurrent reads and releases it after settlement", async () => {
    const wait = gate(),
      handle = memory();
    handle.read.mockImplementation((bytes) => {
      bytes.fill(120);
      return wait.promise;
    });
    const source = await open(handle),
      pending = Array.from({ length: 4 }, () =>
        source.read({ offset: 0, length: 1 }, signal()),
      );
    await settled();
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(handle.read).toHaveBeenCalledTimes(4);
    wait.resolve(1);
    await Promise.all(pending);
    expect(await source.read({ offset: 0, length: 1 }, signal())).toEqual(
      new Uint8Array([120]),
    );
    await source.dispose();
  });
  it("cancels a stalled read on owner invalidation and ignores a late reply", async () => {
    const wait = gate(),
      handle = memory(),
      owner = new AbortController();
    handle.read.mockReturnValue(wait.promise);
    const source = await open(handle, owner.signal),
      pending = source.read({ offset: 0, length: 1 }, signal());
    await settled();
    owner.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(1);
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(open(memory(), owner.signal)).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it("cancels one request while retaining the owner's usable source", async () => {
    const wait = gate(),
      handle = memory();
    handle.read.mockReturnValueOnce(wait.promise);
    const source = await open(handle),
      request = new AbortController(),
      pending = source.read({ offset: 0, length: 1 }, request.signal);
    await settled();
    request.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(1);
    expect(await source.read({ offset: 0, length: 1 }, signal())).toEqual(
      new Uint8Array([120]),
    );
    await source.dispose();
  });
  it("bounds a stalled read and clears timer/listener admission after timeout", async () => {
    vi.useFakeTimers();
    const wait = gate(),
      handle = memory();
    handle.read.mockReturnValue(wait.promise);
    const source = await open(handle),
      pending = source.read({ offset: 0, length: 1 }, signal()),
      result = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(10000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
    wait.resolve(1);
    await source.dispose();
  });
  it("enforces elapsed deadlines during synchronous partial progress before timers run", async () => {
    vi.useFakeTimers();
    const handle = memory(new Uint8Array([120, 120])),
      source = await open(handle);
    let elapsed = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    handle.read.mockImplementationOnce((bytes) => {
      bytes[0] = 120;
      elapsed = 10000;
      return 1;
    });
    await expect(
      source.read({ offset: 0, length: 2 }, signal()),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(handle.read).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(await source.read({ offset: 0, length: 2 }, signal())).toEqual(
      new Uint8Array([120, 120]),
    );
    await source.dispose();
  });
  it("sanitizes native failures and rejects zero or excessive counts without retaining admission", async () => {
    const handle = memory(),
      source = await open(handle);
    for (const [error, code] of [
      [new Error("synthetic private IO"), "recovery_failed"],
      [new RangeError("synthetic allocation"), "recovery_memory"],
    ] as const) {
      handle.read.mockRejectedValueOnce(error);
      await expect(
        source.read({ offset: 0, length: 1 }, signal()),
      ).rejects.toEqual({ code, parameters: {}, retryable: false });
    }
    for (const count of [0, 2, -1, 0.5]) {
      handle.read.mockReturnValueOnce(count);
      await expect(
        source.read({ offset: 0, length: 1 }, signal()),
      ).rejects.toMatchObject({ code: "recovery_failed" });
    }
    expect(await source.read({ offset: 0, length: 1 }, signal())).toEqual(
      new Uint8Array([120]),
    );
    await source.dispose();
  });
});
async function settled() {
  await Promise.resolve();
  await Promise.resolve();
}
