import { describe, expect, it, vi } from "vitest";
import { maintainBackups } from "../src/server/backup-housekeeping.js";
const idle = {
  state: "housekeeping",
  expired: { state: "downloads-expired", releasedCount: 0 },
  purge: { state: "idle" },
  retirement: { state: "idle" },
  discard: { state: "idle" },
};
const zero = {
  expiredDownloads: 0,
  purgedRows: 0,
  retiredEntries: 0,
  discardedEntries: 0,
  closedGenerations: 0,
};
const id = "00000000-0000-4000-8000-000000000001";
const lease = {
  generationId: id,
  objectId: id,
  claimToken: id,
  claimFence: 1,
  leaseExpiresAt: "2026-11-01T00:00:30.000Z",
};
function fixture() {
  const controller = new AbortController();
  const ports = {
    housekeeping: vi.fn<(request: unknown) => Promise<unknown>>(
      async () => idle,
    ),
    cleanup: {
      claim: vi.fn<() => Promise<unknown>>(async () => ({
        state: "cleanup-idle",
      })),
      remove: vi.fn(async () => {}),
      finish: vi.fn(async () => ({
        state: "cleanup-recorded",
        generationId: id,
        objectId: id,
        nextCheckAt: "2026-11-01T00:10:00.000Z",
      })),
    },
  };
  return {
    controller,
    ports,
    effects: { startedAt: 0, now: () => 0, signal: controller.signal },
  };
}
describe("bounded scheduled backup housekeeping", () => {
  it("performs one metadata sweep and one cleanup claim when idle", async () => {
    const f = fixture();
    expect(await maintainBackups(f.ports, f.effects)).toEqual({
      state: "complete",
      ...zero,
      objects: "cleanup-idle",
    });
    expect(f.ports.housekeeping).toHaveBeenCalledExactlyOnceWith({
      limitRows: 256,
    });
    expect(f.ports.cleanup.claim).toHaveBeenCalledTimes(1);
    expect(f.ports.cleanup.remove).not.toHaveBeenCalled();
  });
  it("does not begin cleanup after cancellation or a spent invocation budget", async () => {
    for (const elapsed of [40000, -1, NaN, Infinity]) {
      const f = fixture();
      expect(
        await maintainBackups(f.ports, { ...f.effects, now: () => elapsed }),
      ).toEqual({ state: "skipped", ...zero, objects: "skipped" });
      expect(f.ports.housekeeping).not.toHaveBeenCalled();
    }
    const f = fixture();
    f.controller.abort();
    expect((await maintainBackups(f.ports, f.effects)).state).toBe("skipped");
    expect(f.ports.housekeeping).not.toHaveBeenCalled();
  });
  it("preserves confirmed metadata counts when there is no budget for Storage", async () => {
    const f = fixture();
    let now = 0;
    f.ports.housekeeping.mockImplementation(async () => {
      now = 40000;
      return {
        ...idle,
        expired: { state: "downloads-expired", releasedCount: 2 },
      };
    });
    expect(
      await maintainBackups(f.ports, { ...f.effects, now: () => now }),
    ).toEqual({
      state: "complete",
      ...zero,
      expiredDownloads: 2,
      objects: "skipped",
    });
    expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
  });
  it("removes only one leased object and reports its independently acknowledged disposition", async () => {
    const f = fixture();
    f.ports.cleanup.claim.mockResolvedValue({
      state: "cleanup-claimed",
      ...lease,
    });
    expect(await maintainBackups(f.ports, f.effects)).toEqual({
      state: "complete",
      ...zero,
      objects: "cleanup-recorded",
    });
    expect(f.ports.cleanup.remove).toHaveBeenCalledExactlyOnceWith(lease);
    expect(f.ports.cleanup.finish).toHaveBeenCalledExactlyOnceWith(lease, true);
    expect(f.ports.cleanup.claim).toHaveBeenCalledTimes(1);
  });
  it("does not replay unknown metadata replies or expose private diagnostics", async () => {
    for (const response of [
      null,
      { ...idle, diagnostic: "Synthetic private detail" },
    ]) {
      const f = fixture();
      f.ports.housekeeping.mockResolvedValue(response);
      expect(await maintainBackups(f.ports, f.effects)).toEqual({
        state: "interrupted",
        ...zero,
        objects: "skipped",
      });
      expect(f.ports.housekeeping).toHaveBeenCalledTimes(1);
      expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
    }
    const f = fixture();
    f.ports.housekeeping.mockRejectedValue(
      new Error("Synthetic private detail"),
    );
    expect((await maintainBackups(f.ports, f.effects)).state).toBe(
      "interrupted",
    );
  });
  it("keeps committed metadata counts when ciphertext cleanup is interrupted", async () => {
    const f = fixture();
    f.ports.housekeeping.mockResolvedValue({
      ...idle,
      expired: { state: "downloads-expired", releasedCount: 3 },
    });
    f.ports.cleanup.claim.mockRejectedValue(
      new Error("Synthetic lost acknowledgment"),
    );
    expect(await maintainBackups(f.ports, f.effects)).toEqual({
      state: "interrupted",
      ...zero,
      expiredDownloads: 3,
      objects: "interrupted",
    });
  });
  it("settles failed object removal for a later durable retry without claiming absence", async () => {
    const f = fixture();
    f.ports.cleanup.claim.mockResolvedValue({
      state: "cleanup-claimed",
      ...lease,
    });
    f.ports.cleanup.remove.mockRejectedValue(
      new Error("Synthetic Storage outage"),
    );
    f.ports.cleanup.finish.mockResolvedValue({
      state: "cleanup-retry",
      generationId: id,
      objectId: id,
      nextCheckAt: "2026-11-01T00:10:00.000Z",
    });
    expect((await maintainBackups(f.ports, f.effects)).objects).toBe(
      "cleanup-retry",
    );
    expect(f.ports.cleanup.finish).toHaveBeenCalledExactlyOnceWith(
      lease,
      false,
    );
  });
  it("releases a stalled metadata invocation on abort and ignores its late response", async () => {
    const f = fixture();
    let resolve: (value: unknown) => void = () => {};
    let reached: () => void = () => {};
    const started = new Promise<void>((done) => {
      reached = done;
    });
    f.ports.housekeeping.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
          reached();
        }),
    );
    const pending = maintainBackups(f.ports, f.effects);
    await started;
    f.controller.abort();
    expect(await pending).toEqual({
      state: "interrupted",
      ...zero,
      objects: "skipped",
    });
    resolve(idle);
    await Promise.resolve();
    expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
  });
});
