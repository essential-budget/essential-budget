import { describe, expect, it } from "vitest";
import {
  jobClaimRequestSchema,
  jobClaimResultSchema,
  jobRunRequestSchema,
  jobRunResultSchema,
  jobYieldRequestSchema,
  jobYieldResultSchema,
} from "../src/job-execution.js";
const id = "00000000-0000-4000-8000-000000000001";
const claimed = {
  state: "claimed",
  jobId: id,
  kind: "search.reindex",
  claimToken: id,
  claimFence: 1,
  leaseExpiresAt: "2026-10-31T00:00:30.000Z",
};
describe("private durable worker contracts", () => {
  it("accepts bounded commands and all real claim outcomes", () => {
    expect(jobClaimRequestSchema.parse({})).toEqual({});
    for (const value of [
      { state: "idle" },
      { state: "settled", jobId: id },
      claimed,
      { ...claimed, kind: "backup.generate" },
    ])
      expect(jobClaimResultSchema.parse(value)).toEqual(value);
    expect(
      jobRunRequestSchema.parse({
        jobId: id,
        claimToken: id,
        claimFence: 1,
        batchSize: 200,
      }).batchSize,
    ).toBe(200);
  });
  it("rejects caller-selected code, identity, unbounded batches and malformed claims", () => {
    expect(jobClaimRequestSchema.safeParse({ kind: "external" }).success).toBe(
      false,
    );
    for (const value of [
      { ...claimed, kind: "unknown" },
      { ...claimed, claimFence: 0 },
      { ...claimed, claimToken: "forged" },
      { ...claimed, actorId: id },
      { ...claimed, leaseExpiresAt: "tomorrow" },
    ])
      expect(jobClaimResultSchema.safeParse(value).success).toBe(false);
    for (const batchSize of [0, 201, 1.5, "1"])
      expect(
        jobRunRequestSchema.safeParse({
          jobId: id,
          claimToken: id,
          claimFence: 1,
          batchSize,
        }).success,
      ).toBe(false);
    expect(
      jobRunRequestSchema.safeParse({
        jobId: id,
        claimToken: id,
        claimFence: 1,
        batchSize: 1,
        sql: "arbitrary",
      }).success,
    ).toBe(false);
  });
  it("validates cursor progress and sanitized nonexecution outcomes", () => {
    for (const value of [
      { state: "progress", processed: 1, done: 1 },
      { state: "complete", processed: 0, done: 2 },
      ...[
        "lease-lost",
        "cancelled",
        "denied",
        "superseded",
        "retry-wait",
        "failed",
      ].map((state) => ({ state })),
    ])
      expect(jobRunResultSchema.parse(value)).toEqual(value);
    for (const value of [
      { state: "progress", processed: 2, done: 1 },
      { state: "failed", diagnostic: "private" },
      { state: "uncertain" },
    ])
      expect(jobRunResultSchema.safeParse(value).success).toBe(false);
  });
});

describe("progress-safe continuation contracts", () => {
  const request = { jobId: id, claimToken: id, claimFence: 1 };
  it("admits only fenced server-owned continuation decisions", () => {
    expect(jobYieldRequestSchema.parse(request)).toEqual(request);
    for (const state of [
      "yielded",
      "complete",
      "lease-lost",
      "no-progress",
      "cancelled",
      "failed",
    ])
      expect(jobYieldResultSchema.parse({ state })).toEqual({ state });
    for (const value of [
      { ...request, claimFence: 0 },
      { ...request, claimToken: "forged" },
      { ...request, progress: 1 },
      { ...request, maxAttempts: 9 },
      { ...request, batchSize: 1 },
    ])
      expect(jobYieldRequestSchema.safeParse(value).success).toBe(false);
    for (const value of [
      { state: "uncertain" },
      { state: "yielded", claimToken: id },
    ])
      expect(jobYieldResultSchema.safeParse(value).success).toBe(false);
  });
});
