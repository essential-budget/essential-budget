import { describe, expect, it } from "vitest";
import {
  restoreCommitRequestSchema,
  restoreCommitReceiptSchema,
  restoreJobReadRequestSchema,
  restoreJobResultSchema,
  requireRestoreJobResult,
} from "../src/restore-jobs.js";
import {
  restoreCommit,
  restoreJob,
  restorePending,
  restoreCompleted,
} from "./restore-jobs-fixture.js";
import { id } from "./fixtures.js";
const read = { jobId: restoreJob.id };
describe("durable restore boundary", () => {
  it("requires explicit preference choices and a precise current fingerprint", () => {
    for (const settings of ["keep-current", "use-backup"])
      for (const notifications of ["keep-current", "use-backup"])
        expect(
          restoreCommitRequestSchema.parse({
            ...restoreCommit,
            preferences: {
              ...restoreCommit.preferences,
              settings,
              notifications,
            },
          }).preferences,
        ).toEqual({ ...restoreCommit.preferences, settings, notifications });
    for (const input of [
      null,
      {},
      { ...restoreCommit, actorId: id(4) },
      { ...restoreCommit, passphrase: "synthetic" },
      { ...restoreCommit, requestId: "bad" },
      { ...restoreCommit, stageId: "bad" },
      ...[
        {},
        { ...restoreCommit.preferences, settings: "default" },
        { ...restoreCommit.preferences, notifications: "default" },
        { ...restoreCommit.preferences, expectedSha256: "A".repeat(64) },
        { ...restoreCommit.preferences, expectedSha256: "a".repeat(63) },
        { ...restoreCommit.preferences, extra: true },
      ].map((preferences) => ({ ...restoreCommit, preferences })),
    ])
      expect(restoreCommitRequestSchema.safeParse(input).success).toBe(false);
  });
  it("accepts only bounded admission and read shapes", () => {
    expect(
      restoreCommitReceiptSchema.parse({ requestId: id(1), jobId: id(3) }),
    ).toEqual({ requestId: id(1), jobId: id(3) });
    expect(restoreJobReadRequestSchema.parse(read)).toEqual(read);
    for (const input of [
      {},
      { requestId: id(1), jobId: "bad" },
      { requestId: id(1), jobId: id(3), claimToken: id(6) },
    ])
      expect(restoreCommitReceiptSchema.safeParse(input).success).toBe(false);
    expect(
      restoreJobReadRequestSchema.safeParse({ ...read, actorId: id(4) })
        .success,
    ).toBe(false);
  });
  it("keeps pending and completed results correlated without mutating them", () => {
    for (const value of [restorePending, restoreCompleted]) {
      const before = structuredClone(value);
      expect(requireRestoreJobResult(read, value, id(4))).toEqual(value);
      expect(value).toEqual(before);
    }
    expect(
      restoreJobResultSchema.safeParse({
        ...restoreCompleted,
        publication: { ...restoreCompleted.publication, budgets: [] },
      }).success,
    ).toBe(true);
  });
  it("refuses unrelated kinds, owners, scopes and progress contracts", () => {
    for (const job of [
      { ...restoreJob, kind: "backup.generate" },
      { ...restoreJob, scope: { kind: "budget", id: id(4) } },
      { ...restoreJob, progressTotal: null },
      { ...restoreJob, progressTotal: 2 },
      { ...restoreJob, progressDone: 1 },
    ])
      expect(
        restoreJobResultSchema.safeParse({ ...restorePending, job }).success,
      ).toBe(false);
    for (const [request, input, user] of [
      [null, restorePending, id(4)],
      [read, null, id(4)],
      [{ jobId: id(6) }, restorePending, id(4)],
      [read, restorePending, id(6)],
    ] as const)
      expect(() => requireRestoreJobResult(request, input, user)).toThrow(
        "invalid_input",
      );
  });
  it("requires the successful job and publication to agree", () => {
    for (const value of [
      { ...restoreCompleted, publication: null },
      { ...restoreCompleted, job: restoreJob },
      {
        ...restoreCompleted,
        job: { ...restoreCompleted.job, progressDone: 0 },
      },
      {
        ...restoreCompleted,
        publication: { ...restoreCompleted.publication, requestId: id(6) },
      },
      {
        ...restoreCompleted,
        publication: { ...restoreCompleted.publication, stageId: id(6) },
      },
    ])
      expect(restoreJobResultSchema.safeParse(value).success).toBe(false);
  });
  it("validates counts, unique budget IDs and strict publication metadata", () => {
    for (const publication of [
      { ...restoreCompleted.publication, budgets: [id(5), id(5)] },
      { ...restoreCompleted.publication, selectedStages: 0 },
      {
        ...restoreCompleted.publication,
        sourceRows: Number.MAX_SAFE_INTEGER + 1,
      },
      { ...restoreCompleted.publication, images: -1 },
      { ...restoreCompleted.publication, personalRevision: 0 },
      { ...restoreCompleted.publication, actorId: id(4) },
    ])
      expect(
        restoreJobResultSchema.safeParse({ ...restoreCompleted, publication })
          .success,
      ).toBe(false);
    expect(
      restoreJobResultSchema.safeParse({ ...restorePending, claimToken: id(6) })
        .success,
    ).toBe(false);
  });
});
