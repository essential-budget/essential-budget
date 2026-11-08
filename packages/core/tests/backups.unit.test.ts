import { describe, expect, it } from "vitest";
import {
  backupListRequestSchema,
  matchesBackupGenerationPage,
  matchesBackupJobPage,
  matchesBackupRead,
  backupScopeSchema,
  backupGenerationSchema,
  backupReadRequestSchema,
  backupCreateRequestSchema,
  backupVerifyRequestSchema,
  backupDownloadRequestSchema,
  backupRestoreRequestSchema,
  backupOperationReceiptSchema,
} from "../src/backups.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const now = "2026-10-18T00:00:00.000Z";
const generation = {
  id,
  scope: { kind: "local-instance" },
  kind: "full",
  parentId: null,
  state: "pending",
  formatVersion: 1,
  schemaChecksum: "a".repeat(64),
  keyFingerprint: "b".repeat(64),
  manifestSha256: null,
  verifiedAt: null,
  publishedAt: null,
  createdAt: now,
  version: 1,
};
describe("backup capability metadata and requests", () => {
  it("preserves the stored scope, chain and lifecycle states without claiming verified recovery", () => {
    for (const scope of [
      { kind: "local-instance" },
      { kind: "budget", budgetId: id },
      { kind: "personal-assets" },
    ]) {
      expect(backupScopeSchema.parse(scope)).toEqual(scope);
      for (const kind of ["full", "incremental", "logical"])
        for (const state of ["pending", "verified", "published", "retired"]) {
          const input = {
            ...generation,
            scope,
            kind,
            state,
            parentId: kind === "incremental" ? other : null,
            manifestSha256: state === "pending" ? null : "c".repeat(64),
            verifiedAt: state === "pending" ? null : now,
            publishedAt: state === "published" ? now : null,
          };
          expect(backupGenerationSchema.parse(input)).toEqual(input);
        }
    }
  });
  it("rejects incomplete chains, missing verification evidence and secret/path fields", () => {
    for (const patch of [
      { kind: "incremental" },
      { parentId: other },
      { kind: "incremental", parentId: id },
      { state: "verified" },
      { state: "verified", verifiedAt: now },
      { state: "verified", manifestSha256: "c".repeat(64) },
      { state: "published", verifiedAt: now, manifestSha256: "c".repeat(64) },
      { formatVersion: 0 },
      { schemaChecksum: "invalid" },
      { keyFingerprint: "A".repeat(64) },
      { scope: { kind: "budget" } },
      { scope: { kind: "personal-assets", ownerUserId: other } },
      { privateKey: "private" },
      { passphrase: "private" },
      { path: "private" },
      { recoveryReady: true },
    ])
      expect(
        backupGenerationSchema.safeParse({ ...generation, ...patch }).success,
      ).toBe(false);
  });
  it("uses scoped opaque selections and transient passphrases instead of raw paths", () => {
    expect(backupReadRequestSchema.parse({ generationId: id })).toEqual({
      generationId: id,
    });
    for (const kind of ["full", "incremental", "logical"])
      expect(
        backupCreateRequestSchema.parse({
          requestId: id,
          scope: generation.scope,
          kind,
        }).kind,
      ).toBe(kind);
    expect(
      backupVerifyRequestSchema.parse({ requestId: id, generationId: id }),
    ).toEqual({ requestId: id, generationId: id });
    const download = {
      requestId: id,
      generationId: id,
      destinationGrantId: other,
    };
    expect(backupDownloadRequestSchema.parse(download)).toEqual(download);
    const restore = {
      requestId: id,
      sourceGrantId: other,
      passphrase: " synthetic recovery phrase ",
    };
    expect(backupRestoreRequestSchema.parse(restore)).toEqual(restore);
    expect(
      backupOperationReceiptSchema.parse({ requestId: id, jobId: other }),
    ).toEqual({ requestId: id, jobId: other });
    for (const patch of [
      { passphrase: "" },
      { passphrase: "x".repeat(4097) },
      { sourceGrantId: "invalid" },
      { sourcePath: "private" },
      { skipVerification: true },
      { actorId: id },
    ])
      expect(
        backupRestoreRequestSchema.safeParse({ ...restore, ...patch }).success,
      ).toBe(false);
    expect(
      backupCreateRequestSchema.safeParse({
        requestId: id,
        scope: generation.scope,
        kind: "incremental",
        parentId: other,
      }).success,
    ).toBe(false);
    expect(
      backupDownloadRequestSchema.safeParse({
        ...download,
        destination: "private",
      }).success,
    ).toBe(false);
    expect(
      backupOperationReceiptSchema.safeParse({
        requestId: id,
        jobId: other,
        passphrase: "private",
      }).success,
    ).toBe(false);
  });
});

describe("hosted backup discovery correlation", () => {
  const request = { budgetId: id, limit: 2, cursor: null };
  const published = {
    ...generation,
    scope: { kind: "budget", budgetId: id },
    kind: "logical",
    state: "published",
    verifiedAt: now,
    publishedAt: now,
    manifestSha256: "c".repeat(64),
  };
  const page = {
    budgetId: id,
    currentGenerationId: id,
    generations: [published],
    nextCursor: null,
  };
  const job = {
    id,
    scope: { kind: "budget", id },
    kind: "backup.generate",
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
  const jobs = {
    budgetId: id,
    jobs: [{ job, generationId: null }],
    nextCursor: null,
  };
  const cursor = { createdAt: now, id };
  const earlier = "2026-10-17T00:00:00.000Z";
  it("accepts empty discovery, recoverable generations and queued or captured own jobs", () => {
    expect(matchesBackupGenerationPage(request, page)).toBe(true);
    expect(
      matchesBackupGenerationPage(request, {
        ...page,
        currentGenerationId: null,
        generations: [],
      }),
    ).toBe(true);
    expect(matchesBackupJobPage(request, jobs)).toBe(true);
    expect(matchesBackupJobPage(request, { ...jobs, jobs: [] })).toBe(true);
    expect(
      matchesBackupJobPage(request, {
        ...jobs,
        jobs: [{ job, generationId: id }],
      }),
    ).toBe(true);
    expect(matchesBackupRead({ generationId: id }, published)).toBe(true);
  });
  it("rejects unsafe requests, invalid responses, wrong generations and cross-budget data", () => {
    for (const input of [
      null,
      { ...request, limit: 0 },
      { ...request, limit: 51 },
      { ...request, limit: 1.5 },
      { ...request, cursor: { ...cursor, createdAt: "bad" } },
      { ...request, actorId: other },
    ]) {
      expect(backupListRequestSchema.safeParse(input).success).toBe(false);
      expect(matchesBackupGenerationPage(input, page)).toBe(false);
      expect(matchesBackupJobPage(input, jobs)).toBe(false);
    }
    for (const reply of [null, { ...page, budgetId: other }])
      expect(matchesBackupGenerationPage(request, reply)).toBe(false);
    for (const reply of [null, { ...jobs, budgetId: other }])
      expect(matchesBackupJobPage(request, reply)).toBe(false);
    expect(matchesBackupRead(null, published)).toBe(false);
    expect(matchesBackupRead({ generationId: id }, null)).toBe(false);
    expect(matchesBackupRead({ generationId: other }, published)).toBe(false);
    for (const patch of [
      { scope: { kind: "personal-assets" } },
      { scope: { kind: "budget", budgetId: other } },
      { kind: "full" },
      { state: "verified" },
    ])
      expect(
        matchesBackupGenerationPage(request, {
          ...page,
          generations: [{ ...published, ...patch }],
        }),
      ).toBe(false);
    for (const patch of [
      { scope: { kind: "personal", id } },
      { scope: { kind: "budget", id: other } },
      { kind: "backup.restore" },
    ])
      expect(
        matchesBackupJobPage(request, {
          ...jobs,
          jobs: [{ job: { ...job, ...patch }, generationId: null }],
        }),
      ).toBe(false);
  });
  it("requires strict descending keys, distinct identities and the exact cursor boundary", () => {
    const first = { ...published, id: other };
    expect(
      matchesBackupGenerationPage(request, {
        ...page,
        generations: [first, published],
      }),
    ).toBe(true);
    expect(
      matchesBackupGenerationPage(request, {
        ...page,
        generations: [first, { ...published, createdAt: earlier }],
      }),
    ).toBe(true);
    for (const generations of [
      [published, first],
      [published, { ...published, createdAt: earlier }],
      [{ ...first, createdAt: earlier }, published],
    ])
      expect(
        matchesBackupGenerationPage(request, { ...page, generations }),
      ).toBe(false);
    expect(
      matchesBackupGenerationPage(
        { ...request, limit: 1 },
        { ...page, generations: [first, published] },
      ),
    ).toBe(false);
    expect(
      matchesBackupGenerationPage(
        { ...request, cursor },
        { ...page, generations: [published] },
      ),
    ).toBe(false);
    expect(
      matchesBackupGenerationPage(
        { ...request, cursor },
        { ...page, generations: [{ ...published, createdAt: earlier }] },
      ),
    ).toBe(false);
    expect(
      matchesBackupGenerationPage(
        { ...request, cursor: { ...cursor, id: other } },
        page,
      ),
    ).toBe(true);
    expect(
      matchesBackupGenerationPage(
        { ...request, cursor },
        {
          ...page,
          generations: [{ ...published, id: other, createdAt: earlier }],
        },
      ),
    ).toBe(true);
    expect(
      matchesBackupGenerationPage(
        { ...request, cursor: { ...cursor, createdAt: earlier } },
        page,
      ),
    ).toBe(false);
  });
  it("binds every next cursor to a full page and its final identity and timestamp", () => {
    const single = { ...request, limit: 1 };
    expect(
      matchesBackupGenerationPage(single, { ...page, nextCursor: cursor }),
    ).toBe(true);
    expect(matchesBackupJobPage(single, { ...jobs, nextCursor: cursor })).toBe(
      true,
    );
    for (const reply of [
      { ...page, generations: [], nextCursor: cursor },
      { ...page, nextCursor: { ...cursor, id: other } },
      { ...page, nextCursor: { ...cursor, createdAt: earlier } },
    ])
      expect(matchesBackupGenerationPage(single, reply)).toBe(false);
    expect(
      matchesBackupGenerationPage(request, { ...page, nextCursor: cursor }),
    ).toBe(false);
    expect(
      matchesBackupJobPage(single, {
        ...jobs,
        nextCursor: { ...cursor, id: other },
      }),
    ).toBe(false);
  });
});
