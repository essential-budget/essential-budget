import { describe, expect, it, vi } from "vitest";
import { maintainRestores } from "../src/server/restore-housekeeping.js";
import { createHostedRestoreMaintenance } from "../src/server/hosted-restore-maintenance.js";
const zero = { purgedRows: 0, closedStages: 0 };
const idle = { state: "idle", removed: 0 };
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
      finish: vi.fn(async () => ({})),
      now: () => Date.now(),
    },
  };
  return {
    ports,
    controller,
    effects: { now: () => 0, startedAt: 0, signal: controller.signal },
  };
}
describe("bounded scheduled restore maintenance", () => {
  it("performs one purge and one independent image claim", async () => {
    const f = fixture();
    expect(await maintainRestores(f.ports, f.effects)).toEqual({
      state: "complete",
      ...zero,
      objects: "cleanup-idle",
    });
    expect(f.ports.housekeeping).toHaveBeenCalledExactlyOnceWith({
      limitRows: 256,
    });
    expect(f.ports.cleanup.claim).toHaveBeenCalledTimes(1);
  });
  it("skips work at exhausted, reversed or invalid elapsed time and after abort", async () => {
    for (const elapsed of [40000, -1, NaN, Infinity]) {
      const f = fixture();
      expect(
        await maintainRestores(f.ports, { ...f.effects, now: () => elapsed }),
      ).toEqual({ state: "skipped", ...zero, objects: "skipped" });
      expect(f.ports.housekeeping).not.toHaveBeenCalled();
    }
    const f = fixture();
    f.controller.abort();
    expect((await maintainRestores(f.ports, f.effects)).state).toBe("skipped");
    expect(f.ports.housekeeping).not.toHaveBeenCalled();
  });
  it("retains committed staging counts when elapsed budget prevents image work", async () => {
    const f = fixture();
    let now = 0;
    f.ports.housekeeping.mockImplementation(async () => {
      now = 40000;
      return { state: "absent", removed: 256 };
    });
    expect(
      await maintainRestores(f.ports, { ...f.effects, now: () => now }),
    ).toEqual({
      state: "complete",
      purgedRows: 256,
      closedStages: 1,
      objects: "skipped",
    });
    expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
  });
  it("preserves partial purge counts and surfaces uncertain image completion", async () => {
    const f = fixture();
    f.ports.housekeeping.mockResolvedValue({
      state: "discarding",
      removed: 256,
    });
    f.ports.cleanup.claim.mockRejectedValue(
      new Error("Synthetic private diagnostic"),
    );
    expect(await maintainRestores(f.ports, f.effects)).toEqual({
      state: "interrupted",
      purgedRows: 256,
      closedStages: 0,
      objects: "interrupted",
    });
  });
  it("does not retry malformed or lost purge replies or expose private details", async () => {
    for (const value of [null, { ...idle, stageId: "private" }]) {
      const f = fixture();
      f.ports.housekeeping.mockResolvedValue(value);
      expect(await maintainRestores(f.ports, f.effects)).toEqual({
        state: "interrupted",
        ...zero,
        objects: "skipped",
      });
      expect(f.ports.housekeeping).toHaveBeenCalledTimes(1);
      expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
    }
    const f = fixture();
    f.ports.housekeeping.mockRejectedValue(
      new Error("Synthetic private diagnostic"),
    );
    expect((await maintainRestores(f.ports, f.effects)).state).toBe(
      "interrupted",
    );
  });
  it("releases stalled disposal on abort and ignores late acknowledgement", async () => {
    const f = fixture();
    let resolve: (value: unknown) => void = () => {};
    f.ports.housekeeping.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = maintainRestores(f.ports, f.effects);
    f.controller.abort();
    expect(await pending).toEqual({
      state: "interrupted",
      ...zero,
      objects: "skipped",
    });
    resolve({ state: "absent", removed: 1 });
    await Promise.resolve();
    expect(f.ports.cleanup.claim).not.toHaveBeenCalled();
  });
  it("validates the trusted RPC reply and refuses authority-bearing input before HTTP", async () => {
    const f = fixture(),
      reference = "a".repeat(20);
    const response = () => {
      const value = Response.json(idle);
      Object.defineProperty(value, "url", {
        value: `https://${reference}.supabase.co/rest/v1/rpc/fn_portable_restore_housekeeping`,
      });
      return value;
    };
    const fetch = vi.fn(async () => response());
    const ports = createHostedRestoreMaintenance(
      {
        projectReference: reference,
        publishableKey: "sb_publishable_" + "p".repeat(32),
        secretKey: "sb_secret_" + "s".repeat(32),
        timeoutMs: 100,
      },
      { fetch, now: () => 0 },
      f.controller.signal,
    );
    await expect(
      ports.housekeeping({ limitRows: 256, stageId: "private" }),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(await ports.housekeeping({ limitRows: 256 })).toEqual(idle);
    fetch.mockImplementation(async () => {
      f.controller.abort();
      return response();
    });
    await expect(ports.housekeeping({ limitRows: 256 })).rejects.toThrow();
  });
});
