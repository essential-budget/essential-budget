import { describe, expect, it } from "vitest";
import {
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
