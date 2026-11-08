import { describe, expect, it, vi } from "vitest";
import { runBackupJobStep } from "../src/server/backup-job-step.js";
import { platformError } from "@essential-budget/core/errors";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const claim = { jobId: id(1), claimToken: id(2), claimFence: 1 };
const work = {
  state: "backup-work",
  jobId: id(1),
  generationId: id(3),
  phase: "data",
  progressDone: 1,
};
function harness() {
  const unavailable = async (): Promise<unknown> => {
    throw new Error("Unexpected effect");
  };
  const unavailableVoid = async (): Promise<void> => {
    throw new Error("Unexpected effect");
  };
  const controller = new AbortController();
  const ports = {
    job: vi
      .fn<(request: unknown) => Promise<unknown>>()
      .mockResolvedValueOnce(work)
      .mockResolvedValue({ ...work, phase: "catalog", progressDone: 2 }),
    context: vi.fn(unavailable).mockResolvedValue({ state: "lease-lost" }),
    read: vi.fn(unavailable),
    reserve: vi.fn(unavailable),
    verify: vi.fn(unavailable),
    abandon: vi.fn(unavailable),
    storage: { upload: vi.fn(unavailableVoid), inspect: vi.fn(unavailable) },
    newId: () => id(99),
    catalog: {
      prepare: vi.fn(unavailable).mockResolvedValue({ state: "lease-lost" }),
      reserve: vi.fn(unavailable),
      verify: vi.fn(unavailable),
      abandon: vi.fn(unavailable),
      storage: { upload: vi.fn(unavailableVoid), inspect: vi.fn(unavailable) },
    },
    images: {
      prepare: vi.fn(unavailable).mockResolvedValue({ state: "lease-lost" }),
      read: vi.fn(unavailable),
      validate: vi.fn(async () => {
        throw new Error("Unexpected decoder");
      }),
      verify: vi.fn(unavailable),
    },
  };
  return {
    ports,
    controller,
    run: () => runBackupJobStep(claim, ports, controller.signal),
  };
}
describe("one SQL-selected backup work unit", () => {
  it("does not upload when an adapter leaves capacity admission unresolved", async () => {
    const h = harness();
    h.ports.job
      .mockReset()
      .mockResolvedValue({ state: "backup-capacity", jobId: id(1) });
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.ports.context).not.toHaveBeenCalled();
    expect(h.ports.catalog.prepare).not.toHaveBeenCalled();
    expect(h.ports.images.prepare).not.toHaveBeenCalled();
  });
  it("executes exactly one selected phase then reads authoritative progress", async () => {
    for (const phase of ["data", "catalog", "image"]) {
      const h = harness();
      h.ports.job
        .mockReset()
        .mockResolvedValueOnce({ ...work, phase })
        .mockResolvedValue({ ...work, phase, progressDone: 2 });
      expect(await h.run()).toEqual({
        state: "backup-progress",
        jobId: id(1),
        generationId: id(3),
        progressDone: 2,
      });
      expect(h.ports.job).toHaveBeenCalledTimes(2);
      expect(h.ports.context).toHaveBeenCalledTimes(phase === "data" ? 1 : 0);
      expect(h.ports.catalog.prepare).toHaveBeenCalledTimes(
        phase === "catalog" ? 1 : 0,
      );
      expect(h.ports.images.prepare).toHaveBeenCalledTimes(
        phase === "image" ? 1 : 0,
      );
    }
  });
  it("accepts terminal SQL outcomes before work and reconciles completion after one unit", async () => {
    const complete = {
      state: "complete",
      jobId: id(1),
      generationId: id(3),
      progressDone: 3,
    };
    for (const outcome of [
      complete,
      { state: "cancelled", jobId: id(1) },
      { state: "denied", jobId: id(1) },
    ]) {
      const h = harness();
      h.ports.job.mockReset().mockResolvedValue(outcome);
      expect(await h.run()).toEqual(outcome);
      expect(h.ports.context).not.toHaveBeenCalled();
    }
    const h = harness();
    h.ports.job
      .mockReset()
      .mockResolvedValueOnce(work)
      .mockResolvedValue(complete);
    expect(await h.run()).toEqual(complete);
  });
  it("never accepts a generation switch, progress regression or lost next acknowledgment", async () => {
    for (const after of [
      null,
      { ...work, generationId: id(4) },
      { ...work, progressDone: 0 },
      { ...work, jobId: id(4) },
    ]) {
      const h = harness();
      h.ports.job
        .mockReset()
        .mockResolvedValueOnce(work)
        .mockResolvedValue(after);
      expect(await h.run()).toEqual({ state: "interrupted" });
      expect(h.ports.job).toHaveBeenCalledTimes(2);
    }
    const h = harness();
    h.ports.job
      .mockReset()
      .mockResolvedValueOnce(work)
      .mockRejectedValue(new Error("Lost committed reply"));
    expect(await h.run()).toEqual({ state: "interrupted" });
    expect(h.ports.job).toHaveBeenCalledTimes(2);
  });
  it("settles only established missing or invalid image failures through SQL", async () => {
    for (const code of ["invalid_image", "file_unavailable"] as const) {
      const h = harness();
      h.ports.job
        .mockReset()
        .mockResolvedValueOnce({ ...work, phase: "image" })
        .mockResolvedValue({ state: "failed", jobId: id(1) });
      h.ports.images.prepare.mockResolvedValue({
        state: "image-ready",
        generationId: id(3),
        objectId: id(4),
        position: 1,
        metadata: {
          mimeType: "image/png",
          byteSize: 100,
          sha256: "a".repeat(64),
          width: 5,
          height: 5,
        },
      });
      h.ports.images.read.mockRejectedValue(platformError(code));
      expect(await h.run()).toEqual({ state: "failed", jobId: id(1) });
      expect(h.ports.job).toHaveBeenLastCalledWith({
        ...claim,
        operation: "fail",
        errorCode: code,
      });
    }
  });
  it("preserves ambiguous or malformed work as uncertainty instead of permanent failure", async () => {
    for (const error of [
      new Error("private diagnostic"),
      platformError("transport_outcome_unknown"),
      platformError("invalid_input"),
      platformError("invalid_image"),
    ]) {
      const h = harness();
      h.ports.context.mockRejectedValue(error);
      expect(await h.run()).toEqual({ state: "interrupted" });
      expect(h.ports.job).toHaveBeenCalledTimes(1);
    }
  });
  it("validates claims before effects and interrupts an uncooperative SQL request without replay", async () => {
    const h = harness();
    await expect(
      runBackupJobStep({}, h.ports, h.controller.signal),
    ).rejects.toEqual(platformError("invalid_input"));
    expect(h.ports.job).not.toHaveBeenCalled();
    let rejectLate: ((error: Error) => void) | undefined;
    h.ports.job.mockReset().mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        }),
    );
    const pending = h.run();
    h.controller.abort();
    expect(await pending).toEqual({ state: "interrupted" });
    rejectLate?.(new Error("late failure"));
    await Promise.resolve();
    expect(h.ports.job).toHaveBeenCalledTimes(1);
  });
});
