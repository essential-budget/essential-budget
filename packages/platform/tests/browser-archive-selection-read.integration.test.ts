import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserArchiveSelectionReader,
  type ArchiveSelectionReader,
} from "../src/browser-archive-selection-read.js";
class Reader extends EventTarget implements ArchiveSelectionReader {
  result: unknown;
  error: unknown;
  blob: Blob | undefined;
  readAsArrayBuffer = vi.fn((blob: Blob) => {
    this.blob = blob;
  });
  abort = vi.fn(() => this.dispatchEvent(new Event("abort")));
  complete(result: unknown) {
    this.result = result;
    this.dispatchEvent(new Event("load"));
  }
}
const signal = () => new AbortController().signal;
const file = () => new File([new Uint8Array([1, 2, 3])], "synthetic.zip");
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("bounded native selected-file reads", () => {
  it("copies exact native results and reads the final partial range independently", async () => {
    const bytes = new Uint8Array(262147);
    bytes.fill(7, 0, 262144);
    bytes.set([1, 2, 3], 262144);
    const readers: Reader[] = [];
    const source = createBrowserArchiveSelectionReader(
      new File([bytes], "synthetic.zip"),
      () => {
        const reader = new Reader();
        readers.push(reader);
        return reader;
      },
      signal(),
    );
    for (const offset of [0, 262144]) {
      const pending = source.read(offset, signal()),
        reader = readers.at(-1)!;
      expect(reader.blob?.size).toBe(offset === 0 ? 262144 : 3);
      const raw = await reader.blob!.arrayBuffer();
      reader.complete(raw);
      const result = await pending;
      new Uint8Array(raw).fill(0);
      expect(result).toEqual(bytes.slice(offset, offset + result.length));
      expect(reader.abort).not.toHaveBeenCalled();
    }
    expect(readers).toHaveLength(2);
    expect(source.plan.bytes).toBe(bytes.length);
  });
  it("rejects nonfiles, empty files and unsafe ranges before native IO", async () => {
    const factory = vi.fn(() => new Reader());
    for (const input of [
      null,
      {},
      new Blob(["abc"]),
      new File([], "empty.zip"),
    ])
      expect(() =>
        createBrowserArchiveSelectionReader(input, factory, signal()),
      ).toThrow();
    const source = createBrowserArchiveSelectionReader(
      file(),
      factory,
      signal(),
    );
    for (const offset of [-1, 1, 3, 4, Infinity])
      await expect(source.read(offset, signal())).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(factory).not.toHaveBeenCalled();
  });
  it("refuses concurrent reads and releases admission after exact completion", async () => {
    const reader = new Reader(),
      source = createBrowserArchiveSelectionReader(
        file(),
        () => reader,
        signal(),
      );
    const first = source.read(0, signal());
    await expect(source.read(0, signal())).rejects.toMatchObject({
      code: "retry_later",
    });
    reader.complete(new Uint8Array([1, 2, 3]).buffer);
    await first;
    const second = source.read(0, signal());
    reader.complete(new Uint8Array([1, 2, 3]).buffer);
    await expect(second).resolves.toEqual(new Uint8Array([1, 2, 3]));
  });
  it("rejects short, excessive and nonbuffer results without exposing native diagnostics", async () => {
    vi.useFakeTimers();
    const reader = new Reader(),
      remove = vi.spyOn(reader, "removeEventListener");
    const source = createBrowserArchiveSelectionReader(
      file(),
      () => reader,
      signal(),
    );
    for (const result of [
      null,
      "abc",
      new ArrayBuffer(2),
      new ArrayBuffer(4),
      new SharedArrayBuffer(3),
    ]) {
      const pending = source.read(0, signal());
      reader.complete(result);
      await expect(pending).rejects.toEqual({
        code: "recovery_failed",
        parameters: {},
        retryable: false,
      });
    }
    expect(reader.abort).toHaveBeenCalledTimes(5);
    expect(remove).toHaveBeenCalledTimes(15);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("aborts native IO on request or owner cancellation and ignores late events", async () => {
    vi.useFakeTimers();
    for (const cancelOwner of [false, true]) {
      const owner = new AbortController(),
        request = new AbortController(),
        reader = new Reader();
      const source = createBrowserArchiveSelectionReader(
        file(),
        () => reader,
        owner.signal,
      );
      const pending = source.read(0, request.signal);
      (cancelOwner ? owner : request).abort();
      await expect(pending).rejects.toMatchObject({ code: "cancelled" });
      reader.complete(new ArrayBuffer(3));
      reader.dispatchEvent(new Event("error"));
      expect(reader.abort).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      if (cancelOwner)
        await expect(source.read(0, signal())).rejects.toMatchObject({
          code: "cancelled",
        });
      else {
        const retried = source.read(0, signal());
        reader.complete(new Uint8Array([1, 2, 3]).buffer);
        await expect(retried).resolves.toEqual(new Uint8Array([1, 2, 3]));
      }
    }
  });
  it("bounds a stalled native read and removes every timer after timeout", async () => {
    vi.useFakeTimers();
    const reader = new Reader(),
      source = createBrowserArchiveSelectionReader(
        file(),
        () => reader,
        signal(),
      );
    const pending = source.read(0, signal()),
      rejected = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(10000);
    await rejected;
    expect(reader.abort).toHaveBeenCalledOnce();
    reader.complete(new ArrayBuffer(3));
    expect(vi.getTimerCount()).toBe(0);
  });
  it("sanitizes native error, unsolicited abort, factory and read failures", async () => {
    for (const event of ["error", "abort"]) {
      const reader = new Reader(),
        source = createBrowserArchiveSelectionReader(
          file(),
          () => reader,
          signal(),
        );
      const pending = source.read(0, signal());
      reader.error = new Error("synthetic private path");
      reader.dispatchEvent(new Event(event));
      await expect(pending).rejects.toEqual({
        code: "recovery_failed",
        parameters: {},
        retryable: false,
      });
    }
    for (const factoryFailure of [false, true]) {
      const reader = new Reader();
      reader.readAsArrayBuffer.mockImplementation(() => {
        throw new RangeError("synthetic allocation");
      });
      const source = createBrowserArchiveSelectionReader(
        file(),
        () => {
          if (factoryFailure) throw new RangeError("synthetic allocation");
          return reader;
        },
        signal(),
      );
      await expect(source.read(0, signal())).rejects.toMatchObject({
        code: "recovery_memory",
      });
    }
  });
});
