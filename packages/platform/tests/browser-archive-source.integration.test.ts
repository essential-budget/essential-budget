import { afterEach, describe, expect, it, vi } from "vitest";
import { openBrowserArchiveSource } from "../src/browser-archive-source.js";
const signal = () => new AbortController().signal;
function createBrowserArchiveSource(value: unknown, lifetime: AbortSignal) {
  return openBrowserArchiveSource(
    {
      async createSyncAccessHandle() {
        return {
          getSize: () => (value instanceof Blob ? value.size : 0),
          close() {},
        };
      },
      async getFile() {
        return value;
      },
    },
    lifetime,
  );
}
function gate() {
  let resolve!: (value: ArrayBuffer) => void;
  const promise = new Promise<ArrayBuffer>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("immutable browser archive source", () => {
  it("retains its exclusive lease until disposal or owner invalidation", async () => {
    for (const cancelled of [false, true]) {
      const close = vi.fn(),
        owner = new AbortController();
      const source = await openBrowserArchiveSource(
        {
          async createSyncAccessHandle() {
            return { getSize: () => 1, close };
          },
          async getFile() {
            return new Blob(["x"]);
          },
        },
        owner.signal,
      );
      expect(close).not.toHaveBeenCalled();
      if (cancelled) owner.abort();
      expect(await source.dispose()).toBe("confirmed");
      expect(await source.dispose()).toBe("confirmed");
      expect(close).toHaveBeenCalledTimes(1);
      await expect(
        source.read({ offset: 0, length: 1 }, signal()),
      ).rejects.toMatchObject({ code: "cancelled" });
    }
  });
  it("retries a failed synchronous close without reactivating its source", async () => {
    const close = vi.fn().mockImplementationOnce(() => {
      throw new Error("synthetic close");
    });
    const source = await openBrowserArchiveSource(
      {
        async createSyncAccessHandle() {
          return { getSize: () => 1, close };
        },
        async getFile() {
          return new Blob(["x"]);
        },
      },
      signal(),
    );
    expect(await source.dispose()).toBe("unconfirmed");
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(await source.dispose()).toBe("confirmed");
    expect(close).toHaveBeenCalledTimes(2);
  });
  it("refuses a File whose length differs from the exclusively owned file", async () => {
    const close = vi.fn();
    await expect(
      openBrowserArchiveSource(
        {
          async createSyncAccessHandle() {
            return { getSize: () => 2, close };
          },
          async getFile() {
            return new Blob(["x"]);
          },
        },
        signal(),
      ),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    expect(close).toHaveBeenCalledOnce();
  });
  it("closes a lease when owner cancellation interrupts File capture", async () => {
    const close = vi.fn(),
      owner = new AbortController();
    let release!: (file: Blob) => void;
    const getFile = vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          release = resolve;
        }),
    );
    const pending = openBrowserArchiveSource(
      {
        async createSyncAccessHandle() {
          return { getSize: () => 1, close };
        },
        getFile,
      },
      owner.signal,
    );
    const rejected = expect(pending).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() => expect(getFile).toHaveBeenCalledOnce());
    owner.abort();
    await rejected;
    expect(close).toHaveBeenCalledOnce();
    release(new Blob(["x"]));
  });
  it("closes a late native lease after cancellation or acquisition timeout", async () => {
    vi.useFakeTimers();
    for (const timeout of [false, true]) {
      const close = vi.fn(),
        getFile = vi.fn(),
        owner = new AbortController();
      let release!: (handle: { getSize(): number; close(): void }) => void;
      const pending = openBrowserArchiveSource(
        {
          createSyncAccessHandle: () =>
            new Promise((resolve) => {
              release = resolve;
            }),
          getFile,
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
      release({ getSize: () => 1, close });
      await vi.advanceTimersByTimeAsync(0);
      expect(close).toHaveBeenCalledOnce();
      expect(getFile).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("bounds a stalled close and preserves an honest retryable cleanup result", async () => {
    vi.useFakeTimers();
    const close = vi.fn<() => void | Promise<void>>().mockImplementationOnce(
      () =>
        new Promise<void>(() => {
          /* Synthetic stalled native close. */
        }),
    );
    const source = await openBrowserArchiveSource(
      {
        async createSyncAccessHandle() {
          return { getSize: () => 1, close };
        },
        async getFile() {
          return new Blob(["x"]);
        },
      },
      signal(),
    );
    const disposing = source.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await disposing).toBe("unconfirmed");
    expect(await source.dispose()).toBe("confirmed");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("sanitizes failure while capturing the initial File view", async () => {
    const file = new Blob(["x"]),
      spy = vi.spyOn(Blob.prototype, "slice");
    for (const [error, code] of [
      [new RangeError("synthetic allocation"), "recovery_memory"],
      [new Error("synthetic private path"), "recovery_failed"],
    ] as const) {
      spy.mockImplementationOnce(() => {
        throw error;
      });
      await expect(createBrowserArchiveSource(file, signal())).rejects.toEqual({
        code,
        parameters: {},
        retryable: false,
      });
    }
  });
  it("reads exact immutable File ranges and returns owned copies", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]),
      file = new File([bytes], "synthetic.zip"),
      source = await createBrowserArchiveSource(file, signal());
    bytes.fill(9);
    expect(source.byteLength).toBe(4);
    expect(Object.isFrozen(source)).toBe(true);
    const first = await source.read({ offset: 1, length: 2 }, signal());
    expect(Array.from(first as Uint8Array)).toEqual([2, 3]);
    (first as Uint8Array).fill(0);
    expect(
      Array.from(
        (await source.read({ offset: 1, length: 2 }, signal())) as Uint8Array,
      ),
    ).toEqual([2, 3]);
    expect(
      ((await source.read({ offset: 4, length: 0 }, signal())) as Uint8Array)
        .length,
    ).toBe(0);
  });
  it("rejects unsafe or out-of-bounds ranges before IO", async () => {
    const spy = vi.spyOn(Blob.prototype, "arrayBuffer"),
      source = await createBrowserArchiveSource(new Blob(["abc"]), signal());
    for (const range of [
      { offset: -1, length: 1 },
      { offset: 0, length: 4 },
      { offset: Number.MAX_SAFE_INTEGER, length: 1 },
      { offset: 0, length: 4198727 },
    ])
      await expect(source.read(range, signal())).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(spy).not.toHaveBeenCalled();
    await expect(
      createBrowserArchiveSource({}, signal()),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("shares bounded admission across concurrent reads and releases it after settlement", async () => {
    const wait = gate(),
      spy = vi
        .spyOn(Blob.prototype, "arrayBuffer")
        .mockReturnValue(wait.promise),
      source = await createBrowserArchiveSource(new Blob(["x"]), signal());
    const pending = Array.from({ length: 4 }, () =>
      source.read({ offset: 0, length: 1 }, signal()),
    );
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(spy).toHaveBeenCalledTimes(4);
    wait.resolve(new Uint8Array([120]).buffer);
    await Promise.all(pending);
    expect(
      Array.from(
        (await source.read({ offset: 0, length: 1 }, signal())) as Uint8Array,
      ),
    ).toEqual([120]);
  });
  it("cancels a stalled read on owner invalidation and ignores a late reply", async () => {
    const wait = gate();
    vi.spyOn(Blob.prototype, "arrayBuffer").mockReturnValue(wait.promise);
    const owner = new AbortController(),
      source = await createBrowserArchiveSource(new Blob(["x"]), owner.signal),
      pending = source.read({ offset: 0, length: 1 }, signal());
    owner.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(new Uint8Array([120]).buffer);
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "cancelled" });
    await expect(
      createBrowserArchiveSource(new Blob([]), owner.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("cancels one request while retaining the owner's usable snapshot", async () => {
    const wait = gate(),
      spy = vi
        .spyOn(Blob.prototype, "arrayBuffer")
        .mockReturnValue(wait.promise),
      source = await createBrowserArchiveSource(new Blob(["x"]), signal()),
      request = new AbortController();
    const pending = source.read({ offset: 0, length: 1 }, request.signal);
    request.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    wait.resolve(new Uint8Array([120]).buffer);
    spy.mockRestore();
    expect(
      Array.from(
        (await source.read({ offset: 0, length: 1 }, signal())) as Uint8Array,
      ),
    ).toEqual([120]);
  });
  it("bounds a stalled read and clears timer/listener admission after timeout", async () => {
    vi.useFakeTimers();
    const wait = gate();
    vi.spyOn(Blob.prototype, "arrayBuffer").mockReturnValue(wait.promise);
    const source = await createBrowserArchiveSource(new Blob(["x"]), signal());
    const pending = source.read({ offset: 0, length: 1 }, signal()),
      result = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(10000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
    wait.resolve(new Uint8Array([120]).buffer);
  });
  it("sanitizes IO, memory and exact-length failures without retaining admission", async () => {
    const spy = vi.spyOn(Blob.prototype, "arrayBuffer"),
      source = await createBrowserArchiveSource(new Blob(["x"]), signal());
    for (const [error, code] of [
      [new Error("synthetic IO detail"), "recovery_failed"],
      [new RangeError("synthetic allocation failure"), "recovery_memory"],
    ] as const) {
      spy.mockRejectedValueOnce(error);
      await expect(
        source.read({ offset: 0, length: 1 }, signal()),
      ).rejects.toEqual({ code, parameters: {}, retryable: false });
    }
    spy.mockResolvedValueOnce(new ArrayBuffer(0));
    await expect(
      source.read({ offset: 0, length: 1 }, signal()),
    ).rejects.toMatchObject({ code: "recovery_failed" });
    spy.mockRestore();
    expect(
      Array.from(
        (await source.read({ offset: 0, length: 1 }, signal())) as Uint8Array,
      ),
    ).toEqual([120]);
  });
});
