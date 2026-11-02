import { afterEach, describe, expect, it, vi } from "vitest";
import {
  openBrowserArchiveSelection,
  type ArchiveSelectionEnvironment,
} from "../src/browser-archive-selection.js";
const signal = () => new AbortController().signal;
const file = () => new File([new Uint8Array([1, 2, 3])], "synthetic.zip");
function environment(estimate: () => Promise<unknown>) {
  const unexpected = vi.fn((): never => {
    throw new Error("Unexpected staging IO");
  });
  const port: ArchiveSelectionEnvironment = {
    storage: { estimate, getDirectory: unexpected },
    locks: { request: unexpected },
    indexedDB: { open: unexpected },
    createReader: unexpected,
  };
  return { port, unexpected };
}
afterEach(() => vi.useRealTimers());
describe("selected archive storage preflight", () => {
  it("refuses inadequate or malformed headroom before allocating any owned resources", async () => {
    for (const value of [
      { quota: 1, usage: 0 },
      {},
      { quota: Infinity, usage: 0 },
    ]) {
      const { port, unexpected } = environment(async () => value);
      await expect(
        openBrowserArchiveSelection(port, {}, file(), signal()),
      ).rejects.toMatchObject({ code: "recovery_storage" });
      expect(unexpected).not.toHaveBeenCalled();
    }
  });
  it("bounds a stalled estimate and ignores its later settlement", async () => {
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    const { port, unexpected } = environment(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = openBrowserArchiveSelection(port, {}, file(), signal()),
      rejected = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(10000);
    await rejected;
    finish({ quota: 1_000_000_000, usage: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(unexpected).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels before or during native estimation without starting a late staging job", async () => {
    vi.useFakeTimers();
    for (const immediate of [false, true]) {
      const owner = new AbortController(),
        estimate = vi.fn(() => new Promise<unknown>(() => {}));
      const { port, unexpected } = environment(estimate);
      if (immediate) owner.abort();
      const pending = openBrowserArchiveSelection(
          port,
          {},
          file(),
          owner.signal,
        ),
        rejected = expect(pending).rejects.toMatchObject({ code: "cancelled" });
      await vi.advanceTimersByTimeAsync(0);
      owner.abort();
      await rejected;
      expect(estimate).toHaveBeenCalledTimes(immediate ? 0 : 1);
      expect(unexpected).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("sanitizes estimate failures and preserves native quota and allocation classification", async () => {
    for (const [error, code] of [
      [new Error("synthetic private path"), "recovery_failed"],
      [new RangeError("synthetic allocation"), "recovery_memory"],
      [
        new DOMException("synthetic quota", "QuotaExceededError"),
        "recovery_storage",
      ],
    ] as const) {
      const { port, unexpected } = environment(() => Promise.reject(error));
      await expect(
        openBrowserArchiveSelection(port, {}, file(), signal()),
      ).rejects.toEqual({ code, parameters: {}, retryable: false });
      expect(unexpected).not.toHaveBeenCalled();
    }
  });
});
