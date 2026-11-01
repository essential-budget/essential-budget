import { describe, expect, it, vi } from "vitest";
import {
  dispatchJob,
  type JobDispatchPorts,
} from "../src/server/job-dispatch.js";
const id = "00000000-0000-4000-8000-000000000001";
const claim = {
  state: "claimed",
  kind: "search.reindex",
  jobId: id,
  claimToken: id,
  claimFence: 1,
  leaseExpiresAt: "2026-10-31T00:00:30.000Z",
};
const progress = { state: "progress", processed: 200, done: 200 };
function harness() {
  const ports = {
    backup:
      vi.fn<
        (request: {
          jobId: string;
          claimToken: string;
          claimFence: number;
        }) => Promise<unknown>
      >(),
    claim: vi.fn<JobDispatchPorts["claim"]>().mockResolvedValue(claim),
    run: vi.fn<JobDispatchPorts["run"]>().mockResolvedValue(progress),
    yield: vi
      .fn<JobDispatchPorts["yield"]>()
      .mockResolvedValue({ state: "yielded" }),
  };
  const controller = new AbortController();
  const now = vi.fn<() => number>().mockReturnValue(0);
  return {
    ports,
    controller,
    now,
    run: () =>
      dispatchJob(ports, { now, signal: controller.signal, startedAt: now() }),
  };
}
describe("one bounded durable job invocation", () => {
  it("ends idle and already-settled claims without touching worker pages", async () => {
    for (const result of [{ state: "idle" }, { state: "settled", jobId: id }]) {
      const h = harness();
      h.ports.claim.mockResolvedValue(result);
      expect(await h.run()).toEqual({
        state: result.state,
        batches: 0,
        processed: 0,
      });
      expect(h.ports.run).not.toHaveBeenCalled();
      expect(h.ports.yield).not.toHaveBeenCalled();
    }
  });
  it("uses committed pages and completes without yielding a terminal job", async () => {
    const h = harness();
    h.ports.run
      .mockResolvedValueOnce(progress)
      .mockResolvedValueOnce({ state: "complete", processed: 1, done: 201 });
    expect(await h.run()).toEqual({
      state: "complete",
      batches: 2,
      processed: 201,
    });
    expect(h.ports.claim).toHaveBeenCalledTimes(1);
    expect(h.ports.run).toHaveBeenNthCalledWith(2, {
      jobId: id,
      claimToken: id,
      claimFence: 1,
      batchSize: 200,
    });
    expect(h.ports.yield).not.toHaveBeenCalled();
  });
  it("yields after eight pages with no ninth page or second claim", async () => {
    const h = harness();
    expect(await h.run()).toEqual({
      state: "yielded",
      batches: 8,
      processed: 1600,
    });
    expect(h.ports.claim).toHaveBeenCalledTimes(1);
    expect(h.ports.run).toHaveBeenCalledTimes(8);
    expect(h.ports.yield).toHaveBeenCalledExactlyOnceWith({
      jobId: id,
      claimToken: id,
      claimFence: 1,
    });
  });
  it("reserves time for yielding before the page ceiling", async () => {
    const h = harness();
    h.now.mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(40000);
    expect(await h.run()).toEqual({
      state: "yielded",
      batches: 1,
      processed: 200,
    });
    expect(h.ports.run).toHaveBeenCalledTimes(1);
  });
  it("ends every non-progress SQL disposition without starting more work", async () => {
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "superseded",
      "retry-wait",
      "failed",
    ]) {
      const h = harness();
      h.ports.run.mockResolvedValue({ state });
      expect(await h.run()).toEqual({ state, batches: 0, processed: 0 });
      expect(h.ports.run).toHaveBeenCalledTimes(1);
      expect(h.ports.yield).not.toHaveBeenCalled();
    }
  });
  it("never replays a lost or malformed claim, run or yield reply", async () => {
    for (const stage of ["claim", "run", "yield"] as const)
      for (const malformed of [true, false]) {
        const h = harness();
        if (malformed)
          h.ports[stage].mockResolvedValue({ private: "unexpected" });
        else
          h.ports[stage].mockRejectedValue(
            new Error("private transport failure"),
          );
        expect((await h.run()).state).toBe("interrupted");
        expect(h.ports.claim).toHaveBeenCalledTimes(1);
        expect(h.ports.run).toHaveBeenCalledTimes(
          stage === "claim" ? 0 : stage === "yield" ? 8 : 1,
        );
        expect(h.ports.yield).toHaveBeenCalledTimes(stage === "yield" ? 1 : 0);
      }
  });
  it("rejects zero-progress replies before counting and reports yield rejections", async () => {
    const h = harness();
    h.ports.run.mockResolvedValue({ state: "progress", processed: 0, done: 0 });
    expect(await h.run()).toEqual({
      state: "interrupted",
      batches: 0,
      processed: 0,
    });
    expect(h.ports.yield).not.toHaveBeenCalled();
    for (const state of ["lease-lost", "no-progress", "cancelled", "failed"]) {
      const h = harness();
      h.ports.yield.mockResolvedValue({ state });
      expect((await h.run()).state).toBe(state);
      expect(h.ports.yield).toHaveBeenCalledTimes(1);
    }
  });
  it("interrupts an uncooperative port and never starts another request", async () => {
    const h = harness();
    h.ports.claim.mockImplementation(() => new Promise(() => {}));
    const pending = h.run();
    h.controller.abort();
    expect(await pending).toEqual({
      state: "interrupted",
      batches: 0,
      processed: 0,
    });
    expect(h.ports.run).not.toHaveBeenCalled();
    expect(h.ports.yield).not.toHaveBeenCalled();
    const cancelled = harness();
    cancelled.controller.abort();
    expect((await cancelled.run()).state).toBe("interrupted");
    expect(cancelled.ports.claim).not.toHaveBeenCalled();
  });
});

describe("bounded backup dispatch", () => {
  it("runs one backup work unit and yields without counting bytes as search rows", async () => {
    const h = harness();
    h.ports.claim.mockResolvedValue({ ...claim, kind: "backup.generate" });
    h.ports.backup.mockResolvedValue({
      state: "backup-progress",
      jobId: id,
      generationId: id,
      progressDone: 5000000,
    });
    expect(await h.run()).toEqual({
      state: "yielded",
      batches: 1,
      processed: 0,
    });
    expect(h.ports.backup).toHaveBeenCalledExactlyOnceWith({
      jobId: id,
      claimToken: id,
      claimFence: 1,
    });
    expect(h.ports.run).not.toHaveBeenCalled();
    expect(h.ports.yield).toHaveBeenCalledTimes(1);
  });
  it("accepts only correlated SQL completion and never yields completed or interrupted work", async () => {
    for (const result of [
      { state: "complete", jobId: id, generationId: id, progressDone: 5 },
      { state: "failed", jobId: id },
      { state: "interrupted" },
    ]) {
      const h = harness();
      h.ports.claim.mockResolvedValue({ ...claim, kind: "backup.generate" });
      h.ports.backup.mockResolvedValue(result);
      expect(await h.run()).toEqual({
        state: result.state,
        batches: result.state === "interrupted" ? 0 : 1,
        processed: 0,
      });
      expect(h.ports.yield).not.toHaveBeenCalled();
      expect(h.ports.run).not.toHaveBeenCalled();
    }
    for (const result of [
      null,
      { state: "complete", jobId: id, generationId: id },
      {
        state: "backup-work",
        jobId: id,
        generationId: id,
        phase: "data",
        progressDone: 1,
      },
    ]) {
      const h = harness();
      h.ports.claim.mockResolvedValue({ ...claim, kind: "backup.generate" });
      h.ports.backup.mockResolvedValue(result);
      expect((await h.run()).state).toBe("interrupted");
      expect(h.ports.yield).not.toHaveBeenCalled();
    }
  });
  it("leaves missing capabilities and uncooperative effects interrupted without replay", async () => {
    const h = harness();
    h.ports.claim.mockResolvedValue({ ...claim, kind: "backup.generate" });
    expect(
      (
        await dispatchJob(
          { claim: h.ports.claim, run: h.ports.run, yield: h.ports.yield },
          { now: () => 0, startedAt: 0, signal: h.controller.signal },
        )
      ).state,
    ).toBe("interrupted");
    h.ports.backup.mockImplementation(() => new Promise(() => {}));
    const pending = h.run();
    await vi.waitFor(() => expect(h.ports.backup).toHaveBeenCalledTimes(1));
    h.controller.abort();
    expect((await pending).state).toBe("interrupted");
    expect(h.ports.yield).not.toHaveBeenCalled();
  });
  it("reserves remaining time for yield before starting a backup unit", async () => {
    const h = harness();
    h.ports.claim.mockResolvedValue({ ...claim, kind: "backup.generate" });
    h.now.mockReturnValueOnce(0).mockReturnValue(40000);
    expect(await h.run()).toEqual({
      state: "yielded",
      batches: 0,
      processed: 0,
    });
    expect(h.ports.backup).not.toHaveBeenCalled();
  });
});
