import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { restoreStageResultSchema } from "@essential-budget/core/restore-staging";
import type { HeldRestoreStage } from "../src/restore-stage-session.js";
import { setup, request, id, deferred } from "./restore-stage-fixture.js";
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  vi.setSystemTime(new Date("2026-11-04T00:01:00.000Z"));
});
afterEach(() => vi.useRealTimers());
describe("renewable selected restore staging", () => {
  it("renews before use and during long work, then bounds owned disposal", async () => {
    const h = setup(),
      finish = deferred<string>();
    let held: HeldRestoreStage | undefined;
    const running = h.session.run(h.context, request, async (value) => {
      held = value;
      return finish.promise;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stage.mock.calls.map((c) => c[1].operation)).toEqual([
      "begin",
      "renew",
    ]);
    expect(held!.stageId).toBe(id(2));
    expect(Object.isFrozen(held)).toBe(true);
    await vi.advanceTimersByTimeAsync(1800000);
    expect(
      h.stage.mock.calls.filter((c) => c[1].operation === "renew"),
    ).toHaveLength(3);
    held!.assertActive();
    finish.resolve("verified");
    expect(await running).toEqual({ value: "verified", release: "confirmed" });
    expect(h.stage.mock.calls.at(-1)![1]).toEqual({
      operation: "discard",
      stageId: id(2),
    });
    expect(held!.signal.aborted).toBe(true);
    expect(() => held!.assertActive()).toThrow();
    expect(h.stage.mock.calls.every((c) => c[2]!.signal!.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects invalid, local, cancelled and overlapping admission before work", async () => {
    const h = setup(),
      work = vi.fn(async () => "done");
    for (const input of [null, { operation: "renew", stageId: id(2) }])
      await expect(h.session.run(h.context, input, work)).rejects.toMatchObject(
        { code: "invalid_input" },
      );
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      h.session.run(h.context, request, work, { signal: aborted.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(h.stage).not.toHaveBeenCalled();
    const pending = deferred<string>(),
      running = h.session.run(h.context, request, () => pending.promise);
    await vi.advanceTimersByTimeAsync(0);
    await expect(h.session.run(h.context, request, work)).rejects.toMatchObject(
      { code: "retry_later" },
    );
    pending.resolve("done");
    await running;
    const local = setup("local");
    await expect(
      local.session.run(local.context, request, work),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.stage).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });
  it("keeps lost admission replay exact and refuses unrelated committed replies", async () => {
    const h = setup(),
      work = vi.fn(async () => "done");
    h.stage.mockImplementationOnce(() => new Promise(() => {}));
    const checked = expect(
      h.session.run(h.context, request, work),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id(1),
    });
    await vi.advanceTimersByTimeAsync(10000);
    await checked;
    expect(work).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(await h.session.run(h.context, request, work)).toEqual({
      value: "done",
      release: "confirmed",
    });
    expect(
      h.stage.mock.calls
        .filter((c) => c[1].operation === "begin")
        .map((c) => c[1]),
    ).toEqual([request, request]);
    h.stage.mockResolvedValueOnce({
      operation: "begin",
      requestId: id(9),
      stageId: id(2),
    });
    await expect(h.session.run(h.context, request, work)).rejects.toMatchObject(
      { code: "transport_outcome_unknown", requestId: id(1) },
    );
  });
  it("rejects a different source during renewal and interrupts the consumer", async () => {
    const h = setup();
    const checked = expect(
      h.session.run(h.context, request, () => new Promise(() => {})),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    await vi.advanceTimersByTimeAsync(0);
    h.stage.mockResolvedValueOnce(
      restoreStageResultSchema.parse({
        ...h.lease,
        sourceId: id(99),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      }),
    );
    await vi.advanceTimersByTimeAsync(900000);
    await checked;
    expect(h.stage.mock.calls.at(-1)![1].operation).toBe("discard");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels on caller, sign-out and connection changes without using stale authority", async () => {
    for (const reason of ["caller", "sign-out", "connection"]) {
      const h = setup(),
        owner = new AbortController();
      const checked = expect(
        h.session.run(h.context, request, () => new Promise(() => {}), {
          signal: owner.signal,
        }),
      ).rejects.toMatchObject({ code: "cancelled" });
      await vi.advanceTimersByTimeAsync(0);
      if (reason === "caller") owner.abort();
      else if (reason === "sign-out") h.scope.clear();
      else h.scope.select({ connectionId: id(99), mode: "hosted" });
      await checked;
      expect(h.stage.mock.calls.some((c) => c[1].operation === "discard")).toBe(
        reason === "caller",
      );
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("does not report active durable work or a stalled discard as confirmed cleanup", async () => {
    for (const failure of ["active-job", "stalled"]) {
      const h = setup(),
        work = deferred<string>(),
        running = h.session.run(h.context, request, () => work.promise);
      await vi.advanceTimersByTimeAsync(0);
      if (failure === "active-job")
        h.stage.mockRejectedValueOnce(platformError("version_conflict"));
      else h.stage.mockImplementationOnce(() => new Promise(() => {}));
      work.resolve("admitted");
      await vi.advanceTimersByTimeAsync(10000);
      expect(await running).toEqual({
        value: "admitted",
        release: "unconfirmed",
      });
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("preserves work failure while cleanup is incomplete", async () => {
    const h = setup();
    await expect(
      h.session.run(h.context, request, async () => {
        h.stage.mockResolvedValueOnce({
          operation: "discard",
          stageId: id(2),
          state: "discarding",
          removed: 256,
        });
        throw platformError("recovery_invalid");
      }),
    ).rejects.toEqual(platformError("recovery_invalid"));
    expect(vi.getTimerCount()).toBe(0);
  });
});
