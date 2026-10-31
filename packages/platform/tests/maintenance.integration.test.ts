import { describe, expect, it, vi } from "vitest";
import { maintainChanges } from "../src/server/maintenance.js";
describe("single bounded maintenance invocation", () => {
  const run = (
    prune: () => Promise<unknown>,
    signal = new AbortController().signal,
    time = 0,
  ) => maintainChanges(prune, { signal, now: () => time, startedAt: 0 });
  it("records a bounded completed atomic cleanup", async () => {
    const prune = vi.fn(async () => ({ revisions: 100, changes: 1000 }));
    expect(await run(prune)).toEqual({
      state: "complete",
      revisions: 100,
      changes: 1000,
    });
    expect(prune).toHaveBeenCalledTimes(1);
  });
  it("skips an already aborted or late invocation without dispatching", async () => {
    const controller = new AbortController();
    controller.abort();
    const prune = vi.fn(async () => ({ revisions: 0, changes: 0 }));
    expect(await run(prune, controller.signal)).toEqual({
      state: "skipped",
      revisions: 0,
      changes: 0,
    });
    expect(await run(prune, undefined, 40000)).toEqual({
      state: "skipped",
      revisions: 0,
      changes: 0,
    });
    expect(prune).not.toHaveBeenCalled();
  });
  it("does not replay an unknown cleanup result or expose upstream diagnostics", async () => {
    const prune = vi.fn(async () => {
      throw new Error("Synthetic private diagnostic");
    });
    expect(await run(prune)).toEqual({
      state: "interrupted",
      revisions: 0,
      changes: 0,
    });
    expect(prune).toHaveBeenCalledTimes(1);
  });
  it("refuses malformed or oversized completion counts", async () => {
    for (const value of [
      null,
      { revisions: 101, changes: 0 },
      { revisions: 0, changes: 1001 },
      { revisions: 0, changes: 0, scope: "private" },
    ]) {
      const prune = vi.fn(async () => value);
      expect(await run(prune)).toEqual({
        state: "interrupted",
        revisions: 0,
        changes: 0,
      });
      expect(prune).toHaveBeenCalledTimes(1);
    }
  });
  it("interrupts an uncooperative call without waiting or repeating it", async () => {
    const controller = new AbortController();
    const prune = vi.fn(() => {
      controller.abort();
      return new Promise(() => {});
    });
    expect(await run(prune, controller.signal)).toEqual({
      state: "interrupted",
      revisions: 0,
      changes: 0,
    });
    expect(prune).toHaveBeenCalledTimes(1);
  });
});
