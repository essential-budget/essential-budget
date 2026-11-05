import { describe, expect, it } from "vitest";
import {
  backupJobRequestSchema,
  backupJobResultSchema,
  requireBackupJob,
  requireBackupJobTransition,
  requireBackupJobStep,
} from "../src/backup-job.js";
import { id } from "./fixtures.js";
const request = {
  operation: "next",
  jobId: id(1),
  claimToken: id(2),
  claimFence: 1,
};
const work = {
  state: "backup-work",
  jobId: id(1),
  generationId: id(3),
  phase: "data",
  progressDone: 1,
};
describe("durable backup job contracts", () => {
  it("separates capacity observation from capture admission and refuses backward phase changes", () => {
    const needed = { state: "backup-capacity", jobId: id(1) };
    const start = {
      ...request,
      operation: "start",
      capacity: {
        availableBytes: 100,
        totalBytes: 200,
        sampledAt: 1800000000000,
      },
    };
    expect(requireBackupJob(request, needed)).toEqual(needed);
    expect(requireBackupJob(start, work)).toEqual(work);
    expect(() => requireBackupJob(start, needed)).toThrow("invalid_input");
    expect(() =>
      requireBackupJob(
        { ...request, operation: "fail", errorCode: "backup_storage" },
        needed,
      ),
    ).toThrow("invalid_input");
    expect(() => requireBackupJobTransition(work, needed)).toThrow(
      "invalid_input",
    );
    expect(() => requireBackupJobStep(request, needed)).toThrow(
      "invalid_input",
    );
    expect(
      backupJobRequestSchema.safeParse({
        ...start,
        capacity: { ...start.capacity, availableBytes: 201 },
      }).success,
    ).toBe(false);
  });
  it("correlates SQL-selected work, publication completion and terminal refusals", () => {
    for (const phase of ["data", "catalog", "image"])
      expect(requireBackupJob(request, { ...work, phase })).toEqual({
        ...work,
        phase,
      });
    const complete = {
      state: "complete",
      jobId: id(1),
      generationId: id(3),
      progressDone: 9007199254740991,
    };
    expect(requireBackupJob(request, complete)).toEqual(complete);
    for (const state of ["cancelled", "denied", "lease-lost", "failed"])
      expect(requireBackupJob(request, { state, jobId: id(1) })).toEqual({
        state,
        jobId: id(1),
      });
    for (const errorCode of [
      "invalid_image",
      "file_unavailable",
      "recovery_required",
      "dependency_conflict",
      "invalid_input",
      "backup_storage",
      "backup_capacity_unavailable",
    ]) {
      const fail = { ...request, operation: "fail", errorCode };
      expect(
        requireBackupJob(fail, { state: "failed", jobId: id(1) }).state,
      ).toBe("failed");
      expect(requireBackupJob(fail, complete)).toEqual(complete);
      expect(() => requireBackupJob(fail, work)).toThrow("invalid_input");
    }
  });
  it("refuses caller progress, unsupported failures, unsafe claims and forged result authority", () => {
    for (const input of [
      null,
      {},
      { ...request, progressDone: 1 },
      { ...request, actorId: id(4) },
      { ...request, operation: "complete" },
      { ...request, operation: "fail", errorCode: "transport_outcome_unknown" },
      { ...request, operation: "fail" },
      { ...request, claimFence: 0 },
      { ...request, claimFence: 1.5 },
      { ...request, claimFence: 9007199254740992 },
      { ...request, claimToken: "bad" },
    ])
      expect(backupJobRequestSchema.safeParse(input).success).toBe(false);
    for (const reply of [
      null,
      {},
      { ...work, phase: "capture" },
      { ...work, generationId: null },
      { ...work, progressDone: 0 },
      { ...work, progressDone: 9007199254740992 },
      { ...work, claimToken: id(2) },
      { state: "complete", jobId: id(1) },
      { ...work, state: "complete" },
    ])
      expect(backupJobResultSchema.safeParse(reply).success).toBe(false);
  });
  it("rejects malformed input, malformed replies and cross-job acknowledgments", () => {
    expect(() => requireBackupJob(null, work)).toThrow("invalid_input");
    expect(() => requireBackupJob(request, null)).toThrow("invalid_input");
    expect(() => requireBackupJob(request, { ...work, jobId: id(4) })).toThrow(
      "invalid_input",
    );
  });
});

describe("backup job continuation correlation", () => {
  it("accepts nondecreasing work, exact completion and terminal refusals", () => {
    for (const after of [
      work,
      { ...work, phase: "catalog", progressDone: 2 },
      { state: "complete", jobId: id(1), generationId: id(3), progressDone: 2 },
      { state: "cancelled", jobId: id(1) },
    ])
      expect(requireBackupJobTransition(work, after)).toEqual(after);
    const claim = { jobId: id(1), claimToken: id(2), claimFence: 1 };
    for (const result of [
      {
        state: "backup-progress",
        jobId: id(1),
        generationId: id(3),
        progressDone: 1,
      },
      { state: "complete", jobId: id(1), generationId: id(3), progressDone: 1 },
      { state: "lease-lost", jobId: id(1) },
      { state: "interrupted" },
    ])
      expect(requireBackupJobStep(claim, result)).toEqual(result);
  });
  it("refuses switches, regression, malformed transitions and private phase leakage", () => {
    for (const [before, after] of [
      [null, work],
      [work, null],
      [{ state: "cancelled", jobId: id(1) }, work],
      [work, { ...work, jobId: id(4) }],
      [work, { ...work, generationId: id(4) }],
      [{ ...work, progressDone: 2 }, work],
    ])
      expect(() => requireBackupJobTransition(before, after)).toThrow(
        "invalid_input",
      );
    const claim = { jobId: id(1), claimToken: id(2), claimFence: 1 };
    expect(() => requireBackupJobStep(null, { state: "interrupted" })).toThrow(
      "invalid_input",
    );
    for (const result of [
      null,
      work,
      {
        state: "backup-progress",
        jobId: id(4),
        generationId: id(3),
        progressDone: 1,
      },
    ])
      expect(() => requireBackupJobStep(claim, result)).toThrow(
        "invalid_input",
      );
  });
});
