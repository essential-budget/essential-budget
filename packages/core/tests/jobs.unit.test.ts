import { describe, expect, it } from "vitest";
import {
  jobStatusSchema,
  jobStateSchema,
  jobReadRequestSchema,
  jobCancelRequestSchema,
  jobCancellationResultSchema,
} from "../src/jobs.js";
import { platformError } from "../src/errors.js";

const id = "00000000-0000-4000-8000-000000000001";
const now = "2026-10-18T00:00:00.000Z";
const job = {
  id,
  scope: { kind: "personal", id },
  kind: "search.reindex",
  state: "queued",
  attempts: 0,
  maxAttempts: 5,
  nextRunAt: now,
  progressDone: 0,
  progressTotal: null,
  cancelRequestedAt: null,
  finishedAt: null,
  error: null,
  createdAt: now,
  updatedAt: now,
  version: 1,
};
describe("public durable job capability contracts", () => {
  it("preserves every SQL job state and safe progress without exposing worker authority", () => {
    for (const state of jobStateSchema.options) {
      const terminal = ["succeeded", "failed", "cancelled"].includes(state);
      const value = {
        ...job,
        state,
        attempts: state === "running" ? 1 : 0,
        finishedAt: terminal ? now : null,
        cancelRequestedAt: state === "cancelled" ? now : null,
      };
      expect(jobStatusSchema.parse(value)).toEqual(value);
    }
    expect(
      jobStatusSchema.parse({
        ...job,
        progressDone: 5,
        progressTotal: 5,
        attempts: 5,
        error: platformError("retry_later"),
      }).progressTotal,
    ).toBe(5);
    expect(
      jobStatusSchema.parse({ ...job, progressDone: Number.MAX_SAFE_INTEGER })
        .progressDone,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("refuses malformed lifecycle combinations, counters and untrusted fields", () => {
    for (const patch of [
      { id: "invalid" },
      { state: "waiting" },
      { kind: "SELECT private" },
      { kind: "" },
      { kind: "x".repeat(65) },
      { attempts: 6 },
      { attempts: -1 },
      { maxAttempts: 0 },
      { progressDone: 2, progressTotal: 1 },
      { progressDone: Number.MAX_SAFE_INTEGER + 1 },
      { progressTotal: 1.5 },
      { finishedAt: now },
      { state: "succeeded" },
      { state: "failed" },
      { state: "cancelled", finishedAt: now },
      { state: "running", attempts: 0 },
      { nextRunAt: "2026-10-18" },
      { version: 0 },
      { leaseToken: id },
      { fence: 1 },
      { parameters: { token: "private" } },
      { result: "private" },
      {
        error: {
          code: "retry_later",
          parameters: {},
          retryable: true,
          message: "private",
        },
      },
    ])
      expect(jobStatusSchema.safeParse({ ...job, ...patch }).success).toBe(
        false,
      );
  });

  it("makes cancellation a versioned correlated request without client-selected authority", () => {
    expect(jobReadRequestSchema.parse({ jobId: id })).toEqual({ jobId: id });
    const request = { jobId: id, requestId: id, expectedVersion: 1 };
    expect(jobCancelRequestSchema.parse(request)).toEqual(request);
    expect(jobCancellationResultSchema.parse({ requestId: id, job })).toEqual({
      requestId: id,
      job,
    });
    expect(
      jobCancellationResultSchema.safeParse({
        requestId: id,
        job,
        leaseToken: id,
      }).success,
    ).toBe(false);
    expect(
      jobCancellationResultSchema.safeParse({ requestId: "invalid", job })
        .success,
    ).toBe(false);
    for (const input of [{}, { jobId: "invalid" }, { jobId: id, actorId: id }])
      expect(jobReadRequestSchema.safeParse(input).success).toBe(false);
    for (const patch of [
      { jobId: "invalid" },
      { requestId: "invalid" },
      { expectedVersion: 0 },
      { actorId: id },
      { leaseToken: id },
    ])
      expect(
        jobCancelRequestSchema.safeParse({ ...request, ...patch }).success,
      ).toBe(false);
  });
});
